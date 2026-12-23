import type {BillingTransport} from '../billing-contracts';
import {parisDay} from '../certifications-domain';
import {fromPole,poleDomain,type PoleMail,type PoleReply} from '../certifications-mails';
import {connectReportOutlook,readOutlook,reportOutlookConnection} from './billing-report-outlook';

/** Lecture seule de la boîte de la personne connectée. Chargé à l'ouverture de la fenêtre seulement, car la connexion
 * Microsoft est volumineuse. Aucun contenu de mail n'est journalisé, conservé ni placé dans une adresse. */
type Transport=Pick<BillingTransport,'session'>;
export const connection=reportOutlookConnection,connect=connectReportOutlook;
export const limits={pages:12,size:50,bodies:300,minutes:5};
export interface Progress {phase:'search'|'reading';done:number;total:number}
export interface MailReading {mails:PoleMail[];replies:PoleReply[];/** Des mails plus anciens n'ont pas été lus. */limited:boolean;/** Mails trouvés mais illisibles. */unread:number;/** Les réponses envoyées n'ont pas pu être vérifiées. */repliesUnknown:boolean}
interface Address {emailAddress?:{address?:string;name?:string}}
interface Message {'@odata.type'?:string;id:string;subject?:string;parentFolderId?:string;isDraft?:boolean;receivedDateTime?:string;sentDateTime?:string;conversationId?:string;from?:Address;sender?:Address;toRecipients?:Address[];ccRecipients?:Address[];body?:{contentType?:string;content?:string};uniqueBody?:{contentType?:string;content?:string};webLink?:string}
const address=(a?:Address)=>typeof a?.emailAddress?.address==='string'?a.emailAddress.address.trim().toLowerCase():'';
const recipients=(m:Message)=>[...Array.isArray(m.toRecipients)?m.toRecipients:[],...Array.isArray(m.ccRecipients)?m.ccRecipients:[]].map(address).filter(Boolean);
const status=(error:unknown)=>(error as {status?:number}|null)?.status;
/** Session ou autorisation perdue : la lecture entière s'arrête. */
const fatal=(error:unknown)=>(error as {code?:string}|null)?.code==='REPORT_SESSION_CHANGED'||[401,403].includes(status(error)||0);

export function readPoleMails(transport:Transport,days:number,signal:AbortSignal,onProgress:(p:Progress)=>void):Promise<MailReading>{
 const since=parisDay(new Date(Date.now()-days*864e5)),from=parisDay(new Date(Date.parse(since)-864e5));
 return readOutlook(transport,async outlook=>{
  const found=new Map<string,Message>(),usable=(m:Message)=>typeof m?.id==='string'&&!!m.id&&m.id.length<=2048&&m.isDraft===false&&!!m.parentFolderId&&!outlook.excluded.has(m.parentFolderId);
  onProgress({phase:'search',done:0,total:0});
  let limited=await outlook.search<Message>(`from:${poleDomain} AND received>=${from}`,'id,subject,parentFolderId,isDraft,receivedDateTime,from',limits,items=>{
   for(const m of items)if(usable(m)&&fromPole(address(m.from))&&Number.isFinite(Date.parse(m.receivedDateTime||''))&&parisDay(new Date(m.receivedDateTime!))>=since)found.set(m.id,m);
   onProgress({phase:'search',done:found.size,total:0});
  });
  const queue=[...found.values()].sort((a,b)=>b.receivedDateTime!.localeCompare(a.receivedDateTime!));if(queue.length>limits.bodies){limited=true;queue.length=limits.bodies;}
  const mails:PoleMail[]=[],total=queue.length;let unread=0,done=0,busy:unknown,first:unknown;
  onProgress({phase:'reading',done,total});
  const read=async()=>{for(let next=queue.shift();next;next=queue.shift()){
   outlook.signal.throwIfAborted();
   if(busy){unread++;continue;}
   try{
    const m=await outlook.get<Message>('/me/messages/'+encodeURIComponent(next.id)+'?'+new URLSearchParams({'$select':'id,subject,parentFolderId,isDraft,receivedDateTime,from,toRecipients,ccRecipients,conversationId,body,uniqueBody,webLink'}));
    if(m.id===next.id&&usable(m)&&fromPole(address(m.from)))mails.push({id:m.id,conversation:m.conversationId||'',subject:m.subject||'',name:m.from?.emailAddress?.name||'',address:address(m.from),others:[address(m.sender),...recipients(m)].filter(Boolean),receivedAt:new Date(m.receivedDateTime!).toISOString(),body:m.body?.content||'',unique:m.uniqueBody?.content||'',html:m.body?.contentType?.toLowerCase()==='html',link:m.webLink||'',event:/eventMessage/i.test(m['@odata.type']||'')});
   }catch(error){
    if(outlook.signal.aborted||fatal(error))throw error;
    // Message supprimé entre-temps : rien à signaler. Outlook occupé : inutile d'insister.
    if(![404,410].includes(status(error)||0)){unread++;first??=error;if(status(error)===429)busy=error;}
   }
   onProgress({phase:'reading',done:++done,total});
  }};
  await Promise.all([1,2,3,4].map(read));
  if(total&&unread===total)throw first;
  const replies:PoleReply[]=[],conversations=new Set(mails.map(m=>m.conversation).filter(Boolean));let repliesUnknown=false;
  if(conversations.size)try{
   repliesUnknown=await outlook.search<Message>(`recipients:${poleDomain} AND sent>=${from}`,'id,parentFolderId,isDraft,sentDateTime,conversationId,from,toRecipients,ccRecipients',limits,items=>{
    for(const m of items)if(usable(m)&&(m.parentFolderId===outlook.sent||outlook.aliases.has(address(m.from)))&&conversations.has(m.conversationId||'')&&recipients(m).some(fromPole)&&Number.isFinite(Date.parse(m.sentDateTime||'')))replies.push({conversation:m.conversationId!,at:new Date(m.sentDateTime!).toISOString()});
   });
  }catch(error){if(outlook.signal.aborted||fatal(error))throw error;repliesUnknown=true;}
  return {mails,replies,limited,unread,repliesUnknown};
 },signal,limits.minutes*60000);
}

/** Message affiché quand la connexion ou la lecture n'aboutit pas. */
export function explain(error:unknown):string{
 const {errorCode='',message='',name='',status:http}=(error||{}) as {errorCode?:string;message?:string;name?:string;status?:number};
 if(errorCode==='user_cancelled')return 'Connexion annulée, aucun mail n’a été lu. Si Microsoft demandait l’accord d’un administrateur, il doit d’abord le donner.';
 if(['popup_window_error','empty_window_error'].includes(errorCode))return 'Votre navigateur a bloqué la fenêtre de connexion Microsoft. Autorisez les fenêtres pour ce site, puis réessayez.';
 if(['interaction_in_progress','interaction_in_progress_cancelled'].includes(errorCode))return 'Une fenêtre de connexion Microsoft est déjà ouverte. Terminez ou fermez cette connexion, puis réessayez.';
 if(errorCode==='timed_out')return 'La fenêtre Microsoft n’a pas répondu. Réessayez.';
 if(['access_denied','consent_required','consent_declined'].includes(errorCode)||/AADSTS(?:65001|65004|90094|90095|900941)\b/.test(message)||http===403)return 'Microsoft n’a pas autorisé la lecture de vos mails. L’administrateur Microsoft de votre organisation doit l’accepter.';
 if(name==='TimeoutError')return 'La lecture a pris trop de temps. Choisissez une période plus courte, puis réessayez.';
 // Les autres messages de l'application sont déjà rédigés ; ceux de Microsoft ou du navigateur ne sont pas recopiés.
 if(!errorCode&&name==='Error'&&message&&/^(?:Ce compte|Votre|La |Connectez|Reconnectez|Outlook|Trop|Les |Un message)/.test(message))return message;
 return 'La lecture d’Outlook n’a pas abouti. Vérifiez votre réseau, puis réessayez.';
}
