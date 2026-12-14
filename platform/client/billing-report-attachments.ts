import type {ReportSearchScope} from '../billing-report-assist';
import {maskReportText} from '../billing-report-privacy';
import {hasConflictingReportProject,projectReference,reportActivityScore,reportProjectPassages,validateReportSearchScope} from '../billing-report-scope';

export const REPORT_ATTACHMENT_LIMITS={listings:10,metadata:30,perMessage:3,files:8,fileBytes:5*1024*1024,bytes:20*1024*1024,text:40000,documentText:500000,excerpt:4000,addresses:20} as const;
export const REPORT_ATTACHMENT_LIMIT_WARNING='La lecture des pièces jointes est partielle : limite de cette recherche atteinte.';
export interface ReportAttachmentMetadata {
 id:string;name:string;contentType?:string;size:number;isInline?:boolean;'@odata.type'?:string;
}
/** Includes actual downloaded bytes and worst-case reservations in flight. */
export interface ReportAttachmentBudget {listed:number;downloaded:number;bytes:number;text:number;}
export const createReportAttachmentBudget=():ReportAttachmentBudget=>({listed:0,downloaded:0,bytes:0,text:0});
export interface ReportReadAttachment {id:string;name:string;text:string;reference?:string;addresses:string[];}
export interface ReportAttachmentOptions {
 list:()=>Promise<ReportAttachmentMetadata[]>;
 /** The connector must enforce maximumBytes while streaming, before buffering. */
 download:(id:string,signal:AbortSignal,maximumBytes:number)=>Promise<Uint8Array>;
 signal:AbortSignal;
 budget:ReportAttachmentBudget;
}
type LocalReader={readDocument:(file:File,progress:()=>void,cancelled:()=>boolean,options:{reportText:boolean})=>Promise<{text:string;complete:boolean;warnings:string[]}>};
const externalLinks=/\b(?:https?:\/\/|ftp:\/\/|file:\/\/|www\.)[^\s<>"']+/gi;
const emails=/[\p{L}\p{M}\p{N}_.+%-]+@[\p{L}\p{M}\p{N}.-]+\.[\p{L}\p{N}-]{2,}/gu;
const masked=(value:string)=>maskReportText(value.replace(externalLinks,'[lien masqué]').replace(emails,'[adresse masquée]'));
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
const mimes:Record<string,string[]>={pdf:['application/pdf'],docx:['application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/zip','application/x-zip-compressed'],xlsx:['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/zip','application/x-zip-compressed'],txt:['text/plain'],csv:['text/csv','text/plain','application/csv','application/vnd.ms-excel']};
function eligible(value:unknown):value is ReportAttachmentMetadata{
 if(!value||typeof value!=='object')return false;
 const a=value as ReportAttachmentMetadata;
 if(typeof a.id!=='string'||!a.id||a.id.length>2048||/[\x00-\x1f\x7f]/.test(a.id)||typeof a.name!=='string'||!a.name||a.name.length>300||/[\\/\x00-\x1f\x7f]/.test(a.name)||typeof a['@odata.type']!=='string'||a['@odata.type'].replace(/^#/,'').toLowerCase()!=='microsoft.graph.fileattachment'||a.isInline!==false||!Number.isSafeInteger(a.size)||a.size<1)return false;
 const extension=a.name.split('.').at(-1)!.toLowerCase(),mime=typeof a.contentType==='string'?a.contentType.split(';')[0].trim().toLowerCase():'';
 return !!mimes[extension]&&(!mime||mime==='application/octet-stream'||mimes[extension].includes(mime));
}
function readerContent(name:string,bytes:Uint8Array):string|Uint8Array|null{
 const extension=name.split('.').at(-1)!.toLowerCase();
 // Match PDF.js's bounded header search; an exporter may prepend a BOM or
 // transport preamble. The PDF parser still validates the entire document.
 if(extension==='pdf')return new TextDecoder('latin1').decode(bytes.subarray(0,1024)).includes('%PDF-')?bytes:null;
 if(extension==='docx'||extension==='xlsx')return bytes[0]===80&&bytes[1]===75&&bytes[2]===3&&bytes[3]===4?bytes:null;
 // Excel and Windows text exports can explicitly declare UTF-16 with a BOM.
 // Decode only those signatures or UTF-8, never guess an unknown encoding;
 // pass decoded text as a UTF-8 File to the existing shared document reader.
 const encoding=bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8';
 let text:string;try{text=new TextDecoder(encoding,{fatal:true}).decode(bytes);}catch{return null;}
 return text.includes('\x00')||/^\s*(?:<!doctype\s+html|<html\b|<svg\b|<script\b)/i.test(text)?null:text;
}
function excerpt(text:string,scope:ReportSearchScope,maximum:number){
 if(text.length<=maximum)return text;
 // Never concatenate distant fragments or cut an activity halfway through a
 // line/sentence. Overlap keeps nearby framing/negation beside its quotation.
 // Boundaries are scanned once, keeping a 500k-character document linear.
 const boundaries=[0];
 for(const match of text.matchAll(/\r?\n+|[.!?](?=\s|$)[ \t]*/g))boundaries.push(match.index+match[0].length);
 if(boundaries.at(-1)!==text.length)boundaries.push(text.length);
 let best='',score=-1,end=0;
 for(let index=0;index<boundaries.length-1;){
  const start=boundaries[index];end=Math.max(end,index);
  while(end+1<boundaries.length&&boundaries[end+1]-start<=maximum)end++;
  if(end===index){index++;continue;}
  const part=text.slice(start,boundaries[end]);
  const relevance=reportActivityScore(part)+(projectReference(scope,part)?4:0);
  if(relevance>score){best=part;score=relevance;}
  const next=boundaries[end]-Math.min(400,Math.floor(maximum/2));
  index++;while(index<end&&boundaries[index]<next)index++;
 }
 return best;
}

/** Local parsing only. OAuth and same-owner /me GET checks belong to the injected
 * connector callbacks. Anonymous documents are returned solely for in-memory
 * corroboration, never promoted to report sources by this helper. */
export async function readReportAttachments(input:ReportSearchScope,{list,download,signal,budget}:ReportAttachmentOptions):Promise<{reference?:string;attachments:ReportReadAttachment[];warnings:string[];conflicting:boolean}>{
 signal.throwIfAborted();const scope=validateReportSearchScope(input),attachments:ReportReadAttachment[]=[],warnings:string[]=[];let conflicting=false;
 for(const key of ['listed','downloaded','bytes','text'] as const)if(!Number.isSafeInteger(budget[key])||budget[key]<0)throw new Error('Limites de lecture des pièces jointes invalides.');
 if(budget.listed>=REPORT_ATTACHMENT_LIMITS.listings||budget.downloaded>=REPORT_ATTACHMENT_LIMITS.files||budget.bytes>=REPORT_ATTACHMENT_LIMITS.bytes||budget.text>=REPORT_ATTACHMENT_LIMITS.text)return {attachments,warnings:[REPORT_ATTACHMENT_LIMIT_WARNING],conflicting};
 budget.listed++;
 let listed:ReportAttachmentMetadata[];
 try{listed=await cancellable(list,signal);}catch(error){fatal(error,signal);return {attachments,warnings:['Les pièces jointes de ce message n’ont pas pu être lues.'],conflicting};}
 if(!Array.isArray(listed))return {attachments,warnings:['La liste des pièces jointes est invalide.'],conflicting};
 if(listed.length>REPORT_ATTACHMENT_LIMITS.metadata)warnings.push(REPORT_ATTACHMENT_LIMIT_WARNING);
 const seen=new Set<string>(),candidates=listed.slice(0,REPORT_ATTACHMENT_LIMITS.metadata).filter(a=>{
  if(!eligible(a)||seen.has(a.id))return false;
  if(hasConflictingReportProject(scope,masked(a.name))){conflicting=true;return false;}
  seen.add(a.id);return true;
 }).sort((a,b)=>Number(!!projectReference(scope,masked(b.name)))-Number(!!projectReference(scope,masked(a.name))));
 let attempts=0,reader:LocalReader|undefined;
 for(const a of candidates){
  signal.throwIfAborted();
  if(attempts===REPORT_ATTACHMENT_LIMITS.perMessage||budget.downloaded>=REPORT_ATTACHMENT_LIMITS.files||budget.bytes>=REPORT_ATTACHMENT_LIMITS.bytes||budget.text>=REPORT_ATTACHMENT_LIMITS.text){warnings.push(REPORT_ATTACHMENT_LIMIT_WARNING);break;}
  // Exchange's metadata size is advisory, not the $value byte length. Reserve
  // an actual streaming allowance before await, even across concurrent mails.
  // A failed stream keeps its reservation because consumed bytes are unknown.
  const maximumBytes=Math.min(REPORT_ATTACHMENT_LIMITS.fileBytes,REPORT_ATTACHMENT_LIMITS.bytes-budget.bytes);
  attempts++;budget.downloaded++;budget.bytes+=maximumBytes;
  const name=masked(a.name);
  let bytes:Uint8Array;
  try{bytes=await cancellable(()=>download(a.id,signal,maximumBytes),signal);}catch(error){fatal(error,signal);warnings.push(error&&typeof error==='object'&&'code' in error&&error.code==='REPORT_ATTACHMENT_LIMIT'?REPORT_ATTACHMENT_LIMIT_WARNING:'Une pièce jointe n’a pas pu être téléchargée.');continue;}
  signal.throwIfAborted();
  if(!(bytes instanceof Uint8Array)){warnings.push('Une pièce jointe invalide a été ignorée.');continue;}
  if(bytes.byteLength>maximumBytes){warnings.push(REPORT_ATTACHMENT_LIMIT_WARNING);continue;}
  budget.bytes-=maximumBytes-bytes.byteLength;
  const content=bytes.byteLength?readerContent(a.name,bytes):null;
  if(content===null){warnings.push('Une pièce jointe au format ou à l’encodage non reconnu a été ignorée.');continue;}
  if(typeof content==='string'&&content.length>REPORT_ATTACHMENT_LIMITS.documentText){warnings.push('Une pièce jointe dépasse la limite de lecture documentaire.');continue;}
  let reading:Awaited<ReturnType<LocalReader['readDocument']>>;
  try{
   if(!reader){const readerURL='/marches/reader.mjs';reader=await cancellable(()=>import(/* @vite-ignore */ readerURL) as Promise<LocalReader>,signal);}
   reading=await localRead(budget,signal,()=>reader!.readDocument(new File([typeof content==='string'?content:new Uint8Array(content)],a.name,{type:a.contentType||''}),()=>signal.throwIfAborted(),()=>signal.aborted,{reportText:true}));
  }catch(error){fatal(error,signal);warnings.push('Une pièce jointe n’a pas pu être lue localement.');continue;}
  signal.throwIfAborted();
  if(reading.complete!==true||typeof reading.text!=='string'){warnings.push('Une pièce jointe n’a pas été entièrement lue ; elle n’est pas utilisée pour les suggestions.');continue;}
  if(reading.text.length>REPORT_ATTACHMENT_LIMITS.documentText){warnings.push('Une pièce jointe dépasse la limite de lecture documentaire.');continue;}
  const text=masked(reading.text),passages=reportProjectPassages(scope,name,text);
  if(hasConflictingReportProject(scope,text)){
   conflicting=true; // Never use a mixed document to infer contacts or the project of its parent mail.
   if(!passages.length)warnings.push('Une pièce jointe d’un autre projet a été exclue.');
  }
  for(const [index,passage] of passages.entries()){
   const scoped=passage!==text,maximum=Math.min(REPORT_ATTACHMENT_LIMITS.excerpt,REPORT_ATTACHMENT_LIMITS.text-budget.text);
   const summary=scoped?(passage.length<=maximum?passage:''):excerpt(passage,scope,maximum);
   if(!summary.trim()){warnings.push('Une pièce jointe ne contient pas de passage complet dans la limite d’extrait.');continue;}
   const reference=projectReference(scope,name+'\n'+passage);
   budget.text+=summary.length;
   attachments.push({id:scoped?a.id+'\nsection '+index:a.id,name,text:summary,...(reference?{reference}:{}),addresses:scoped?[]:contacts(reading.text)});
  }
 }
 signal.throwIfAborted();
 const reference=attachments.find(a=>a.reference)?.reference;
 return {...(reference?{reference}:{}),attachments,warnings:[...new Set(warnings)].slice(0,10),conflicting};
}
