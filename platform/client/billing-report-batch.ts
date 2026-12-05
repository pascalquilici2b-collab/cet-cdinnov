import type {BillingTransport} from '../billing-contracts';
import type {ReportSearchScope,ReportSource,ReportSuggestion,ReportSuggestionInput} from '../billing-report-assist';
import {scoreReportSource,validateReportSearchScope} from '../billing-report-scope';

export interface AnalyzeReportRowsOptions {
 rows:{id:string;label:string}[];
 scope:ReportSearchScope;
 sources:ReportSource[];
 transport:Pick<BillingTransport,'suggestReportWork'>;
 signal:AbortSignal;
 onProgress:(completed:number,total:number)=>void;
 onResult:(rowId:string,suggestions:ReportSuggestion[])=>void;
 onError:(rowId:string,message:string)=>void;
}

/** The current transport does not expose a caller signal. Stop waiting at once
 * on cancellation and consume any later rejection, without publishing results
 * or starting another request. A request already sent may finish server-side. */
function cancellable<T>(work:()=>Promise<T>,signal:AbortSignal):Promise<T>{
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const abort=()=>{signal.removeEventListener('abort',abort);reject(signal.reason);};
  signal.addEventListener('abort',abort,{once:true});
  Promise.resolve().then(()=>{signal.throwIfAborted();return work();}).then(value=>{
   signal.removeEventListener('abort',abort);
   if(signal.aborted)reject(signal.reason);else resolve(value);
  },error=>{signal.removeEventListener('abort',abort);reject(signal.aborted?signal.reason:error);});
 });
}

/** Preserve an existing matching prefix. Otherwise retain a real overlapping
 * window containing the project identity; never invent or prepend an alias. */
function scopedExcerpt(source:ReportSuggestionInput['sources'][number],scope:ReportSearchScope){
 const original=scoreReportSource(scope,source);
 if(!original.matched)return null;
 if(source.text.length<=1950)return {source:{...source},match:original,shifted:false};
 const first={...source,text:source.text.slice(0,1950)},match=scoreReportSource(scope,first);
 if(match.matched)return {source:first,match,shifted:false};
 let best:{source:typeof first;match:typeof match;shifted:boolean}|null=null;
 const last=Math.max(0,source.text.length-1950);
 for(let start=1550;start<source.text.length;start+=1550){
  const offset=Math.min(start,last),window={...source,text:source.text.slice(offset,offset+1950)},relevance=scoreReportSource(scope,window);
  if(relevance.matched&&(!best||relevance.score>best.match.score))best={source:window,match:relevance,shifted:true};
  if(offset===last)break;
 }
 return best;
}

/** Analyze each labelled intervention independently from the same loaded pool.
 * Successful rows remain published when a later row fails; authentication and
 * quota failures stop the batch after reporting the associated row error. */
export async function analyzeReportRows({rows,scope,sources,transport,signal,onProgress,onResult,onError}:AnalyzeReportRowsOptions):Promise<void>{
 signal.throwIfAborted();
 const base=validateReportSearchScope(scope);
 const targets=rows.map(({id,label})=>({id,label:label.trim()})).filter(row=>row.label);
 // Snapshot and project once. Private UI-only sender/timestamp data never enters
 // an API request, and edits during the run cannot change later row evidence.
 const pool:ReportSuggestionInput['sources']=[...new Map(sources.map(({id,kind,title,text,date,direction,projectEvidence})=>[
  id,{id,kind,title,text,date,...(direction?{direction}:{}),...(projectEvidence?{projectEvidence:{kind:projectEvidence.kind,reference:projectEvidence.reference}}:{})}
 ])).values()];
 let completed=0;
 const advance=()=>{signal.throwIfAborted();completed++;onProgress(completed,targets.length);signal.throwIfAborted();};
 onProgress(0,targets.length);
 for(const row of targets){
  signal.throwIfAborted();
  let suggestions:ReportSuggestion[];
  try{
   const target=validateReportSearchScope({...base,intervention:row.label});
   const selected=pool.flatMap((source,index)=>{const excerpt=scopedExcerpt(source,target);return excerpt?[{...excerpt,index}]:[];})
    .sort((a,b)=>b.match.score-a.match.score||a.index-b.index)
    .slice(0,30);
   if(selected.length){
    const response=await cancellable(()=>transport.suggestReportWork({scope:{...target,terms:[...target.terms]},sources:selected.map(({source})=>source)}),signal);
    signal.throwIfAborted();
    if(!Array.isArray(response?.suggestions))throw new Error('La réponse des suggestions est illisible. Vous pouvez réessayer cette intervention.');
    // A shifted excerpt leaves out the beginning of the source. Keep its
    // suggestions available for review without selecting them automatically.
    const manual=new Set(selected.filter(item=>item.shifted||item.source.projectEvidence).map(({source})=>source.id));
    suggestions=response.suggestions.map(item=>item.confirmed&&item.sourceIds.some(id=>manual.has(id))?{...item,confirmed:false}:item);
   }else suggestions=[];
  }catch(error){
   signal.throwIfAborted();
   onError(row.id,error instanceof Error?error.message:'L’analyse de cette intervention n’a pas abouti. Vous pouvez la reprendre.');
   advance();
   if(error&&typeof error==='object'&&'status' in error&&[401,403,429].includes(error.status as number))throw error;
   continue;
  }
  signal.throwIfAborted();onResult(row.id,suggestions);advance();
 }
 signal.throwIfAborted();
}
