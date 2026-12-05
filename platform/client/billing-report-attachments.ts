import type {ReportSearchScope} from '../billing-report-assist';
import {hasConflictingReportProject,projectReference,validateReportSearchScope} from '../billing-report-scope';

export const REPORT_ATTACHMENT_LIMITS={listings:10,metadata:30,perMessage:3,files:8,fileBytes:5*1024*1024,bytes:20*1024*1024,text:40000,documentText:100000,excerpt:4000,addresses:20} as const;
export interface ReportAttachmentMetadata {
 id:string;name:string;contentType?:string;size:number;isInline?:boolean;'@odata.type'?:string;
}
/** Shared across a single bounded Outlook search; reserve before each await. */
export interface ReportAttachmentBudget {listed:number;downloaded:number;bytes:number;text:number;}
export const createReportAttachmentBudget=():ReportAttachmentBudget=>({listed:0,downloaded:0,bytes:0,text:0});
export interface ReportReadAttachment {id:string;name:string;text:string;reference?:string;addresses:string[];}
export interface ReportAttachmentOptions {
 list:()=>Promise<ReportAttachmentMetadata[]>;
 download:(id:string,signal:AbortSignal)=>Promise<Uint8Array>;
 signal:AbortSignal;
 budget:ReportAttachmentBudget;
}
type LocalReader={readDocument:(file:File,progress:()=>void,cancelled:()=>boolean)=>Promise<{text:string;complete:boolean;warnings:string[]}>};
const externalLinks=/\b(?:https?:\/\/|ftp:\/\/|file:\/\/|www\.)[^\s<>"']+/gi;
const emails=/[\p{L}\p{M}\p{N}_.+%-]+@[\p{L}\p{M}\p{N}.-]+\.[\p{L}\p{N}-]{2,}/gu;
const masked=(value:string)=>value.replace(externalLinks,'[lien masqué]').replace(emails,'[adresse masquée]');
function contacts(value:string){
 const result:string[]=[],seen=new Set<string>();
 for(const match of value.replace(externalLinks,'').matchAll(emails)){
  const address=match[0].normalize('NFC').toLowerCase();
  if(address.length>320||seen.has(address))continue;
  seen.add(address);result.push(address);if(result.length===REPORT_ATTACHMENT_LIMITS.addresses)break;
 }
 return result;
}
function fatal(error:unknown,signal:AbortSignal){
 signal.throwIfAborted();
 if(error&&typeof error==='object'&&('name' in error&&error.name==='AbortError'||'code' in error&&error.code==='REPORT_SESSION_CHANGED'||'status' in error&&[401,403,429].includes(error.status as number)))throw error;
}
function cancellable<T>(work:()=>Promise<T>,signal:AbortSignal):Promise<T>{
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const abort=()=>{signal.removeEventListener('abort',abort);reject(signal.reason);};
  signal.addEventListener('abort',abort,{once:true});
  Promise.resolve().then(()=>{signal.throwIfAborted();return work();}).then(value=>{signal.removeEventListener('abort',abort);if(signal.aborted)reject(signal.reason);else resolve(value);},error=>{signal.removeEventListener('abort',abort);reject(signal.aborted?signal.reason:error);});
 });
}
const readingTails=new WeakMap<ReportAttachmentBudget,Promise<void>>();
function localRead<T>(budget:ReportAttachmentBudget,signal:AbortSignal,work:()=>Promise<T>){
 const job=(readingTails.get(budget)||Promise.resolve()).then(()=>{signal.throwIfAborted();return work();});
 const tail=job.then(()=>{},()=>{});readingTails.set(budget,tail);
 void tail.then(()=>{if(readingTails.get(budget)===tail)readingTails.delete(budget);});
 return cancellable(()=>job,signal);
}
const mimes:Record<string,string[]>={pdf:['application/pdf'],docx:['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],xlsx:['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],txt:['text/plain'],csv:['text/csv','text/plain','application/csv','application/vnd.ms-excel']};
function eligible(value:unknown):value is ReportAttachmentMetadata{
 if(!value||typeof value!=='object')return false;
 const a=value as ReportAttachmentMetadata;
 if(typeof a.id!=='string'||!a.id||a.id.length>2048||/[\x00-\x1f\x7f]/.test(a.id)||typeof a.name!=='string'||!a.name||a.name.length>300||/[\\/\x00-\x1f\x7f]/.test(a.name)||typeof a['@odata.type']!=='string'||a['@odata.type'].replace(/^#/,'').toLowerCase()!=='microsoft.graph.fileattachment'||a.isInline!==false||!Number.isSafeInteger(a.size)||a.size<1||a.size>REPORT_ATTACHMENT_LIMITS.fileBytes)return false;
 const extension=a.name.split('.').at(-1)!.toLowerCase(),mime=typeof a.contentType==='string'?a.contentType.split(';')[0].trim().toLowerCase():'';
 return !!mimes[extension]&&(!mime||mime==='application/octet-stream'||mimes[extension].includes(mime));
}
function validBytes(name:string,bytes:Uint8Array){
 const extension=name.split('.').at(-1)!.toLowerCase();
 if(extension==='pdf')return new TextDecoder('latin1').decode(bytes.subarray(0,5))==='%PDF-';
 if(extension==='docx'||extension==='xlsx')return bytes[0]===80&&bytes[1]===75&&bytes[2]===3&&bytes[3]===4;
 return !bytes.includes(0)&&!/^\s*(?:<!doctype\s+html|<html\b|<svg\b|<script\b)/i.test(new TextDecoder().decode(bytes.subarray(0,256)));
}
function excerpt(text:string,scope:ReportSearchScope,maximum:number){
 if(maximum<400)return text.slice(0,maximum);
 if(text.length<=maximum)return text;
 let best=text.slice(0,maximum),score=-1;
 for(let offset=0;offset<text.length;offset+=Math.max(1,maximum-400)){
  const start=Math.min(offset,text.length-maximum),part=text.slice(start,start+maximum);
  const relevance=(projectReference(scope,part)?4:0)+(/\b(?:crf|c1n|dossier|transmis|prépar|réalis|effectu|finalis|reunion|réunion)\b/i.test(part)?1:0);
  if(relevance>score){best=part;score=relevance;}
  if(start===text.length-maximum)break;
 }
 return best;
}

/** Local parsing only. OAuth and same-owner /me GET checks belong to the injected
 * connector callbacks. Anonymous documents are returned solely for in-memory
 * corroboration, never promoted to report sources by this helper. */
export async function readReportAttachments(input:ReportSearchScope,{list,download,signal,budget}:ReportAttachmentOptions):Promise<{reference?:string;attachments:ReportReadAttachment[];warnings:string[];conflicting:boolean}>{
 signal.throwIfAborted();const scope=validateReportSearchScope(input),attachments:ReportReadAttachment[]=[],warnings:string[]=[];let conflicting=false;
 for(const key of ['listed','downloaded','bytes','text'] as const)if(!Number.isSafeInteger(budget[key])||budget[key]<0)throw new Error('Limites de lecture des pièces jointes invalides.');
 if(budget.listed>=REPORT_ATTACHMENT_LIMITS.listings||budget.downloaded>=REPORT_ATTACHMENT_LIMITS.files||budget.bytes>=REPORT_ATTACHMENT_LIMITS.bytes||budget.text>=REPORT_ATTACHMENT_LIMITS.text)return {attachments,warnings:['Limite de lecture des pièces jointes atteinte pour cette recherche.'],conflicting};
 budget.listed++;
 let listed:ReportAttachmentMetadata[];
 try{listed=await cancellable(list,signal);}catch(error){fatal(error,signal);return {attachments,warnings:['Les pièces jointes de ce message n’ont pas pu être lues.'],conflicting};}
 if(!Array.isArray(listed))return {attachments,warnings:['La liste des pièces jointes est invalide.'],conflicting};
 if(listed.length>REPORT_ATTACHMENT_LIMITS.metadata)warnings.push('Seules les 30 premières pièces jointes du message ont été examinées.');
 const seen=new Set<string>(),candidates=listed.slice(0,REPORT_ATTACHMENT_LIMITS.metadata).filter(a=>{
  if(!eligible(a)||seen.has(a.id))return false;
  if(hasConflictingReportProject(scope,masked(a.name))){conflicting=true;return false;}
  seen.add(a.id);return true;
 }).sort((a,b)=>Number(!!projectReference(scope,masked(b.name)))-Number(!!projectReference(scope,masked(a.name))));
 let attempts=0,reader:LocalReader|undefined;
 for(const a of candidates){
  signal.throwIfAborted();
  if(attempts===REPORT_ATTACHMENT_LIMITS.perMessage||budget.downloaded>=REPORT_ATTACHMENT_LIMITS.files||budget.bytes+a.size>REPORT_ATTACHMENT_LIMITS.bytes||budget.text>=REPORT_ATTACHMENT_LIMITS.text){warnings.push('Certaines pièces jointes n’ont pas été lues : limite de cette recherche atteinte.');break;}
  attempts++;budget.downloaded++;budget.bytes+=a.size;
  const name=masked(a.name);
  let bytes:Uint8Array;
  try{bytes=await cancellable(()=>download(a.id,signal),signal);}catch(error){fatal(error,signal);warnings.push('Une pièce jointe n’a pas pu être téléchargée.');continue;}
  signal.throwIfAborted();
  if(bytes instanceof Uint8Array&&bytes.byteLength>a.size)budget.bytes+=bytes.byteLength-a.size;
  if(!(bytes instanceof Uint8Array)||bytes.byteLength!==a.size||bytes.byteLength>REPORT_ATTACHMENT_LIMITS.fileBytes||!validBytes(a.name,bytes)){warnings.push('Une pièce jointe invalide a été ignorée.');continue;}
  let reading:Awaited<ReturnType<LocalReader['readDocument']>>;
  try{
   if(!reader){const readerURL='/marches/reader.mjs';reader=await cancellable(()=>import(/* @vite-ignore */ readerURL) as Promise<LocalReader>,signal);}
   reading=await localRead(budget,signal,()=>reader!.readDocument(new File([new Uint8Array(bytes)],a.name,{type:a.contentType||''}),()=>signal.throwIfAborted(),()=>signal.aborted));
  }catch(error){fatal(error,signal);warnings.push('Une pièce jointe n’a pas pu être lue localement.');continue;}
  signal.throwIfAborted();
  if(reading.complete!==true||typeof reading.text!=='string'||reading.text.length>REPORT_ATTACHMENT_LIMITS.documentText){warnings.push('Une pièce jointe incomplète ou trop longue a été ignorée.');continue;}
  const text=masked(reading.text),reference=projectReference(scope,name+'\n'+text);
  if(hasConflictingReportProject(scope,name+'\n'+text)){conflicting=true;warnings.push('Une pièce jointe d’un autre projet a été exclue.');continue;}
  const maximum=Math.min(REPORT_ATTACHMENT_LIMITS.excerpt,REPORT_ATTACHMENT_LIMITS.text-budget.text),content=excerpt(text,scope,maximum);
  budget.text+=content.length;
  attachments.push({id:a.id,name,text:content,...(reference?{reference}:{}),addresses:contacts(reading.text)});
 }
 signal.throwIfAborted();
 const reference=attachments.find(a=>a.reference)?.reference;
 return {...(reference?{reference}:{}),attachments,warnings:[...new Set(warnings)].slice(0,10),conflicting};
}
