import type {BillingTransport} from '../billing-contracts';
import type {ReportDraftLead,ReportSearchScope,ReportSource,ReportSuggestion,ReportSuggestionDiagnostics,ReportSuggestionInput,ReportSuggestionResult} from '../billing-report-assist';
import {normalizeReportIdentity,reportActivityScore,reportSubjectHasWorkTopic,scoreReportSource,validateReportSearchScope} from '../billing-report-scope';
import {reportDraftLeads} from '../billing-report-leads';

export interface AnalyzeReportRowsOptions {
 rows:{id:string;label:string}[];
 scope:ReportSearchScope;
 sources:ReportSource[];
 transport:Pick<BillingTransport,'suggestReportWork'>;
 signal:AbortSignal;
 onProgress:(completed:number,total:number)=>void;
 onResult:(rowId:string,suggestions:ReportSuggestion[])=>void;
 onError:(rowId:string,message:string)=>void;
 onAnalysis?:(analysis:{sourceIds:string[];localSourceIds?:string[];diagnostics?:ReportSuggestionDiagnostics;leads?:ReportDraftLead[]})=>void;
}

export function reportRequestTimedOut(error:unknown):boolean{
 if(!error||typeof error!=='object')return false;
 if('status' in error)return error.status===408||error.status===504;
 return ('name' in error&&error.name==='TimeoutError')||('message' in error&&error.message==='signal timed out');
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

/** Use a contiguous scoped window, favoring passages that discuss an action. */
function scopedExcerpt(source:ReportSuggestionInput['sources'][number],scope:ReportSearchScope){
 const original=scoreReportSource(scope,source);
 const subjectTopic=reportSubjectHasWorkTopic(source.title);
 if(!original.matched||source.text.trim().length<10&&!subjectTopic)return null;
 const subjectBonus=subjectTopic?8:0;
 const size=1950;
 if(source.text.length<=size)return {source:{...source},score:original.score+subjectBonus+reportActivityScore(source.text),shifted:false};
 let best:{source:typeof source;score:number;shifted:boolean}|null=null;
 const last=source.text.length-size;
 for(let offset=0;;offset=Math.min(last,offset+size-400)){
  const window={...source,text:source.text.slice(offset,offset+size)},relevance=scoreReportSource(scope,window);
  const score=relevance.score+subjectBonus+reportActivityScore(window.text);
  if(relevance.matched&&(!best||score>best.score))best={source:window,score,shifted:offset>0};
  if(offset===last)break;
 }
 return best;
}

/** Analyze each labelled intervention independently from the same loaded pool.
 * Successful rows remain published when a later row fails; authentication and
 * quota failures stop the batch after reporting the associated row error. */
export async function analyzeReportRows({rows,scope,sources,transport,signal,onProgress,onResult,onError,onAnalysis}:AnalyzeReportRowsOptions):Promise<void>{
 signal.throwIfAborted();
 const base=validateReportSearchScope(scope);
 const targets=rows.map(({id,label})=>({id,label:label.trim()})).filter(row=>row.label);
 // Snapshot and project once. Private UI-only sender/timestamp data never enters
 // an API request, and edits during the run cannot change later row evidence.
 const pool:ReportSuggestionInput['sources']=[...new Map(sources.map(({id,kind,title,text,date,direction,projectEvidence})=>[
  id,{id,kind,title,text,date,...(direction?{direction}:{}),...(projectEvidence?{projectEvidence:{kind:projectEvidence.kind,reference:projectEvidence.reference}}:{})}
 ])).values()];
 let completed=0,analysisTimedOut=false;
 const advance=()=>{signal.throwIfAborted();completed++;onProgress(completed,targets.length);signal.throwIfAborted();};
 onProgress(0,targets.length);
 for(const row of targets){
  signal.throwIfAborted();
  let suggestions:ReportSuggestion[];
  try{
   const target=validateReportSearchScope({...base,intervention:row.label});
   const seen=new Set<string>();
   const selected=pool.flatMap((source,index)=>{const excerpt=scopedExcerpt(source,target);return excerpt?[{...excerpt,index}]:[];})
    .sort((a,b)=>b.score-a.score||a.index-b.index)
    .filter(({source})=>{
     const subject=reportSubjectHasWorkTopic(source.title)?normalizeReportIdentity(source.title):'';
     const key=source.date+'\n'+(source.direction||'')+'\n'+subject+'\n'+normalizeReportIdentity(source.text);
     if(seen.has(key))return false;
     seen.add(key);return true;
    })
    .slice(0,30);
   if(selected.length){
    const excerpts=selected.map(({source})=>source),sourceIds=excerpts.map(source=>source.id);
    // Local leads always need an explicit intervention. After a timeout, do
    // not make the user wait through the same network delay for each row.
    const localResult=():ReportSuggestionResult=>({suggestions:[],leads:reportDraftLeads(target,excerpts)});
    const response=analysisTimedOut?localResult():await cancellable(()=>transport.suggestReportWork({scope:{...target,terms:[...target.terms]},sources:excerpts}),signal).catch(error=>{
     signal.throwIfAborted();
     if(!reportRequestTimedOut(error))throw error;
     analysisTimedOut=true;
     return localResult();
    });
    signal.throwIfAborted();
    if(!Array.isArray(response?.suggestions))throw new Error('La réponse des suggestions est illisible. Vous pouvez réessayer cette intervention.');
    const leads=Array.isArray(response.leads)?response.leads.filter(lead=>typeof lead?.text==='string'&&lead.text.trim()&&lead.text.length<=600&&Array.isArray(lead.sourceIds)&&lead.sourceIds.length>0&&lead.sourceIds.length<=6&&lead.sourceIds.every(id=>sourceIds.includes(id))).slice(0,6):[];
    onAnalysis?.({sourceIds:analysisTimedOut?[]:sourceIds,...(analysisTimedOut?{localSourceIds:sourceIds}:{}),diagnostics:response.diagnostics,...(leads.length?{leads}:{})});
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
