import {PublicClientApplication} from '@azure/msal-browser';
import type {AccountInfo,AuthenticationResult} from '@azure/msal-browser';
import type {BillingTransport} from '../billing-contracts';
import type {ReportSearchScope,ReportSource} from '../billing-report-assist';
import {validateReportSearchScope,sourceInReportScope,normalizeReportIdentity,projectReference,hasConflictingReportProject} from '../billing-report-scope';
import {readReportAttachments,createReportAttachmentBudget} from './billing-report-attachments';
import type {ReportAttachmentMetadata} from './billing-report-attachments';
import {outlookConfig,outlookReportScopes} from '../microsoft-outlook-config';
import {billingToday} from '../billing-quote-domain';

/** This client never shares the sending flow's sessionStorage cache. Microsoft
 * may include previously consented scopes for this app in a token; regardless,
 * only GET /me is implemented here and no token leaves this module. */
const client=new PublicClientApplication({auth:{clientId:outlookConfig.clientId,authority:'https://login.microsoftonline.com/'+outlookConfig.tenantId,redirectUri:outlookConfig.redirectUri},cache:{cacheLocation:'memoryStorage'},system:{popupBridgeTimeout:600000,loggerOptions:{loggerCallback:()=>{},piiLoggingEnabled:false}}});
export const REPORT_OUTLOOK_LIMITS={pagesPerStream:4,pageSize:25,bodies:40,text:4000,folderPages:12,folders:200,projectFolders:8,metadataPages:20,folderMessagePages:8,periodPages:4};
/** Observed work only: total is known after selecting the bounded body batch.
 * No mailbox identity, message metadata or content is passed to the observer. */
export interface ReportOutlookProgress {
 phase:'identity'|'folders'|'search'|'reading'|'attachments'|'complete';
 pages:number;candidates:number;read:number;sources:number;total?:number;stream?:'received'|'sent';
}
type Transport=Pick<BillingTransport,'session'>;
interface Profile {id:string;mail?:string|null;userPrincipalName?:string;proxyAddresses?:string[];}
interface Connection {account:AccountInfo;profileId:string;email:string;aliases:Set<string>;}
interface State {email:string;revision:number;connection?:Connection;}
interface Address {emailAddress?:{address?:string;name?:string};}
interface Message {id:string;subject?:string;parentFolderId?:string;isDraft?:boolean;receivedDateTime?:string;sentDateTime?:string;conversationId?:string;hasAttachments?:boolean;from?:Address;sender?:Address;toRecipients?:Address[];ccRecipients?:Address[];body?:{contentType?:string;content?:string};uniqueBody?:{contentType?:string;content?:string};}
interface Folder {id:string;displayName?:string;childFolderCount?:number;}
const states=new WeakMap<Transport,State>();
const normalize=(value:string)=>value.trim().toLowerCase();
let initializing:Promise<void>|undefined,initialized=false;
const initialize=()=>initializing||=(client.initialize().then(()=>{initialized=true;}));
const changed=()=>Object.assign(new Error('La session CDInnov ou le compte Outlook a changé. Reconnectez votre propre compte.'),{code:'REPORT_SESSION_CHANGED'});
function abortable<T>(promise:Promise<T>,signal:AbortSignal):Promise<T>{
 signal.throwIfAborted();return new Promise((resolve,reject)=>{
  const abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true});
  promise.then(value=>{signal.removeEventListener('abort',abort);if(signal.aborted)reject(signal.reason);else resolve(value);},error=>{signal.removeEventListener('abort',abort);reject(error);});
 });
}
async function guard(transport:Transport,state:State,revision:number,signal:AbortSignal){
 signal.throwIfAborted();if(states.get(transport)!==state||state.revision!==revision)throw changed();
 const session=await abortable(transport.session(),signal);
 if(normalize(session.email)!==state.email||states.get(transport)!==state||state.revision!==revision){state.revision++;state.connection=undefined;throw changed();}
}
async function bytes(response:Response,signal:AbortSignal,maximum:number):Promise<Uint8Array>{
 const reader=response.body?.getReader();if(!reader)throw new Error('Réponse Outlook vide.');
 const chunks:Uint8Array[]=[];let size=0;const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
 try{
  for(;;){signal.throwIfAborted();const part=await reader.read();signal.throwIfAborted();if(part.done)break;size+=part.value.length;if(size>maximum)throw new Error('Un message ou une pièce jointe Outlook est trop volumineux pour cette recherche.');chunks.push(part.value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  return bytes;
 }finally{signal.removeEventListener('abort',abort);void reader.cancel().catch(()=>{});}
}
async function graph<T>(transport:Transport,state:State,revision:number,token:string,path:string,signal:AbortSignal,binary=false):Promise<T>{
 if(!/^\/me(?:\/|\?|$)/.test(path))throw new Error('Adresse Outlook non autorisée.');
 const target=new URL('https://graph.microsoft.com/v1.0'+path);
 if(target.origin!=='https://graph.microsoft.com'||target.username||target.password||!/^\/v1\.0\/me(?:\/|$)/.test(target.pathname)||target.pathname!=='/v1.0'+path.split('?')[0])throw new Error('Adresse Outlook non autorisée.');
 await guard(transport,state,revision,signal);
 const timeout=AbortSignal.any([signal,AbortSignal.timeout(20000)]);
 const response=await fetch(target.href,{method:'GET',redirect:'error',credentials:'omit',cache:'no-store',signal:timeout,headers:{Authorization:'Bearer '+token,Accept:binary?'application/octet-stream':'application/json',Prefer:'IdType="ImmutableId", outlook.body-content-type="text"'}});
 if(!response.ok){void response.body?.cancel().catch(()=>{});await guard(transport,state,revision,signal);if(response.status===401)state.connection=undefined;throw Object.assign(new Error(response.status===401?'Reconnectez votre compte Outlook pour lire vos messages.':response.status===403?'Microsoft n’a pas autorisé Mail.Read pour ce compte. Votre organisation peut demander une autorisation administrateur.':response.status===429?'Outlook est momentanément occupé. Réessayez dans quelques instants.':'La lecture Outlook n’a pas abouti. Réessayez.'),{status:response.status});}
 const raw=await bytes(response,timeout,binary?5*1024*1024:1_000_000),data=binary?raw:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));await guard(transport,state,revision,signal);return data as T;
}
function profileAliases(profile:Profile){
 const values=[profile.mail,profile.userPrincipalName,...(Array.isArray(profile.proxyAddresses)?profile.proxyAddresses.filter(value=>typeof value==='string'&&/^smtp:/i.test(value)).map(value=>value.slice(5)):[])];
 return new Set(values.filter((value):value is string=>typeof value==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())).map(normalize));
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
 const [,session]=await Promise.all([initialize(),transport.session()]),email=normalize(session.email);let state=states.get(transport);
 if(!state||state.email!==email){if(state){state.revision++;if(state.connection)await client.clearCache({account:state.connection.account});}state={email,revision:0};states.set(transport,state);}
 return state.connection?{email:state.connection.email}:null;
}
export async function connectReportOutlook(transport:Transport):Promise<{email:string}>{
 // Modal opening prepares MSAL/session. In the normal click path there is no
 // asynchronous operation before loginPopup, preserving browser activation.
 if(!initialized||!states.has(transport))await reportOutlookConnection(transport);
 const state=states.get(transport)!,revision=++state.revision,previous=state.connection;let result:AuthenticationResult|undefined;
 try{
  result=await client.loginPopup({scopes:[...outlookReportScopes],loginHint:state.email,prompt:'select_account'});
  const connection=await identity(transport,state,revision,result,AbortSignal.timeout(45000));state.connection=connection;return {email:connection.email};
 }catch(error){
  await guard(transport,state,revision,AbortSignal.timeout(15000));state.connection=previous;
  if(result?.account&&result.account.homeAccountId!==previous?.account.homeAccountId)await client.clearCache({account:result.account});
  throw error;
 }
}
export async function disconnectReportOutlook(transport:Transport):Promise<void>{
 const state=states.get(transport);if(!state)return;const account=state.connection?.account;state.revision++;state.connection=undefined;
 if(account)await client.clearCache({account});
}
function plain(value:string,html=false){
 let text=value;
 if(html)text=text.replace(/<(script|style|head|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'').replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi,'\n').replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|lt|gt|quot|apos|#39);/gi,entity=>({'&nbsp;':' ','&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&#39;':"'"}[entity.toLowerCase()]||' ')).replace(/&#(x[0-9a-f]+|\d+);/gi,(_,code)=>{const number=code[0].toLowerCase()==='x'?parseInt(code.slice(1),16):Number(code);return number>=32&&number<=0x10ffff?String.fromCodePoint(number):' ';});
 return text.replace(/\r\n?/g,'\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'').replace(/[\u00a0\u202f]/g,' ').replace(/[\p{L}\p{M}\p{N}_.+%-]+@[\p{L}\p{M}\p{N}.-]+\.[\p{L}\p{N}-]{2,}/gu,'[adresse masquée]').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim();
}
function messageText(message:Message){
 const body=message.uniqueBody?.content?message.uniqueBody:message.body;
 const rows=plain(body?.content||'',body?.contentType?.toLowerCase()==='html').split('\n'),out:string[]=[];
 for(let i=0;i<rows.length;i++){
  const line=rows[i].trim();
  if(/^[-_]{2,}\s*(?:original message|message d'origine|message transféré|forwarded message)/i.test(line)||/^le .{5,200}(?:a écrit|wrote)\s*:/i.test(line)||/^(?:on .{5,200}wrote:|envoyé depuis|sent from my|--\s*$)/i.test(line))break;
  if(/^(?:de|from)\s*:/i.test(line)&&rows.slice(i+1,i+5).some(row=>/^(?:envoyé|sent|à|to|objet|subject)\s*:/i.test(row.trim())))break;
  if(!/^>/.test(line))out.push(rows[i]);
 }
 return out.join('\n').trim().slice(0,REPORT_OUTLOOK_LIMITS.text);
}
const instant=(value:unknown)=>typeof value==='string'&&/^\d{4}-\d\d-\d\dT/.test(value)&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():'';
const localDay=(value:unknown)=>{const stamp=instant(value);return stamp?billingToday(new Date(stamp)):'';};
const shiftDay=(value:string,offset:number)=>{const date=new Date(value+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+offset);return date.toISOString().slice(0,10);};
function nextPage(value:unknown,expected:string,search?:string,filter?:string){
 if(typeof value!=='string'||value.length>10000)throw new Error('Pagination Outlook invalide.');
 const url=new URL(value);if(url.origin!=='https://graph.microsoft.com'||url.username||url.password||url.hash||url.pathname!=='/v1.0'+expected||search!==undefined&&url.searchParams.get('$search')!==search||filter!==undefined&&url.searchParams.get('$filter')!==filter)throw new Error('Pagination Outlook non autorisée.');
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
async function projectFolders(scope:ReportSearchScope,excluded:Set<string>,get:<T>(path:string)=>Promise<T>){
 const identified=new Map<string,string>(),seen=new Set<string>();
 const queue:{endpoint:string;reference?:string}[]=[{endpoint:'/me/mailFolders'}];let pages=0;
 while(queue.length&&pages<REPORT_OUTLOOK_LIMITS.folderPages&&seen.size<REPORT_OUTLOOK_LIMITS.folders){
  const item=queue.shift()!;let path=item.endpoint+'?'+new URLSearchParams({includeHiddenFolders:'false','$select':'id,displayName,childFolderCount','$top':'50'});
  while(path&&pages<REPORT_OUTLOOK_LIMITS.folderPages&&seen.size<REPORT_OUTLOOK_LIMITS.folders){
   const page=await get<{value:Folder[];'@odata.nextLink'?:string}>(path);pages++;
   if(!Array.isArray(page.value)||page.value.length>50)throw new Error('Dossiers Outlook invalides.');
   for(const folder of page.value){
    if(typeof folder.id!=='string'||!folder.id||folder.id.length>2048)throw new Error('Dossier Outlook invalide.');
    if(seen.has(folder.id)||excluded.has(folder.id)||seen.size>=REPORT_OUTLOOK_LIMITS.folders)continue;
    seen.add(folder.id);const name=typeof folder.displayName==='string'?folder.displayName:'';
    if(hasConflictingReportProject(scope,name))continue;
    const reference=projectReference(scope,name)||item.reference;
    if(reference&&identified.size<REPORT_OUTLOOK_LIMITS.projectFolders)identified.set(folder.id,reference);
    if(folder.childFolderCount)queue.push({endpoint:'/me/mailFolders/'+encodeURIComponent(folder.id)+'/childFolders',...(reference?{reference}:{})});
   }
   path=page['@odata.nextLink']?nextPage(page['@odata.nextLink'],item.endpoint):'';
  }
 }
 return {identified,limited:queue.length>0||pages>=REPORT_OUTLOOK_LIMITS.folderPages||seen.size>=REPORT_OUTLOOK_LIMITS.folders};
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
 const scope=validateReportSearchScope(input),deadline=AbortSignal.timeout(60000),signal=callerSignal?AbortSignal.any([callerSignal,deadline]):deadline;
 let pages=0,readCount=0,sourceCount=0,total:number|undefined;
 const progress=(phase:ReportOutlookProgress['phase'],candidates=0,stream?:'received'|'sent')=>{
  signal.throwIfAborted();
  // An observer cannot fail the search; cancellation still takes effect before
  // the next request, including when requested by the observer itself.
  try{onProgress?.({phase,pages,candidates,read:readCount,sources:sourceCount,...(total!==undefined?{total}:{}),...(stream?{stream}:{})});}catch{}
  signal.throwIfAborted();
 };
 progress('identity');await reportOutlookConnection(transport);signal.throwIfAborted();const state=states.get(transport)!,revision=state.revision,connection=state.connection;
 if(!connection)throw new Error('Connectez votre compte Outlook pour rechercher vos échanges.');
 await guard(transport,state,revision,signal);
 let authentication:AuthenticationResult;
 try{authentication=await abortable(client.acquireTokenSilent({scopes:[...outlookReportScopes],account:connection.account}),signal);}catch{signal.throwIfAborted();throw new Error('Votre connexion Outlook doit être renouvelée. Reconnectez votre compte Microsoft.');}
 await guard(transport,state,revision,signal);
 const owner=await identity(transport,state,revision,authentication,signal);
 if(owner.profileId!==connection.profileId||owner.account.homeAccountId!==connection.account.homeAccountId){state.connection=undefined;throw changed();}
 progress('folders');
 const token=authentication.accessToken,{excluded,sent}=await mailFolders(transport,state,revision,token,signal),candidates=new Map<string,Message>();
 progress('search');
 const terms=scope.terms.map(term=>'"'+normalizeReportIdentity(term)+'"').join(' OR '),select='id,subject,parentFolderId,isDraft,receivedDateTime,sentDateTime,from,sender,toRecipients,ccRecipients,conversationId,hasAttachments';
 const direction=(message:Message):'sent'|'received'=>message.parentFolderId===sent||owner.aliases.has(normalize(message.sender?.emailAddress?.address||''))?'sent':'received';
 const eligible=(message:Message)=>typeof message.id==='string'&&message.id.length>0&&message.id.length<=2048&&!!message.parentFolderId&&!excluded.has(message.parentFolderId)&&message.isDraft===false;
 const warn=(message:string)=>{try{onWarning?.(message);}catch{}};
 const get=<T>(path:string)=>graph<T>(transport,state,revision,token,path,signal);
 const blockedConversations=new Set<string>(),blockedPairs=new Set<string>(),folderReferences=new Map<string,string>(),original=new Set<string>(),readIds=new Set<string>();
 const records:{message:Message;source:ReportSource;reference?:string;ambiguous:boolean;attachments:Awaited<ReturnType<typeof readReportAttachments>>['attachments']}[]=[];
 const attachmentBudget=createReportAttachmentBudget();
 const fatal=(error:unknown)=>error&&typeof error==='object'&&('code' in error&&error.code==='REPORT_SESSION_CHANGED'||'status' in error&&[401,403].includes(error.status as number));
 const optional=async(label:string,work:()=>Promise<void>)=>{try{await work();}catch(error){if(signal.aborted||fatal(error))throw error;warn(label);}};
 const addresses=(message:Message)=>externalAddresses([message.from||{},message.sender||{},...(Array.isArray(message.toRecipients)?message.toRecipients:[]).slice(0,100),...(Array.isArray(message.ccRecipients)?message.ccRecipients:[]).slice(0,100)],owner);
 const markRival=(message:Message)=>{if(message.conversationId)blockedConversations.add(message.conversationId);for(const pair of addressPairs(addresses(message)))blockedPairs.add(pair);};
 const collect=(message:Message)=>{
  if(!eligible(message))return;
  const date=localDay(direction(message)==='sent'?message.sentDateTime:message.receivedDateTime);
  if(date<scope.start||date>scope.end)return;
  if(hasConflictingReportProject(scope,message.subject||'')){markRival(message);if(!projectReference(scope,message.subject||''))return;}
  candidates.set(message.id,message);
 };
 const dateFilter='(receivedDateTime ge '+shiftDay(scope.start,-1)+'T00:00:00Z and receivedDateTime lt '+shiftDay(scope.end,2)+'T00:00:00Z) or (sentDateTime ge '+shiftDay(scope.start,-1)+'T00:00:00Z and sentDateTime lt '+shiftDay(scope.end,2)+'T00:00:00Z)';
 const read=async(candidate:Message)=>{
  const message=await get<Message>('/me/messages/'+encodeURIComponent(candidate.id)+'?'+new URLSearchParams({'$select':select+',body,uniqueBody'}));
  if(message.id!==candidate.id||!eligible(message))return;
  const kind=direction(message),stamp=instant(kind==='sent'?message.sentDateTime:message.receivedDateTime),text=messageText(message),title=plain(message.subject||'Message Outlook').slice(0,300),date=stamp?billingToday(new Date(stamp)):'';
  if(!date||date<scope.start||date>scope.end)return;
  let ambiguous=hasConflictingReportProject(scope,title+'\n'+text);
  const direct=projectReference(scope,title+'\n'+text);
  if(ambiguous){markRival(message);if(!direct)return;}
  const from=message.from?.emailAddress,sender=[from?.name?.trim(),from?.address?.trim()].filter(Boolean).join(' · ').slice(0,300);
  const source:ReportSource={id:await sourceId(owner.profileId,message.id),kind:'mail',direction:kind,title,text,date,...(sender?{sender}:{}),...(instant(message.sentDateTime)?{sentAt:instant(message.sentDateTime)}:{})};
  let attachments:Awaited<ReturnType<typeof readReportAttachments>>['attachments']=[],attachmentReference:string|undefined;
  if(message.hasAttachments===true&&!ambiguous)await optional('Certaines pièces jointes Outlook n’ont pas pu être lues ; les autres éléments restent disponibles.',async()=>{
   progress('attachments',candidates.size);
   const base='/me/messages/'+encodeURIComponent(message.id)+'/attachments';
   const result=await readReportAttachments(scope,{signal,budget:attachmentBudget,
    list:async()=>{const page=await get<{value:ReportAttachmentMetadata[]}>(base+'?'+new URLSearchParams({'$select':'id,name,contentType,size,isInline','$top':'30'}));if(!Array.isArray(page.value)||page.value.length>30)throw new Error('Pièces jointes Outlook invalides.');return page.value;},
    download:(id,attachmentSignal)=>graph<Uint8Array>(transport,state,revision,token,base+'/'+encodeURIComponent(id)+'/$value',attachmentSignal,true)
   });
   attachments=result.attachments;attachmentReference=result.reference;if(result.conflicting){ambiguous=true;markRival(message);}for(const warning of result.warnings)warn(warning);
  });
  const folder=!ambiguous&&message.parentFolderId?folderReferences.get(message.parentFolderId):undefined,reference=direct||(!ambiguous?(folder||attachmentReference):undefined);
  if(!direct&&reference)source.projectEvidence={kind:folder?'folder':'attachment',reference};
  records.push({message,source,reference,ambiguous,attachments});
 };
 const byDate=(a:Message,b:Message)=>instant(direction(b)==='sent'?b.sentDateTime:b.receivedDateTime).localeCompare(instant(direction(a)==='sent'?a.sentDateTime:a.receivedDateTime));
 const readBatch=async(selected:Message[])=>{
  if(!selected.length&&total!==undefined)return;
  total=readCount+selected.length;progress('reading',candidates.size);
  for(let offset=0;offset<selected.length;offset+=4){const batch=selected.slice(offset,offset+4);for(const candidate of batch)readIds.add(candidate.id);await Promise.all(batch.map(read));readCount+=batch.length;sourceCount=records.filter(record=>record.reference).length;progress('reading',candidates.size);}
 };
 try{
 for(const field of ['received','sent'] as const){
  // Graph's search dates are not the consultant's local civil dates. Widen the
  // index window, then enforce the exact Europe/Paris day on each returned item.
  const search=JSON.stringify(field+'>='+shiftDay(scope.start,-1)+' AND '+field+'<'+shiftDay(scope.end,2)+' AND ('+terms+')'),endpoint='/me/messages';
  let path=endpoint+'?'+new URLSearchParams({'$search':search,'$select':select,'$top':String(REPORT_OUTLOOK_LIMITS.pageSize)});if(path.length>8000)throw new Error('Réduisez les références recherchées pour ce projet.');
  for(let page=0;page<REPORT_OUTLOOK_LIMITS.pagesPerStream;page++){
   const result=await graph<{value:Message[];'@odata.nextLink'?:string}>(transport,state,revision,token,path,signal);if(!Array.isArray(result.value)||result.value.length>REPORT_OUTLOOK_LIMITS.pageSize)throw new Error('Résultats Outlook invalides.');
   for(const message of result.value){if(direction(message)!==(field==='sent'?'sent':'received'))continue;collect(message);if(candidates.has(message.id))original.add(message.id);}
   pages++;progress('search',candidates.size,field);
   if(!result['@odata.nextLink'])break;path=nextPage(result['@odata.nextLink'],endpoint,search);
  }
 }
 await readBatch([...candidates.values()].sort(byDate).slice(0,24));
 await optional('La découverte des dossiers Outlook est partielle ; les échanges déjà identifiés restent disponibles.',async()=>{
  const discovered=await projectFolders(scope,excluded,get);for(const [id,reference]of discovered.identified)folderReferences.set(id,reference);if(discovered.limited)warn('La recherche des dossiers Outlook a atteint sa limite ; certains dossiers n’ont pas été parcourus.');
 });
 for(const record of records)if(!record.reference&&!record.ambiguous){const reference=folderReferences.get(record.message.parentFolderId||'');if(reference){record.reference=reference;record.source.projectEvidence={kind:'folder',reference};}}
 let folderPages=0;
 await optional('La lecture des dossiers du projet est partielle ; les autres éléments restent disponibles.',async()=>{
  for(const id of folderReferences.keys()){
   const endpoint='/me/mailFolders/'+encodeURIComponent(id)+'/messages';let path=endpoint+'?'+new URLSearchParams({'$filter':dateFilter,'$select':select,'$top':'25'});
   while(path&&folderPages<REPORT_OUTLOOK_LIMITS.folderMessagePages&&pages<REPORT_OUTLOOK_LIMITS.metadataPages-REPORT_OUTLOOK_LIMITS.periodPages){
    const result=await get<{value:Message[];'@odata.nextLink'?:string}>(path);if(!Array.isArray(result.value)||result.value.length>25)throw new Error('Résultats Outlook invalides.');for(const message of result.value)collect(message);pages++;folderPages++;progress('search',candidates.size);path=result['@odata.nextLink']?nextPage(result['@odata.nextLink'],endpoint,undefined,dateFilter):'';
   }
   if(folderPages>=REPORT_OUTLOOK_LIMITS.folderMessagePages){warn('La recherche dans les dossiers du projet a atteint sa limite.');break;}
  }
 });
 await optional('Le complément Outlook est partiel ; les échanges déjà identifiés restent disponibles.',async()=>{
  const endpoint='/me/messages';let path=endpoint+'?'+new URLSearchParams({'$filter':dateFilter,'$select':select,'$top':'25'});
  for(let page=0;path&&page<REPORT_OUTLOOK_LIMITS.periodPages&&pages<REPORT_OUTLOOK_LIMITS.metadataPages;page++){
   const result=await get<{value:Message[];'@odata.nextLink'?:string}>(path);if(!Array.isArray(result.value)||result.value.length>25)throw new Error('Résultats Outlook invalides.');for(const message of result.value)collect(message);pages++;progress('search',candidates.size);path=result['@odata.nextLink']?nextPage(result['@odata.nextLink'],endpoint,undefined,dateFilter):'';
  }
  if(path)warn('Le complément Outlook a atteint sa limite ; certains échanges de la période n’ont pas été lus.');
 });
 const remaining=[...candidates.values()].filter(message=>!readIds.has(message.id)).sort((a,b)=>Number(!!folderReferences.get(b.parentFolderId||''))-Number(!!folderReferences.get(a.parentFolderId||''))||byDate(a,b));
 const qualified=(message:Message)=>folderReferences.has(message.parentFolderId||'')||original.has(message.id)||!!projectReference(scope,message.subject||'');
 const strong=remaining.filter(qualified),broad=remaining.filter(message=>!qualified(message)).sort((a,b)=>Number(b.hasAttachments===true)-Number(a.hasAttachments===true)||byDate(a,b)),slots=REPORT_OUTLOOK_LIMITS.bodies-readCount;
 const reserved=Math.min(16,broad.length,strong.length?Math.ceil(slots/2):slots),head=strong.slice(0,slots-reserved),selected=[...head,...broad.slice(0,slots-head.length)];
 if(selected.length<slots)selected.push(...strong.slice(head.length,head.length+slots-selected.length));
 await readBatch(selected.slice(0,slots));
 }catch(error){
  if(callerSignal?.aborted||fatal(error)||!deadline.aborted||!records.some(record=>record.reference))throw error;
  warn('La durée maximale de recherche Outlook est atteinte ; seuls les éléments déjà lus sont proposés.');
 }
 const finalSignal=deadline.aborted?(callerSignal?AbortSignal.any([callerSignal,AbortSignal.timeout(5000)]):AbortSignal.timeout(5000)):signal;
 await guard(transport,state,revision,finalSignal);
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
  if(source.text&&sourceInReportScope(scope,source))sources.push(source);
  for(const document of record.attachments){
   const evidence=document.reference?{kind:'attachment' as const,reference:document.reference}:!record.ambiguous&&record.source.projectEvidence?.kind==='folder'?record.source.projectEvidence:conversation?{kind:'conversation' as const,reference:conversation}:!record.ambiguous&&correspondentReference([documentAddresses(document.addresses)])?{kind:'correspondents' as const,reference:correspondentReference([documentAddresses(document.addresses)])!}:undefined;
   if(!evidence)continue;
   const attachment={...record.source,kind:'file' as const,id:await sourceId(owner.profileId,record.message.id+'\n'+document.id),title:plain(document.name).slice(0,300),text:plain(document.text).slice(0,4000),projectEvidence:evidence};
   if(attachment.text&&sourceInReportScope(scope,attachment))sources.push(attachment);
  }
 }
 sourceCount=sources.length;total=readCount;
 // Deadline expiry may return verified partial results, never a caller/session cancellation.
 await guard(transport,state,revision,finalSignal);finalSignal.throwIfAborted();try{onProgress?.({phase:'complete',pages,candidates:candidates.size,read:readCount,sources:sourceCount,total});}catch{}finalSignal.throwIfAborted();return sources;
}
