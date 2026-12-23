import {profileAliases,type ReportDirectoryProfile as Profile} from './billing-report-microsoft-profile';
import {microsoftSession} from './billing-report-microsoft-session';
import type {AccountInfo,AuthenticationResult} from '@azure/msal-browser';
import type {BillingTransport} from '../billing-contracts';
import type {ReportSearchScope,ReportSource} from '../billing-report-assist';
import {validateReportSearchScope,sourceInReportScope,normalizeReportIdentity,projectReference,reportProjectPassages,isReportStatement,hasConflictingReportProject,reportActivityScore,reportSubjectHasWorkTopic} from '../billing-report-scope';
import {readReportAttachments,createReportAttachmentBudget,REPORT_ATTACHMENT_LIMITS,REPORT_ATTACHMENT_LIMIT_WARNING} from './billing-report-attachments';
import {maskReportText} from '../billing-report-privacy';
import type {ReportAttachmentMetadata} from './billing-report-attachments';
import {outlookConfig,outlookReportScopes} from '../microsoft-outlook-config';
import {billingToday} from '../billing-quote-domain';

/** This client never shares the sending flow's in-memory cache. Microsoft
 * may include previously consented scopes for this app in a token; regardless,
 * only GET /me is implemented here and no token leaves this module. */
const ms=microsoftSession(()=>{states=new WeakMap();sessionFlights=new WeakMap();});
export const REPORT_OUTLOOK_LIMITS={pagesPerStream:4,pageSize:25,bodies:40,text:4000,folderPages:12,folders:200,projectFolders:8,metadataPages:20,folderMessagePages:8,periodPages:4};
/** Observed work only: total is known after selecting the bounded body batch.
 * No mailbox identity, message metadata or content is passed to the observer. */
export interface ReportOutlookProgress {
 phase:'identity'|'folders'|'search'|'reading'|'attachments'|'complete';
 pages:number;candidates:number;read:number;sources:number;total?:number;stream?:'received'|'sent';
}
type Transport=Pick<BillingTransport,'session'>;
interface Connection {account:AccountInfo;profileId:string;email:string;aliases:Set<string>;}
interface State {email:string;revision:number;connection?:Connection;}
interface Address {emailAddress?:{address?:string;name?:string};}
interface Message {id:string;subject?:string;parentFolderId?:string;isDraft?:boolean;receivedDateTime?:string;sentDateTime?:string;conversationId?:string;hasAttachments?:boolean;from?:Address;sender?:Address;toRecipients?:Address[];ccRecipients?:Address[];body?:{contentType?:string;content?:string};uniqueBody?:{contentType?:string;content?:string};}
interface Folder {id:string;displayName?:string;childFolderCount?:number;}
let states=new WeakMap<Transport,State>();
let sessionFlights=new WeakMap<Transport,{state:State;revision:number;promise:ReturnType<Transport['session']>}>();
const normalize=(value:string)=>value.trim().toLowerCase();
const changed=()=>Object.assign(new Error('La session CDInnov ou le compte Outlook a changé. Reconnectez votre propre compte.'),{code:'REPORT_SESSION_CHANGED'});
const sessionFailure=(error:unknown)=>error&&typeof error==='object'&&('code' in error&&error.code==='REPORT_SESSION_CHANGED'||'status' in error&&[401,403].includes(error.status as number));
const statusOf=(error:unknown)=>error&&typeof error==='object'&&'status'in error&&typeof error.status==='number'?error.status:undefined;
function abortable<T>(promise:Promise<T>,signal:AbortSignal):Promise<T>{
 signal.throwIfAborted();return new Promise((resolve,reject)=>{
  const abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true});
  promise.then(value=>{signal.removeEventListener('abort',abort);if(signal.aborted)reject(signal.reason);else resolve(value);},error=>{signal.removeEventListener('abort',abort);reject(error);});
 });
}
async function guard(transport:Transport,state:State,revision:number,signal:AbortSignal){
 signal.throwIfAborted();if(states.get(transport)!==state||state.revision!==revision)throw changed();
 let flight=sessionFlights.get(transport);
 if(!flight||flight.state!==state||flight.revision!==revision){
  flight={state,revision,promise:Promise.resolve().then(()=>transport.session())};sessionFlights.set(transport,flight);
  const current=flight,clear=()=>{if(sessionFlights.get(transport)===current)sessionFlights.delete(transport);};
  void flight.promise.then(clear,clear);
 }
 // Only simultaneous checks share an in-flight HTTP request. No result or TTL
 // cache survives its settlement, and each subscriber keeps its own cancellation.
 const session=await abortable(flight.promise,signal);
 if(normalize(session.email)!==state.email||states.get(transport)!==state||state.revision!==revision){state.revision++;state.connection=undefined;throw changed();}
}
async function bytes(response:Response,signal:AbortSignal,maximum:number,binary=false):Promise<Uint8Array>{
 const reader=response.body?.getReader();if(!reader)throw new Error('Réponse Outlook vide.');
 const chunks:Uint8Array[]=[];let size=0;const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
 try{
  for(;;){signal.throwIfAborted();const part=await reader.read();signal.throwIfAborted();if(part.done)break;size+=part.value.length;if(size>maximum)throw Object.assign(new Error('Un message ou une pièce jointe Outlook est trop volumineux pour cette recherche.'),binary?{code:'REPORT_ATTACHMENT_LIMIT'}:{});chunks.push(part.value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  return bytes;
 }finally{signal.removeEventListener('abort',abort);void reader.cancel().catch(()=>{});}
}
async function graph<T>(transport:Transport,state:State,revision:number,token:string,path:string,signal:AbortSignal,binary=false,maximumBytes=5*1024*1024):Promise<T>{
 if(!/^\/me(?:\/|\?|$)/.test(path))throw new Error('Adresse Outlook non autorisée.');
 const target=new URL('https://graph.microsoft.com/v1.0'+path);
 if(target.origin!=='https://graph.microsoft.com'||target.username||target.password||!/^\/v1\.0\/me(?:\/|$)/.test(target.pathname)||target.pathname!=='/v1.0'+path.split('?')[0])throw new Error('Adresse Outlook non autorisée.');
 await guard(transport,state,revision,signal);
 const timeout=AbortSignal.any([signal,AbortSignal.timeout(20000)]);
 const response=await fetch(target.href,{method:'GET',redirect:'error',credentials:'omit',cache:'no-store',signal:timeout,headers:{Authorization:'Bearer '+token,Accept:binary?'application/octet-stream':'application/json',Prefer:'IdType="ImmutableId", outlook.body-content-type="text"'}});
 if(!response.ok){
  void response.body?.cancel().catch(()=>{});if(states.get(transport)!==state||state.revision!==revision)throw changed();if(response.status===401)state.connection=undefined;
  const error=Object.assign(new Error(response.status===401?'Reconnectez votre compte Outlook pour lire vos messages.':response.status===403?'Microsoft n’a pas autorisé Mail.Read pour ce compte. Votre organisation peut demander une autorisation administrateur.':response.status===429?'Outlook est momentanément occupé. Réessayez dans quelques instants.':'La lecture Outlook n’a pas abouti. Réessayez.'),{status:response.status});
  if([401,403,404,410].includes(response.status))throw error;
  await guard(transport,state,revision,signal);throw error;
 }
 const raw=await bytes(response,timeout,binary?Math.min(5*1024*1024,maximumBytes):1_000_000,binary),data=binary?raw:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));await guard(transport,state,revision,signal);return data as T;
}
function checkedResult(result:AuthenticationResult){
 if(!result.accessToken||!result.account?.homeAccountId||typeof result.account.tenantId!=='string'||normalize(result.account.tenantId)!==outlookConfig.tenantId||!result.scopes.some(value=>['mail.read','mail.readwrite'].includes(value.toLowerCase().split('/').at(-1)||'')))throw new Error('Connectez votre compte professionnel et autorisez la lecture Mail.Read.');
 return result.account;
}
async function identity(transport:Transport,state:State,revision:number,result:AuthenticationResult,signal:AbortSignal):Promise<Connection>{
 const account=checkedResult(result),profile=await graph<Profile>(transport,state,revision,result.accessToken,'/me?$select=id,mail,userPrincipalName,proxyAddresses',signal),aliases=profileAliases(profile);
 if(typeof profile.id!=='string'||!profile.id||!aliases.has(state.email))throw new Error('Ce compte Outlook ne correspond pas à votre session CDInnov. Connectez votre propre compte.');
 return {account,profileId:profile.id,email:normalize(profile.mail||profile.userPrincipalName||state.email),aliases};
}
export async function reportOutlookConnection(transport:Transport):Promise<{email:string}|null>{
 const {signal,client}=ms;
 const [,session]=await Promise.all([ms.initialize(),transport.session()]),email=normalize(session.email);signal.throwIfAborted();let state=states.get(transport);
 if(!state||state.email!==email){if(state){state.revision++;if(state.connection)await client.clearCache({account:state.connection.account});}signal.throwIfAborted();state={email,revision:0};states.set(transport,state);}
 return state.connection?{email:state.connection.email}:null;
}
export async function connectReportOutlook(transport:Transport):Promise<{email:string}>{
 // Modal opening prepares MSAL/session. In the normal click path there is no
 // asynchronous operation before loginPopup, preserving browser activation.
 const {signal,client}=ms;
 if(!states.has(transport))await reportOutlookConnection(transport);
 signal.throwIfAborted();
 const state=states.get(transport)!,revision=++state.revision,previous=state.connection;let result:AuthenticationResult|undefined;
 try{
  result=await client.loginPopup({scopes:[...outlookReportScopes],loginHint:state.email,prompt:'select_account'});
  const connection=await identity(transport,state,revision,result,AbortSignal.any([signal,AbortSignal.timeout(45000)]));signal.throwIfAborted();state.connection=connection;return {email:connection.email};
 }catch(error){
  await guard(transport,state,revision,AbortSignal.timeout(15000));state.connection=previous;
  if(result?.account&&result.account.homeAccountId!==previous?.account.homeAccountId)await client.clearCache({account:result.account});
  throw error;
 }
}
export async function disconnectReportOutlook(transport:Transport):Promise<void>{
 const state=states.get(transport);if(!state)return;const account=state.connection?.account;state.revision++;state.connection=undefined;
 if(account)await ms.client.clearCache({account});
}
/** Verifies the CDInnov session, the token and the mailbox owner before any message is read. */
async function openMailbox(transport:Transport,signal:AbortSignal){
 const {client}=ms;await reportOutlookConnection(transport);signal.throwIfAborted();const state=states.get(transport)!,revision=state.revision,connection=state.connection;
 if(!connection)throw new Error('Connectez votre compte Outlook pour rechercher vos échanges.');
 await guard(transport,state,revision,signal);
 let authentication:AuthenticationResult;
 try{authentication=await abortable(client.acquireTokenSilent({scopes:[...outlookReportScopes],account:connection.account}),signal);}catch{signal.throwIfAborted();throw new Error('Votre connexion Outlook doit être renouvelée. Reconnectez votre compte Microsoft.');}
 await guard(transport,state,revision,signal);
 const owner=await identity(transport,state,revision,authentication,signal);
 if(owner.profileId!==connection.profileId||owner.account.homeAccountId!==connection.account.homeAccountId){state.connection=undefined;throw changed();}
 return {state,revision,owner,token:authentication.accessToken};
}
const linkPattern=/\b(?:https?:\/\/|ftp:\/\/|file:\/\/|www\.)[^\s<>"«»“”]+/gi;
const fileType=/\.(?:pdf|docx|xlsx|csv|txt)$/i;
const linkPlaceholder='[lien masqué]';
type LinkNames=Map<string,string>;
function fileName(value:string){
 const name=value.trim().normalize('NFC');
 return name.length<=160&&fileType.test(name)&&/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.,’'()&+\u2010-\u2014-]*$/u.test(name)?name:'';
}
function maskLink(raw:string,links?:LinkNames){
 if(!links||links.size>=24)return linkPlaceholder;
 try{
  const url=new URL(raw.replace(/[).,;\]]+$/,''));
  if(url.protocol!=='https:'||url.port||url.username||url.password||!(url.hostname.endsWith('.sharepoint.com')||url.hostname==='onedrive.live.com'||url.hostname==='1drv.ms'))return linkPlaceholder;
  const name=fileName(url.searchParams.get('file')||decodeURIComponent(url.pathname.split('/').at(-1)||''));
  if(!name)return linkPlaceholder;
  const marker='⟦'+links.size+'⟧';links.set(marker,name);return marker;
 }catch{return linkPlaceholder;}
}
function sourceFileNames(title:string,text:string,links:LinkNames,scope:ReportSearchScope){
 const visible=title+'\n'+text,names=new Set<string>();
 const add=(raw:string)=>{const name=fileName(raw);if(name&&!hasConflictingReportProject(scope,name)&&!isReportStatement(name,''))names.add(name);};
 for(const [marker,name] of links)if(visible.includes(marker))add(name);
 // Spaced names need an explicit delimiter. Simple attachment names are
 // commonly cited without quotes (e.g. CRO-COPIL_S4.pdf).
 const unquoted=visible.replace(/[«"“]([^\n«»"“”]{1,160}\.(?:pdf|docx|xlsx|csv|txt))[ \t]*[»"”]/gi,(_,name)=>{add(name);return ' ';});
 for(const match of unquoted.matchAll(/(?<![\p{L}\p{N}_.@/\\-])[\p{L}\p{N}][\p{L}\p{M}\p{N}_.-]{1,140}\.(?:pdf|docx|xlsx|csv|txt)(?![\p{L}\p{N}_])/giu))add(match[0]);
 return [...names].slice(0,12);
}
function plain(value:string,html=false,links?:LinkNames){
 // Reserve the marker delimiters for links extracted in this very message.
 let text=value.replace(/[⟦⟧]/g,'');
 if(html)text=text.replace(/<!--[^]*?-->/g,'').replace(/<(script|style|head|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'')
  .replace(/<a\b[^>]*>/gi,tag=>{
   const href=/\s+href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
   return href?' '+maskLink((href[1]||href[2]||href[3]||'').replace(/&amp;/gi,'&'),links)+' ':' ';
  })
  .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi,'\n').replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|lt|gt|quot|apos|#39);/gi,entity=>({'&nbsp;':' ','&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&#39;':"'"}[entity.toLowerCase()]||' ')).replace(/&#(x[0-9a-f]+|\d+);/gi,(_,code)=>{const number=code[0].toLowerCase()==='x'?parseInt(code.slice(1),16):Number(code);return number>=32&&number<=0x10ffff&&number!==0x27e6&&number!==0x27e7?String.fromCodePoint(number):' ';});
 return text.replace(linkPattern,raw=>maskLink(raw,links)).replace(/\r\n?/g,'\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'').replace(/[\u00a0\u202f]/g,' ').replace(/[\p{L}\p{M}\p{N}_.+%-]+@[\p{L}\p{M}\p{N}.-]+\.[\p{L}\p{N}-]{2,}/gu,'[adresse masquée]').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim();
}
function messageText(message:Message,links:LinkNames){
 const body=message.uniqueBody?.content?message.uniqueBody:message.body;
 const rows=plain(body?.content||'',body?.contentType?.toLowerCase()==='html',links).split('\n'),out:string[]=[];
 for(let i=0;i<rows.length;i++){
  const line=rows[i].trim();
  if(/^[-_]{2,}\s*(?:original message|message d'origine|message transféré|forwarded message|messaggio originale|messaggio inoltrato)/i.test(line)||/^(?:le|il) .{5,200}(?:a écrit|wrote|ha scritto)\s*:/i.test(line)||/^(?:on .{5,200}wrote:|envoyé depuis|sent from my|inviato da[l ]|--\s*$)/i.test(line))break;
  if(/^(?:de|from|da)\s*:/i.test(line)&&rows.slice(i+1,i+5).some(row=>/^(?:envoyé|sent|à|to|objet|subject|inviato|inviata|a|oggetto)\s*:/i.test(row.trim())))break;
  if(!/^>/.test(line))out.push(rows[i]);
 }
 return maskReportText(out.join('\n').trim()).slice(0,REPORT_OUTLOOK_LIMITS.text);
}
const instant=(value:unknown)=>typeof value==='string'&&/^\d{4}-\d\d-\d\dT/.test(value)&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():'';
const localDay=(value:unknown)=>{const stamp=instant(value);return stamp?billingToday(new Date(stamp)):'';};
const shiftDay=(value:string,offset:number)=>{const date=new Date(value+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+offset);return date.toISOString().slice(0,10);};
function nextPage(value:unknown,expected:string,search?:string,filter?:string|null){
 if(typeof value!=='string'||value.length>10000)throw new Error('Pagination Outlook invalide.');
 const url=new URL(value);if(url.origin!=='https://graph.microsoft.com'||url.username||url.password||url.hash||url.pathname!=='/v1.0'+expected||search!==undefined&&url.searchParams.get('$search')!==search||filter!==undefined&&url.searchParams.get('$filter')!==filter||filter===null&&(url.searchParams.has('$search')||url.searchParams.get('$orderby')!=='receivedDateTime desc'))throw new Error('Pagination Outlook non autorisée.');
 return url.pathname.slice('/v1.0'.length)+url.search;
}
async function mailFolders(transport:Transport,state:State,revision:number,token:string,signal:AbortSignal){
 const excluded=new Set<string>(),queue:Folder[]=[];let sent='';
 for(const name of ['drafts','junkemail','deleteditems','outbox','sentitems']){
  const folder=await graph<Folder>(transport,state,revision,token,'/me/mailFolders/'+name+'?$select=id,childFolderCount',signal);
  if(typeof folder.id!=='string'||!folder.id)throw new Error('Les dossiers Outlook n’ont pas pu être vérifiés.');
  if(name==='sentitems')sent=folder.id;else{excluded.add(folder.id);if(folder.childFolderCount)queue.push(folder);}
 }
 let requests=0;
 while(queue.length){const folder=queue.shift()!;const endpoint='/me/mailFolders/'+encodeURIComponent(folder.id)+'/childFolders';let path=endpoint+'?$select=id,childFolderCount&$top=50';
  for(;;){if(++requests>20)throw new Error('Trop de sous-dossiers Outlook pour exclure sûrement la corbeille et les brouillons.');const page=await graph<{value:Folder[];'@odata.nextLink'?:string}>(transport,state,revision,token,path,signal);if(!Array.isArray(page.value)||page.value.length>50)throw new Error('Dossiers Outlook invalides.');for(const child of page.value){if(typeof child.id!=='string'||!child.id)throw new Error('Dossier Outlook invalide.');if(!excluded.has(child.id)){excluded.add(child.id);if(child.childFolderCount)queue.push(child);}}if(!page['@odata.nextLink'])break;path=nextPage(page['@odata.nextLink'],endpoint);}
 }
 return {excluded,sent};
}
export interface OutlookReader {
 aliases:ReadonlySet<string>;
 /** Drafts, junk, outbox and deleted folders, descendants included. */
 excluded:ReadonlySet<string>;sent:string;signal:AbortSignal;
 get<T>(path:string):Promise<T>;
 /** Follows every page of a $search on /me/messages; true when the page limit left results unread. */
 search<T>(query:string,select:string,limit:{pages:number;size:number},onPage:(items:T[])=>void):Promise<boolean>;
}
/** Same guarded, read-only access for another screen: GET /me only, session and
 * account checked around every request, no token handed to the caller. */
export async function readOutlook<T>(transport:Transport,read:(outlook:OutlookReader)=>Promise<T>,callerSignal:AbortSignal,maximum:number):Promise<T>{
 const signal=AbortSignal.any([callerSignal,ms.signal,AbortSignal.timeout(maximum)]);
 const {state,revision,owner,token}=await openMailbox(transport,signal),get=<V>(path:string)=>graph<V>(transport,state,revision,token,path,signal);
 const {excluded,sent}=await mailFolders(transport,state,revision,token,signal);
 return read({aliases:owner.aliases,excluded,sent,signal,get,search:async<V>(query:string,select:string,limit:{pages:number;size:number},onPage:(items:V[])=>void)=>{
  const endpoint='/me/messages',search=JSON.stringify(query);let path=endpoint+'?'+new URLSearchParams({'$search':search,'$select':select,'$top':String(limit.size)});
  for(let page=1;;page++){
   const result=await get<{value:V[];'@odata.nextLink'?:string}>(path);if(!Array.isArray(result.value)||result.value.length>limit.size)throw new Error('Résultats Outlook invalides.');
   onPage(result.value);if(!result['@odata.nextLink'])return false;if(page>=limit.pages)return true;
   path=nextPage(result['@odata.nextLink'],endpoint,search);
  }
 }});
}
function folderPriority(name:string,reference?:string){
 if(reference)return 0;
 const value=normalizeReportIdentity(name);
 return /\b(?:projets?|projects?|marches?|contrats?|clients?|dossiers?|archives?|actifs?|annees?|20\d\d)\b/.test(value)?1:3;
}
function activityScore(value:string){
 const text=normalizeReportIdentity(value);
 // A meeting invitation or an automatic response is not proof of attendance.
 // Rank substantive correspondence first, without changing its evidence type.
 if(/\b(?:invitation|invito|convocation|convocazione|annulee?|annullat[ao]|cancell?ed|reponse automatique|risposta automatica|out of office)\b/.test(text)||/^(?:acceptee?|refusee?|accettat[ao]|rifiutat[ao]|accepted|declined|tentative)\b/.test(text))return -12;
 const outcome=/\b(?:crf|c1n|rapports?|relazion[ei]|livrables?|deliverables?|bilans?|rendicontazione|verbali?|verbale|comptes? rendus?|minutes|restitution|synthese|validation|validazione|finalisation|transmission|trasmissione)\b/.test(text);
 const meeting=/\b(?:reunions?|comites?|copil|cotech|comitat[oi]|riunion[ei]|incontr[oi]|atelier[s]?|tavol[oi]|workshops?|visioconference|videoconferenza|meetings?|coordination|coordinamento|scambi[oi]|echanges?|partenariat[oi]?|partenaires?|partner[s]?)\b/.test(text);
 const followUp=/\b(?:dossier|depot|planning|suivi|travail|pieces|facture|monitoraggio|lavor[oi]|attivita|aggiornamento|avanzamento|budget|depenses|spese)\b/.test(text);
 return (outcome?4:0)+(meeting?4:0)+(followUp?1:0);
}
function searchTerms(scope:ReportSearchScope){
 // Search complete aliases only. Quoting each version keeps constituent words
 // such as UNIT from becoming independent search terms shared by other projects.
 const terms=scope.terms.map(normalizeReportIdentity),variants=new Set(terms);
 for(const term of terms)if(/^[a-z0-9]{2,16}(?: [a-z0-9]{1,16}){1,2}$/.test(term)){
  variants.add(term.replaceAll(' ','-'));variants.add(term.replaceAll(' ','_'));
 }
 const quote=(values:string[])=>values.map(term=>'"'+term+'"').join(' OR ');
 const expanded=quote([...variants]);
 return expanded.length<=1500?expanded:quote(terms);
}
function searchWindows(scope:ReportSearchScope){
 // A single busy thread can otherwise exhaust the page budget before the
 // beginning of a semester is ever reached. Keep a spare page for continuations.
 const days=1+(Date.parse(scope.end)-Date.parse(scope.start))/86400000;
 const count=Math.min(REPORT_OUTLOOK_LIMITS.pagesPerStream-1,Math.ceil(days/62));
 return Array.from({length:count},(_,index)=>({
  start:shiftDay(scope.start,Math.floor(index*days/count)),
  end:shiftDay(scope.start,Math.floor((index+1)*days/count)-1)
 }));
}
async function projectFolders(scope:ReportSearchScope,excluded:Set<string>,get:<T>(path:string)=>Promise<T>,signal:AbortSignal,onWarning:(message:string)=>void){
 const identified=new Map<string,string>(),seen=new Set<string>();
 type Pending={endpoint:string;path?:string;reference?:string;priority:number};
 const queue:Pending[]=[{endpoint:'/me/mailFolders',priority:2}];let pages=0;
 while(queue.length&&pages<REPORT_OUTLOOK_LIMITS.folderPages&&seen.size<REPORT_OUTLOOK_LIMITS.folders){
  queue.sort((a,b)=>a.priority-b.priority);const item=queue.shift()!,path=item.path||item.endpoint+'?'+new URLSearchParams({includeHiddenFolders:'false','$select':'id,displayName,childFolderCount','$top':'50'});
   pages++;
   try{
   const page=await get<{value:Folder[];'@odata.nextLink'?:string}>(path);
   if(!Array.isArray(page.value)||page.value.length>50)throw new Error('Dossiers Outlook invalides.');
   for(const folder of page.value){
    if(typeof folder.id!=='string'||!folder.id||folder.id.length>2048)throw new Error('Dossier Outlook invalide.');
    if(seen.has(folder.id)||excluded.has(folder.id)||seen.size>=REPORT_OUTLOOK_LIMITS.folders)continue;
    seen.add(folder.id);const name=typeof folder.displayName==='string'?folder.displayName:'';
    if(hasConflictingReportProject(scope,name))continue;
    const reference=projectReference(scope,name)||item.reference;
    if(reference&&identified.size<REPORT_OUTLOOK_LIMITS.projectFolders)identified.set(folder.id,reference);
    if(folder.childFolderCount)queue.push({endpoint:'/me/mailFolders/'+encodeURIComponent(folder.id)+'/childFolders',priority:folderPriority(name,reference),...(reference?{reference}:{})});
   }
   if(page['@odata.nextLink'])queue.push({...item,path:nextPage(page['@odata.nextLink'],item.endpoint),priority:item.reference?0:Math.max(2,item.priority)});
   }catch(error){signal.throwIfAborted();if(sessionFailure(error))throw error;const status=statusOf(error);onWarning('Lecture partielle : une branche de dossiers Outlook n’a pas pu être parcourue'+(status?' (HTTP '+status+')':'')+'. Les autres branches ont été poursuivies.');}
 }
 return {identified,limited:queue.length>0,projectLimited:queue.some(item=>!!item.reference)};
}
function externalAddresses(values:Address[],owner:Connection){
 const domains=new Set([...owner.aliases].map(address=>address.split('@')[1]));
 return [...new Set(values.map(value=>value?.emailAddress?.address).filter((value):value is string=>typeof value==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)).map(normalize).filter(value=>!owner.aliases.has(value)&&!domains.has(value.split('@')[1])))].slice(0,20);
}
function addressPairs(addresses:string[]){const result:string[]=[];for(let i=0;i<addresses.length;i++)for(let j=i+1;j<addresses.length;j++)result.push([addresses[i],addresses[j]].sort().join('\n'));return result;}
async function sourceId(owner:string,id:string){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(owner+'\n'+id));return 'mail:'+Array.from(new Uint8Array(bytes),value=>value.toString(16).padStart(2,'0')).join('');}

/** Searches only the selected user's mailbox. First retrieve bounded metadata;
 * drafts, junk and deleted folders (including descendants) are excluded before
 * requesting a body. /me/messages also covers classified and archived messages.
 * Limits are explicit: two date-filtered streams, four pages each, forty bodies.
 */
export async function searchReportOutlook(transport:Transport,input:ReportSearchScope,callerSignal?:AbortSignal,onProgress?:(progress:ReportOutlookProgress)=>void,onWarning?:(message:string)=>void):Promise<ReportSource[]>{
 const {signal:lifetime}=ms;
 const finalSignal=callerSignal?AbortSignal.any([callerSignal,lifetime]):lifetime;
 const scope=validateReportSearchScope(input),deadline=AbortSignal.timeout(60000),signal=AbortSignal.any([finalSignal,deadline]);
 let pages=0,metadataRequests=0,readCount=0,sourceCount=0,total:number|undefined;
 const progress=(phase:ReportOutlookProgress['phase'],candidates=0,stream?:'received'|'sent')=>{
  signal.throwIfAborted();
  // An observer cannot fail the search; cancellation still takes effect before
  // the next request, including when requested by the observer itself.
  try{onProgress?.({phase,pages,candidates,read:readCount,sources:sourceCount,...(total!==undefined?{total}:{}),...(stream?{stream}:{})});}catch{}
  signal.throwIfAborted();
 };
 progress('identity');const {state,revision,owner,token}=await openMailbox(transport,signal);
 progress('folders');
 const {excluded,sent}=await mailFolders(transport,state,revision,token,signal),candidates=new Map<string,Message>();
 progress('search');
 const terms=searchTerms(scope),select='id,subject,parentFolderId,isDraft,receivedDateTime,sentDateTime,from,sender,toRecipients,ccRecipients,conversationId,hasAttachments';
 const direction=(message:Message):'sent'|'received'=>message.parentFolderId===sent||owner.aliases.has(normalize(message.sender?.emailAddress?.address||''))?'sent':'received';
 const eligible=(message:Message)=>typeof message.id==='string'&&message.id.length>0&&message.id.length<=2048&&!!message.parentFolderId&&!excluded.has(message.parentFolderId)&&message.isDraft===false;
 const warned=new Set<string>();
 const warn=(message:string)=>{if(warned.has(message))return;warned.add(message);try{onWarning?.(message);}catch{}};
 const get=<T>(path:string)=>graph<T>(transport,state,revision,token,path,signal);
 const blockedConversations=new Set<string>(),blockedPairs=new Set<string>(),folderReferences=new Map<string,string>(),original=new Set<string>(),readIds=new Set<string>();
 const records:{message:Message;source:ReportSource;links:LinkNames;reference?:string;ambiguous:boolean;attachments:Awaited<ReturnType<typeof readReportAttachments>>['attachments']}[]=[];
 const unavailable=new Set<string>();
 const attachmentBudget=createReportAttachmentBudget();
 const fatal=sessionFailure;
 const optional=async(label:string,work:()=>Promise<void>)=>{try{await work();}catch(error){if(signal.aborted||fatal(error))throw error;warn(label);}};
 const addresses=(message:Message)=>externalAddresses([message.from||{},message.sender||{},...(Array.isArray(message.toRecipients)?message.toRecipients:[]).slice(0,100),...(Array.isArray(message.ccRecipients)?message.ccRecipients:[]).slice(0,100)],owner);
 const markRival=(message:Message)=>{if(message.conversationId)blockedConversations.add(message.conversationId);for(const pair of addressPairs(addresses(message)))blockedPairs.add(pair);};
 const collect=(message:Message)=>{
  if(!eligible(message)||isReportStatement(message.subject||'',''))return;
  const date=localDay(direction(message)==='sent'?message.sentDateTime:message.receivedDateTime);
  if(date<scope.start||date>scope.end)return;
  const subject=plain(message.subject||'');
  if(hasConflictingReportProject(scope,subject)){markRival(message);if(!projectReference(scope,subject))return;}
  candidates.set(message.id,message);
 };
 const dateFilter='(receivedDateTime ge '+shiftDay(scope.start,-1)+'T00:00:00Z and receivedDateTime lt '+shiftDay(scope.end,2)+'T00:00:00Z) or (sentDateTime ge '+shiftDay(scope.start,-1)+'T00:00:00Z and sentDateTime lt '+shiftDay(scope.end,2)+'T00:00:00Z)';
 const retain=async(message:Message,text:string,metadataOnly=false,links:LinkNames=new Map())=>{
  if(metadataOnly&&unavailable.has(message.id))return;
  const discard=()=>{if(!metadataOnly)unavailable.add(message.id);const index=records.findIndex(record=>record.message.id===message.id);if(index>=0)records.splice(index,1);};
  if(!eligible(message)){discard();return;}
  const kind=direction(message),stamp=instant(kind==='sent'?message.sentDateTime:message.receivedDateTime),title=maskReportText(plain(message.subject||'Message Outlook',false,links)).slice(0,300),date=stamp?billingToday(new Date(stamp)):'';
  if(!date||date<scope.start||date>scope.end||isReportStatement(title,text)){discard();return;}
  let ambiguous=hasConflictingReportProject(scope,title+'\n'+text);
  const direct=projectReference(scope,title+'\n'+text);
  if(ambiguous&&!metadataOnly)unavailable.add(message.id);
  if(ambiguous){markRival(message);if(!direct||metadataOnly){discard();return;}}
  const folder=!ambiguous&&message.parentFolderId?folderReferences.get(message.parentFolderId):undefined,reference=direct||folder;
  if(metadataOnly&&(!reportSubjectHasWorkTopic(title)||!reference))return;
  const from=message.from?.emailAddress,sender=[from?.name?.trim(),from?.address?.trim()].filter(Boolean).join(' · ').slice(0,300);
  const id=records.find(record=>record.message.id===message.id)?.source.id||await sourceId(owner.profileId,message.id);
  const source:ReportSource={id,kind:'mail',direction:kind,title,text,date,...(sender?{sender}:{}),...(instant(message.sentDateTime)?{sentAt:instant(message.sentDateTime)}:{})};
  if(!direct&&reference)source.projectEvidence={kind:'folder',reference};
  const record={message,source,reference,links,ambiguous,attachments:[]};
  const previous=records.findIndex(value=>value.message.id===message.id);
  if(previous>=0)records[previous]=record;else if(records.length<REPORT_OUTLOOK_LIMITS.bodies)records.push(record);
 };
 const read=async(candidate:Message)=>{
  const message=await get<Message>('/me/messages/'+encodeURIComponent(candidate.id)+'?'+new URLSearchParams({'$select':select+',body,uniqueBody'}));
  if(message.id!==candidate.id){unavailable.add(candidate.id);const index=records.findIndex(record=>record.message.id===candidate.id);if(index>=0)records.splice(index,1);return;}
  const links:LinkNames=new Map();
  await retain(message,messageText(message,links),false,links);
 };
 const readAttachments=async(record:typeof records[number])=>{
  const {message}=record;
  if(message.hasAttachments===true&&!record.ambiguous)await optional('Lecture partielle : certaines pièces jointes Outlook n’ont pas pu être lues ; les autres éléments restent disponibles.',async()=>{
   progress('attachments',candidates.size);
   const base='/me/messages/'+encodeURIComponent(message.id)+'/attachments';
   const result=await readReportAttachments(scope,{signal,budget:attachmentBudget,
    list:async()=>{const page=await get<{value:ReportAttachmentMetadata[]}>(base+'?'+new URLSearchParams({'$select':'id,name,contentType,size,isInline','$top':'30'}));if(!Array.isArray(page.value)||page.value.length>30)throw new Error('Pièces jointes Outlook invalides.');return page.value;},
    download:(id,attachmentSignal,maximumBytes)=>graph<Uint8Array>(transport,state,revision,token,base+'/'+encodeURIComponent(id)+'/$value',attachmentSignal,true,maximumBytes)
   });
   record.attachments=result.attachments;
   if(result.conflicting){record.ambiguous=true;markRival(message);if(!projectReference(scope,record.source.title+'\n'+record.source.text)){record.reference=undefined;delete record.source.projectEvidence;}}
   else if(!record.reference&&result.reference){record.reference=result.reference;record.source.projectEvidence={kind:'attachment',reference:result.reference};}
   for(const warning of result.warnings)warn(warning);
  });
 };
 const byDate=(a:Message,b:Message)=>instant(direction(b)==='sent'?b.sentDateTime:b.receivedDateTime).localeCompare(instant(direction(a)==='sent'?a.sentDateTime:a.receivedDateTime));
 const byActivity=(a:Message,b:Message)=>activityScore(b.subject||'')-activityScore(a.subject||'')||byDate(a,b);
 const selectBodies=(messages:Message[],limit:number)=>{
  if(messages.length<=limit)return messages.sort(byActivity);
  // Keep different months and correspondence threads in a bounded read. A
  // later reply is still eligible: it can document a distinct piece of work.
  const months=new Map<string,number>(),threads=new Map<string,number>();
  const describe=(message:Message)=>{
   const own=direction(message)==='sent',subject=message.subject||'';
   const month=localDay(own?message.sentDateTime:message.receivedDateTime).slice(0,7);
   const thread=message.conversationId?'id:'+message.conversationId:'subject:'+normalizeReportIdentity(subject.replace(/^(?:\s*(?:re|tr|fwd?|rv|r|i)\s*:\s*)+/i,''));
   const score=activityScore(subject)+(own?3:0)+(message.hasAttachments?1:0);
   return {message,month,thread,score};
  };
  const count=({month,thread}:ReturnType<typeof describe>)=>{
   months.set(month,(months.get(month)||0)+1);threads.set(thread,(threads.get(thread)||0)+1);
  };
  for(const id of readIds){const previous=candidates.get(id);if(previous)count(describe(previous));}
  const pool=messages.sort(byDate).map(describe),selected:Message[]=[];
  while(pool.length&&selected.length<limit){
   let best=0,highest=-Infinity;
   for(const [index,item] of pool.entries()){
    const score=item.score-Math.min(3,months.get(item.month)||0)*4-Math.min(3,threads.get(item.thread)||0)*6;
    if(score>highest){best=index;highest=score;}
   }
   const [chosen]=pool.splice(best,1);count(chosen);selected.push(chosen.message);
  }
  return selected;
 };
 const readBatch=async(selected:Message[])=>{
  if(!selected.length&&total!==undefined)return;
  total=readCount+selected.length;progress('reading',candidates.size);
  for(let offset=0;offset<selected.length;offset+=4){
   const batch=selected.slice(offset,offset+4);for(const candidate of batch)readIds.add(candidate.id);
   const results=await Promise.allSettled(batch.map(read));readCount+=batch.length;sourceCount=records.filter(record=>record.reference).length;
   for(const result of results)if(result.status==='rejected'&&fatal(result.reason))throw result.reason;
   for(let i=0;i<results.length;i++){
    const result=results[i];if(result.status==='fulfilled')continue;
    if([404,410].includes(statusOf(result.reason)||0)){unavailable.add(batch[i].id);const index=records.findIndex(record=>record.message.id===batch[i].id);if(index>=0)records.splice(index,1);}
    else if(result.reason&&typeof result.reason==='object'&&'name'in result.reason&&result.reason.name==='TimeoutError')await retain(batch[i],'',true);
    warn('Lecture partielle : certains corps de mails n’ont pas pu être lus ; les éléments vérifiés restent disponibles.');
   }
   signal.throwIfAborted();
   sourceCount=records.filter(record=>record.reference).length;progress('reading',candidates.size);
  }
 };
 try{
 const windows=searchWindows(scope);
 for(const field of ['received','sent'] as const){
  // Graph's search dates are not the consultant's local civil dates. Widen the
  // index window, then enforce the exact Europe/Paris day on each returned item.
  const endpoint='/me/messages';
  const queue=windows.map(({start,end})=>{
   const search=JSON.stringify(field+'>='+shiftDay(start,-1)+' AND '+field+'<'+shiftDay(end,2)+' AND ('+terms+')');
   const path=endpoint+'?'+new URLSearchParams({'$search':search,'$select':select,'$top':String(REPORT_OUTLOOK_LIMITS.pageSize)});
   if(path.length>8000)throw new Error('Réduisez les références recherchées pour ce projet.');
   return {search,path};
  });
  for(let page=0;queue.length&&page<REPORT_OUTLOOK_LIMITS.pagesPerStream;page++){
   const {search,path}=queue.shift()!;
   metadataRequests++;
   const result=await graph<{value:Message[];'@odata.nextLink'?:string}>(transport,state,revision,token,path,signal);if(!Array.isArray(result.value)||result.value.length>REPORT_OUTLOOK_LIMITS.pageSize)throw new Error('Résultats Outlook invalides.');
   // Graph sent/received are dates, not message direction. A reply archived
   // outside Sent Items may be returned on either page; collect() rechecks
   // eligibility, actual direction, date and project, and deduplicates by ID.
   for(const message of result.value){collect(message);if(candidates.has(message.id))original.add(message.id);}
   pages++;progress('search',candidates.size,field);
   if(result['@odata.nextLink'])queue.push({search,path:nextPage(result['@odata.nextLink'],endpoint,search)});
  }
  if(queue.length)warn('Recherche ciblée : les échanges ont été répartis sur la période avant de parcourir les pages supplémentaires.');
 }
 await readBatch(selectBodies([...candidates.values()],12));
 await optional('Lecture partielle : la découverte des dossiers Outlook a été interrompue ; les échanges déjà identifiés restent disponibles.',async()=>{
  const discovered=await projectFolders(scope,excluded,get,signal,warn);
  for(const [id,reference]of discovered.identified)folderReferences.set(id,reference);
  if(discovered.limited)warn(discovered.projectLimited?'Lecture partielle : certains sous-dossiers identifiés du projet n’ont pas été parcourus (limite de recherche).':'Recherche ciblée : les autres branches Outlook n’ont pas toutes été parcourues ; les dossiers identifiés ont été privilégiés.');
 });
 for(const record of records)if(!record.reference&&!record.ambiguous){const reference=folderReferences.get(record.message.parentFolderId||'');if(reference){record.reference=reference;record.source.projectEvidence={kind:'folder',reference};}}
 let folderPages=0;
 await optional('Lecture partielle : certains dossiers du projet n’ont pas pu être lus ; les autres éléments restent disponibles.',async()=>{
  const queue=[...folderReferences.keys()].map(id=>{const endpoint='/me/mailFolders/'+encodeURIComponent(id)+'/messages';return {id,endpoint,path:endpoint+'?'+new URLSearchParams({'$filter':dateFilter,'$select':select,'$top':'25'}),filter:dateFilter as string|null};});
  const room=()=>folderPages<REPORT_OUTLOOK_LIMITS.folderMessagePages&&metadataRequests<REPORT_OUTLOOK_LIMITS.metadataPages-REPORT_OUTLOOK_LIMITS.periodPages;
  while(queue.length&&room()){
   const item=queue.shift()!;
   try{
    let result:{value:Message[];'@odata.nextLink'?:string},recovered=false;
    folderPages++;metadataRequests++;
    try{result=await get<typeof result>(item.path);}
    catch(error){
     if(item.filter===null||![400,422].includes(statusOf(error)||0)||!room())throw error;
     // Some Exchange folders reject a compound received/sent filter. Read only
     // this exact folder, newest first, then enforce Paris dates before bodies.
     item.filter=null;item.path=item.endpoint+'?'+new URLSearchParams({'$select':select,'$top':'25','$orderby':'receivedDateTime desc'});
     folderPages++;metadataRequests++;result=await get<typeof result>(item.path);recovered=true;
    }
    if(!Array.isArray(result.value)||result.value.length>25)throw new Error('Résultats Outlook invalides.');
    for(const message of result.value)if(message.parentFolderId===item.id)collect(message);
    pages++;progress('search',candidates.size);
    if(recovered)warn('Recherche ciblée : un filtre de dates Outlook a été refusé ; le même dossier a été repris avec contrôle local de la période.');
    if(result['@odata.nextLink'])queue.push({...item,path:nextPage(result['@odata.nextLink'],item.endpoint,undefined,item.filter)});
   }catch(error){signal.throwIfAborted();if(fatal(error))throw error;const status=statusOf(error);warn('Lecture partielle : un dossier du projet n’a pas pu être lu'+(status?' (HTTP '+status+')':'')+'. Les autres dossiers ont été poursuivis.');}
  }
  if(queue.length)warn('Recherche ciblée : les échanges des dossiers du projet ont été répartis entre dossiers avant lecture de pages supplémentaires.');
 });
 await optional('Le complément Outlook est partiel ; les échanges déjà identifiés restent disponibles.',async()=>{
  const pairCounts=new Map<string,number>();
  for(const record of records)if(record.reference&&!record.ambiguous)for(const pair of addressPairs(addresses(record.message)))pairCounts.set(pair,(pairCounts.get(pair)||0)+1);
  const indirectPossible=records.some(record=>record.reference&&!record.ambiguous&&!!record.message.conversationId)||[...pairCounts.values()].some(count=>count>=2);
  const filters=['('+dateFilter+') and hasAttachments eq true',...(indirectPossible?[dateFilter]:[])];
  for(const filter of filters){
   const endpoint='/me/messages';let path=endpoint+'?'+new URLSearchParams({'$filter':filter,'$select':select,'$top':'25'});
   for(let page=0;path&&page<2&&metadataRequests<REPORT_OUTLOOK_LIMITS.metadataPages;page++){
    metadataRequests++;
    const result=await get<{value:Message[];'@odata.nextLink'?:string}>(path);if(!Array.isArray(result.value)||result.value.length>25)throw new Error('Résultats Outlook invalides.');for(const message of result.value)collect(message);pages++;progress('search',candidates.size);path=result['@odata.nextLink']?nextPage(result['@odata.nextLink'],endpoint,undefined,filter):'';
   }
   if(path)warn('Recherche ciblée : le complément de période est borné ; les échanges les plus pertinents et les pièces jointes ont été privilégiés.');
  }
 });
 const remaining=[...candidates.values()].filter(message=>!readIds.has(message.id)),slots=REPORT_OUTLOOK_LIMITS.bodies-readCount;
 const anchoredThreads=new Set(records.filter(record=>record.reference&&!record.ambiguous).map(record=>record.message.conversationId).filter(id=>id&&!blockedConversations.has(id)));
 const targeted:Message[]=[],broad:Message[]=[];
 for(const message of remaining){
  const relevant=folderReferences.has(message.parentFolderId||'')||original.has(message.id)||projectReference(scope,message.subject||'')||anchoredThreads.has(message.conversationId);
  (relevant?targeted:broad).push(message);
 }
 // The period supplement can identify an otherwise unlabelled attachment.
 // It must not displace correspondence already tied to the project.
 const selected=selectBodies(targeted,slots);
 if(selected.length<slots)selected.push(...selectBodies(broad,slots-selected.length));
 await readBatch(selected);
 const attachmentCandidates=records.filter(record=>record.message.hasAttachments===true&&!record.ambiguous).sort((a,b)=>Number(folderReferences.has(b.message.parentFolderId||''))-Number(folderReferences.has(a.message.parentFolderId||''))||reportActivityScore(b.source.title+'\n'+b.source.text)-reportActivityScore(a.source.title+'\n'+a.source.text)||Number(!!b.reference)-Number(!!a.reference)||byActivity(a.message,b.message));
 for(const record of attachmentCandidates){
  if(attachmentBudget.downloaded>=REPORT_ATTACHMENT_LIMITS.files||attachmentBudget.listed>=REPORT_ATTACHMENT_LIMITS.listings||attachmentBudget.bytes>=REPORT_ATTACHMENT_LIMITS.bytes||attachmentBudget.text>=REPORT_ATTACHMENT_LIMITS.text){warn(REPORT_ATTACHMENT_LIMIT_WARNING);break;}
  await readAttachments(record);
 }
 }catch(error){
  if(callerSignal?.aborted||fatal(error))throw error;
  for(const candidate of [...candidates.values()].sort(byActivity)){
   if(records.length>=REPORT_OUTLOOK_LIMITS.bodies)break;
   if(!records.some(record=>record.message.id===candidate.id))await retain(candidate,'',true);
  }
  if(!records.some(record=>record.reference))throw error;
  warn(deadline.aborted?'La durée maximale de recherche Outlook est atteinte ; seuls les éléments déjà lus sont proposés.':'Lecture partielle : la collecte Outlook a été interrompue ; les éléments vérifiés restent disponibles.');
 }
 // Collection has its own deadline. Finalization must use the normal session
 // transport timeout, not a five-second timer or an almost-expired Graph signal.
 finalSignal.throwIfAborted();if(states.get(transport)!==state||state.revision!==revision)throw changed();
 const conversations=new Map<string,string>(),pairs=new Map<string,{reference:string;messages:Set<string>}>();
 const documentAddresses=(values:string[])=>externalAddresses(values.map(address=>({emailAddress:{address}})),owner);
 for(const record of records)if(record.reference&&!record.ambiguous){
  if(record.message.conversationId&&!blockedConversations.has(record.message.conversationId))conversations.set(record.message.conversationId,record.reference);
  for(const group of [addresses(record.message),...record.attachments.map(document=>documentAddresses(document.addresses))])for(const pair of addressPairs(group)){
   const entry=pairs.get(pair)||{reference:record.reference,messages:new Set<string>()};entry.messages.add(record.message.id);pairs.set(pair,entry);
  }
 }
 const correspondentReference=(groups:string[][])=>groups.flatMap(addressPairs).filter(pair=>!blockedPairs.has(pair)).map(pair=>pairs.get(pair)).find(entry=>entry&&entry.messages.size>=2)?.reference;
 const sources:ReportSource[]=[];
 for(const record of records){
  finalSignal.throwIfAborted();
  const conversation=!record.ambiguous&&record.message.conversationId&&!blockedConversations.has(record.message.conversationId)?conversations.get(record.message.conversationId):undefined;
  const correspondents=!record.ambiguous?correspondentReference([addresses(record.message),...record.attachments.map(document=>documentAddresses(document.addresses))]):undefined;
  const indirect=conversation?{kind:'conversation' as const,reference:conversation}:correspondents?{kind:'correspondents' as const,reference:correspondents}:undefined;
  const source={...record.source,...(!record.reference&&indirect?{projectEvidence:indirect}:{})};
  for(const [index,text] of reportProjectPassages(scope,source.title,source.text).entries()){
   const passage=text===source.text?source:{...source,id:await sourceId(owner.profileId,record.message.id+'\nsection '+index),text};
   if((text||reportSubjectHasWorkTopic(passage.title))&&sourceInReportScope(scope,passage)){
    const fileHints=sourceFileNames(passage.title,text,record.links,scope);
    sources.push({...passage,title:passage.title.replace(/⟦\d+⟧/g,linkPlaceholder).slice(0,300),text:text.replace(/⟦\d+⟧/g,linkPlaceholder).slice(0,REPORT_OUTLOOK_LIMITS.text),...(fileHints.length?{fileHints}:{})});
   }
  }
  for(const document of record.attachments){
   const evidence=document.reference?{kind:'attachment' as const,reference:document.reference}:!record.ambiguous&&record.source.projectEvidence?.kind==='folder'?record.source.projectEvidence:conversation?{kind:'conversation' as const,reference:conversation}:!record.ambiguous&&correspondentReference([documentAddresses(document.addresses)])?{kind:'correspondents' as const,reference:correspondentReference([documentAddresses(document.addresses)])!}:undefined;
   if(!evidence)continue;
   const attachment={...record.source,kind:'file' as const,id:await sourceId(owner.profileId,record.message.id+'\n'+document.id),title:plain(document.name).slice(0,300),text:plain(document.text).slice(0,4000),projectEvidence:evidence};
   if(attachment.text&&sourceInReportScope(scope,attachment))sources.push(attachment);
  }
 }
 sourceCount=sources.length;total=readCount;
 // Deadline expiry may return verified partial results, never a caller/session cancellation.
 const pending=sessionFlights.get(transport);if(pending?.state===state&&pending.revision===revision)sessionFlights.delete(transport);
 await guard(transport,state,revision,finalSignal);finalSignal.throwIfAborted();try{onProgress?.({phase:'complete',pages,candidates:candidates.size,read:readCount,sources:sourceCount,total});}catch{}finalSignal.throwIfAborted();return sources;
}
