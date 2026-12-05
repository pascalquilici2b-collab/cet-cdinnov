import type {ReportSearchScope,ReportSource} from '../billing-report-assist';
import {reportDatesInText,scoreReportSource,validateReportSearchScope} from '../billing-report-scope';

type LocalReader={readDocument:(file:File,progress:()=>void,cancelled:()=>boolean)=>Promise<{text:string;complete:boolean;warnings:string[]}>};
/** Local session memory only: no persistent handle, upload, filesystem path or timestamp. */
export interface ReportLocalDocument {name:string;text:string;}
export interface ReportFolderOptions {
 signal?:AbortSignal;
 onProgress?:(completed:number,total:number)=>void;
 onWarning?:(message:string)=>void;
}
const MAX_FILES=15,MAX_BYTES=5*1024*1024,MAX_SOURCES=30,MAX_EXCERPT=2000;
const supported=/\.(pdf|docx|xlsx|txt|csv)$/i;

function abort(signal?:AbortSignal){signal?.throwIfAborted();}

/** A dated heading governs its following paragraph, not other dated sections of the file. */
function datedBlocks(text:string,fallbackDate:string){
 const blocks:{date:string;text:string}[]=[];
 let date='',lines:string[]=[];
 const flush=()=>{if(date&&lines.length)blocks.push({date,text:lines.join('\n').trim()});lines=[];};
 for(const line of text.replace(/\r\n?/g,'\n').split('\n')){
  const dates=reportDatesInText(line);
  if(dates.length){flush();date=dates.length===1?dates[0]:'';}
  if(date)lines.push(line);
 }
 flush();
 if(!blocks.length&&fallbackDate&&!reportDatesInText(text).length)blocks.push({date:fallbackDate,text:text.trim()});
 return blocks;
}

function excerpts(text:string){
 const result:string[]=[];
 for(let offset=0;offset<text.length;offset+=MAX_EXCERPT-200){
  const value=text.slice(offset,offset+MAX_EXCERPT).trim();
  if(value)result.push(value);
 }
 return result;
}
async function sourceId(date:string,text:string){
 const bytes=new TextEncoder().encode(date+'\n'+text);
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return 'file:'+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

/** Parse a selected folder once, independently of any project or date search. */
export async function loadReportFolder(files:File[],options:ReportFolderOptions={}):Promise<ReportLocalDocument[]> {
 const {signal,onProgress,onWarning}=options;
 abort(signal);
 const selected=files.filter(file=>supported.test(file.name));
 if(selected.length>MAX_FILES)throw new Error('Choisissez au maximum 15 fichiers PDF, DOCX, XLSX, TXT ou CSV par recherche locale.');
 if(selected.some(file=>file.size>MAX_BYTES))throw new Error('Chaque fichier local doit faire 5 Mo maximum. Réduisez la sélection puis réessayez.');
 onProgress?.(0,selected.length);abort(signal);
 if(!selected.length)return [];
 const readerURL='/marches/reader.mjs',reader=await import(/* @vite-ignore */ readerURL) as LocalReader;
 abort(signal);
 const documents:ReportLocalDocument[]=[];
 let completed=0;
 const processed=()=>{onProgress?.(++completed,selected.length);abort(signal);};
 for(const file of selected){
  abort(signal);
  let reading:Awaited<ReturnType<LocalReader['readDocument']>>;
  try{reading=await reader.readDocument(file,()=>abort(signal),()=>signal?.aborted===true);}
  catch(error){abort(signal);onWarning?.('Lecture locale impossible pour « '+file.name.slice(0,200)+' ». '+(error instanceof Error?error.message.slice(0,500):'Choisissez un autre fichier.'));processed();continue;}
  abort(signal);
  if(reading.complete!==true||typeof reading.text!=='string'||reading.text.length>500000){onWarning?.('Lecture locale incomplète pour « '+file.name.slice(0,200)+' ». Vérifiez le fichier avant de l’utiliser comme source.');processed();continue;}
  documents.push({name:file.name.slice(0,300),text:reading.text});processed();
 }
 abort(signal);return documents;
}

/** Search already-read local text. Changing project/dates never rereads a File or invokes the reader. */
export async function reportFolderSources(documents:ReportLocalDocument[],input:ReportSearchScope,signal?:AbortSignal):Promise<ReportSource[]> {
 abort(signal);
 const scope=validateReportSearchScope(input);
 if(documents.length>MAX_FILES||documents.some(document=>typeof document.name!=='string'||document.name.length>300||typeof document.text!=='string'||document.text.length>500000))throw new Error('Le dossier local dépasse les limites de lecture. Choisissez à nouveau les fichiers.');
 const candidates:{source:ReportSource;score:number}[]=[],seen=new Set<string>();
 for(const document of documents){
  abort(signal);
  const filenameDates=reportDatesInText(document.name),fallbackDate=filenameDates.length===1?filenameDates[0]:'';
  for(const block of datedBlocks(document.text,fallbackDate)){
   abort(signal);
   for(const text of excerpts(block.text)){
    const source={id:'',kind:'file' as const,title:document.name,text,date:block.date};
    const match=scoreReportSource(scope,source);
    if(!match.matched)continue;
    source.id=await sourceId(source.date,source.text);abort(signal);
    if(!seen.has(source.id)){
     seen.add(source.id);candidates.push({source,score:match.score});
     if(candidates.length>MAX_SOURCES)candidates.sort((a,b)=>b.score-a.score||a.source.date.localeCompare(b.source.date)||a.source.id.localeCompare(b.source.id)).pop();
    }
   }
  }
 }
 abort(signal);
 return candidates.sort((a,b)=>b.score-a.score||a.source.date.localeCompare(b.source.date)||a.source.id.localeCompare(b.source.id)).slice(0,MAX_SOURCES).map(item=>item.source);
}

/** Compatibility entry point: validate before reading, then use the same local-only two-step flow. */
export async function searchReportFiles(files:File[],input:ReportSearchScope,signal?:AbortSignal,onWarning?:(message:string)=>void):Promise<ReportSource[]> {
 abort(signal);
 const scope=validateReportSearchScope(input);
 const documents=await loadReportFolder(files,{signal,onWarning});
 return reportFolderSources(documents,scope,signal);
}
