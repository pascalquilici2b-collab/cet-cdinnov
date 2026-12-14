import type {BillingTransport} from '../billing-contracts';
import type {ReportDraftLead,ReportSearchScope,ReportSource,ReportSuggestion,ReportSuggestionDiagnostics,ReportSuggestionInput,ReportSuggestionResult} from '../billing-report-assist';
import {normalizeReportIdentity,reportActivityScore,reportSubjectHasWorkTopic,scoreReportSource,validateReportSearchScope} from '../billing-report-scope';
import {reportDraftLeads} from '../billing-report-leads';
import {ownsReportAction} from '../billing-report-evidence';
import {maskReportText} from '../billing-report-privacy';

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

type Source=ReportSuggestionInput['sources'][number];
type Target=AnalyzeReportRowsOptions['rows'][number];
type Excerpt={source:Source;score:number;shortened:boolean};

/** The API accepts 4,000 characters per source. Keep a complete mail whenever
 * possible: a later sentence may qualify what an earlier one appears to prove. */
function scopedExcerpt(source:Source,scope:ReportSearchScope):Excerpt|null{
 const original=scoreReportSource(scope,source),subjectTopic=reportSubjectHasWorkTopic(source.title);
 if(!original.matched||source.text.trim().length<10&&!subjectTopic)return null;
 const size=4000,shortened=source.text.length>size;
 let best:Excerpt|null=null;
 const last=Math.max(0,source.text.length-size);
 for(let offset=0;;offset=Math.min(last,offset+size-400)){
  const window=shortened?{...source,text:source.text.slice(offset,offset+size)}:source;
  const relevance=shortened?scoreReportSource(scope,window):original;
  const score=relevance.score+(subjectTopic?8:0)+reportActivityScore(window.text);
  if(relevance.matched&&(!best||score>best.score))best={source:window,score,shortened};
  if(offset===last)break;
 }
 return best;
}

function sourceBatches(sources:ReportSource[],scope:ReportSearchScope){
 const unique=new Map<string,Excerpt>();
 for(const {id,kind,title,text,date,direction,projectEvidence} of sources){
  // Identity and timestamps displayed in the tooltip remain in the browser.
  if(maskReportText(id)!==id||projectEvidence&&maskReportText(projectEvidence.reference)!==projectEvidence.reference)continue;
  const source:Source={id,kind,title:maskReportText(title),text:maskReportText(text),date,...(direction?{direction}:{}),
   ...(projectEvidence?{projectEvidence:{kind:projectEvidence.kind,reference:projectEvidence.reference}}:{})};
  const item=scopedExcerpt(source,scope);
  if(!item)continue;
  // Two short replies with the same body can refer to different deliverables.
  const key=[kind,direction,date,normalizeReportIdentity(title),normalizeReportIdentity(item.source.text)].join('\n');
  const previous=unique.get(key);
  if(!previous||item.score>previous.score)unique.set(key,item);
 }
 const ranked=[...unique.values()].sort((a,b)=>b.score-a.score);
 const usedIds=new Set<string>(),batches:Excerpt[][]=[];
 // A model reply can cover at most six activities. Smaller batches of dense
 // evidence give distinct events room; routine mail is packed more tightly.
 const batchSize=ranked.filter(item=>reportActivityScore(item.source.text)>=40).length>6?16:30;
 let group:Excerpt[]=[],characters=0;
 for(const item of ranked){
  if(usedIds.has(item.source.id))continue;
  usedIds.add(item.source.id);
  if(group.length>=batchSize||characters+item.source.text.length>60_000){
   batches.push(group);group=[];characters=0;
  }
  group.push(item);characters+=item.source.text.length;
 }
 if(group.length)batches.push(group);
 return batches;
}

const functionWords=new Set('a au aux avec ce cet cette d dans de des du en et la le les l notre nous par pour sur un une vous'.split(' '));
function contentWords(text:string){
 return normalizeReportIdentity(text).split(' ').filter(word=>word&&!functionWords.has(word));
}

function matchingRow(text:string,cited:Source[],targets:Target[]){
 if(targets.length===1&&!/\b(?:junior|senior|corse|continentale?|europe)\b/.test(normalizeReportIdentity(targets[0].label)))return targets[0];
 const wording=' '+normalizeReportIdentity(text)+' ',words=new Set(contentWords(text));
 const matches=targets.filter(row=>{
  const label=normalizeReportIdentity(row.label);
  if(!label||/^intervention(?: \d+)?$/.test(label))return false;
  return cited.some(source=>source.text.split(/\r?\n|[.!?]\s+/).some(line=>{
   // Requiring the actual label keeps an event in Corsica from assigning a
   // "Corse · Sénior" fee and distinguishes identical labels on separate rows.
   const phrase=' '+normalizeReportIdentity(line)+' ';
   if(!phrase.includes(' '+label+' ')||!ownsReportAction(source,line))return false;
   if(/\b(?:pas|jamais|non|annul\w*|prevu\w*|en attente|merci de|a faire|a confirmer|sera|seront|demain|prossim\w*|previst\w*)\b/.test(phrase))return false;
   if(wording.includes(' '+label+' '))return true;
   const separator=line.indexOf(':');
   if(separator<0||normalizeReportIdentity(line.slice(0,separator))!==label)return false;
   const details=new Set(contentWords(line.slice(separator+1)));
   return [...words].filter(word=>details.has(word)).length>=2;
  }));
 });
 return matches.length===1?matches[0]:undefined;
}

function validEvidence(item:ReportDraftLead,known:Map<string,Excerpt>){
 return typeof item?.text==='string'&&item.text.trim().length>0&&item.text.length<=600&&
  Array.isArray(item.sourceIds)&&item.sourceIds.length>0&&item.sourceIds.length<=6&&item.sourceIds.every(id=>known.has(id));
}

/** The server may return a vague topic alongside a concrete proposal for the
 * very same evidence. Keep independent actions from a multi-topic document. */
function coveredBySuggestion(lead:ReportDraftLead,suggestion:ReportSuggestion){
 if(normalizeReportIdentity(lead.text)===normalizeReportIdentity(suggestion.text))return true;
 if(!lead.sourceIds.every(id=>suggestion.sourceIds.includes(id)))return false;
 const subject=lead.text.replace(/^(?:échanges sur|échanges relatifs|éléments relatifs)\s+/iu,'');
 if(subject===lead.text)return false;
 const facts=new Set(contentWords(suggestion.text)),topic=contentWords(subject);
 return topic.length>0&&topic.every(word=>facts.has(word));
}

export async function analyzeReportRows({rows,scope,sources,transport,signal,onProgress,onResult,onError,onAnalysis}:AnalyzeReportRowsOptions):Promise<void>{
 signal.throwIfAborted();
 const project=validateReportSearchScope({...scope,intervention:''});
 const targets=rows.map(({id,label})=>({id,label:label.trim()})).filter(row=>row.label);
 const batches=targets.length?sourceBatches(sources,project):[];
 // Scope is a model hint only. Actual proposals and row assignment must be
 // grounded in a passage from the current batch, never in the supplied labels.
 const labels=[...new Set(targets.map(row=>maskReportText(row.label)))];
 const width=Math.floor((300-3*(labels.length-1))/Math.max(1,labels.length));
 const brief=width>=8?labels.map(label=>label.length<=width?label:
  label.slice(0,Math.floor((width-1)/2))+'…'+label.slice(-Math.ceil((width-1)/2))).join(' · '):'Travaux de la période';
 const context={...project,intervention:brief,...(project.otherTerms?{otherTerms:project.otherTerms.map(maskReportText)}:{})};
 const assigned=new Map<string,ReportSuggestion[]>(),seen=new Set<string>();
 let timedOut=false,completed=0;
 onProgress(0,batches.length);
 for(const batch of batches){
  signal.throwIfAborted();
  const excerpts=batch.map(item=>item.source),known=new Map(batch.map(item=>[item.source.id,item]));
  const sourceIds=excerpts.map(source=>source.id);
  const local=():ReportSuggestionResult=>({suggestions:[],leads:reportDraftLeads(project,excerpts)});
  let response:ReportSuggestionResult;
  try{
   response=timedOut?local():await cancellable(()=>transport.suggestReportWork({scope:context,sources:excerpts}),signal).catch(error=>{
    if(!reportRequestTimedOut(error))throw error;
    signal.throwIfAborted();timedOut=true;return local();
   });
   if(!Array.isArray(response?.suggestions))throw new Error('La réponse des suggestions est illisible.');
  }catch(error){
   signal.throwIfAborted();
   onError('',error instanceof Error?error.message:'La lecture de ce lot d’extraits a échoué.');
   if(error&&typeof error==='object'&&'status' in error&&[401,403,429].includes(error.status as number))throw error;
   onProgress(++completed,batches.length);continue;
  }
  signal.throwIfAborted();
  const distinct=new Map<string,ReportSuggestion>();
  for(const item of response.suggestions){
   if(!validEvidence(item,known))continue;
   const key=normalizeReportIdentity(item.text),prior=distinct.get(key);
   if(prior){
    prior.sourceIds=[...new Set([...prior.sourceIds,...item.sourceIds])];
    prior.confirmed=prior.confirmed&&item.confirmed;
   }else distinct.set(key,{...item,sourceIds:[...item.sourceIds]});
  }
  const proposals=[...distinct.values()],pending:ReportDraftLead[]=[],changed=new Set<string>();
  for(const [key,item] of distinct){
   seen.add(key);
   const cited=item.sourceIds.map(id=>known.get(id)!);
   const target=matchingRow(item.text,cited.map(excerpt=>excerpt.source),targets);
   const items=target?(assigned.get(target.id)||[]):[];
   const prior=items.find(value=>normalizeReportIdentity(value.text)===key);
   if(target&&(prior||items.length<6)){
    const confirmed=item.confirmed&&!cited.some(excerpt=>excerpt.shortened||excerpt.source.projectEvidence);
    if(prior){
     prior.sourceIds=[...new Set([...prior.sourceIds,...item.sourceIds])];
     prior.confirmed=prior.confirmed&&confirmed;
    }else items.push({...item,confirmed});
    assigned.set(target.id,items);changed.add(target.id);
   }else pending.push({text:item.text,sourceIds:item.sourceIds});
  }
  const leads=(Array.isArray(response.leads)?response.leads:[]).filter(item=>validEvidence(item,known)&&
   !seen.has(normalizeReportIdentity(item.text))&&!proposals.some(proposal=>coveredBySuggestion(item,proposal)));
  onAnalysis?.({sourceIds:timedOut?[]:sourceIds,...(timedOut?{localSourceIds:sourceIds}:{}),diagnostics:response.diagnostics,
   ...(pending.length||leads.length?{leads:[...pending,...leads]}:{})});
  for(const id of changed){signal.throwIfAborted();onResult(id,[...assigned.get(id)!]);}
  signal.throwIfAborted();onProgress(++completed,batches.length);
 }
 for(const row of targets)if(!assigned.has(row.id)){signal.throwIfAborted();onResult(row.id,[]);}
}
