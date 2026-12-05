import {useEffect,useId,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {FolderPlus,Info,Mail,Sparkles,X} from 'lucide-react';
import type {BillingIntervention,BillingTransport} from '../billing-contracts';
import type {ReportSearchScope,ReportSource,ReportSuggestion} from '../billing-report-assist';
import {scoreReportSource,suggestReportScope,validateReportSearchScope} from '../billing-report-scope';
import {connectReportOutlook,disconnectReportOutlook,reportOutlookConnection,searchReportOutlook} from './billing-report-outlook';
import {searchReportFiles} from './billing-report-local';
import {Field} from './billing-fields';
import './billing-report-assist.css';

type Mailbox={email:string}|null;

export function useReportMailbox(transport:BillingTransport,active:boolean){
 const [account,setAccount]=useState<Mailbox>(null),[busy,setBusy]=useState(false);
 const epoch=useRef(0),working=useRef(false);
 useEffect(()=>{
  const ticket=++epoch.current;
  working.current=false;
  setAccount(null);setBusy(active);
  if(active)void reportOutlookConnection(transport)
   .then(value=>{if(ticket===epoch.current)setAccount(value);})
   .catch(()=>{})
   .finally(()=>{if(ticket===epoch.current)setBusy(false);});
  return ()=>{epoch.current++;};
 },[active,transport]);

 async function change(disconnect=false){
  if(working.current)return;
  working.current=true;setBusy(true);
  const ticket=++epoch.current;
  try{
   let next:Mailbox=null;
   if(disconnect)await disconnectReportOutlook(transport);
   else next=await connectReportOutlook(transport);
   if(ticket===epoch.current)setAccount(next);
  }finally{if(ticket===epoch.current){working.current=false;setBusy(false);}}
 }
 return {account,busy,change};
}

const sourceTime=new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeStyle:'short',timeZone:'Europe/Paris'});
const sourceDay=new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeZone:'UTC'});
const shortDay=new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',timeZone:'UTC'});
const fileSuffix=/\.(?:pdf|docx|xlsx|txt|csv)$/i;

function SourceTip({sources,index}:{sources:ReportSource[];index:number}){
 const id=useId(),[open,setOpen]=useState(false);
 if(!sources.length)return null;
 return <span className="bill-report-source" data-open={open||undefined}>
  <button type="button" className="bill-icon-button bill-report-source-trigger" aria-label={'Source de la proposition '+(index+1)} aria-describedby={id} onClick={()=>setOpen(!open)} onBlur={()=>setOpen(false)} onKeyDown={event=>{
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setOpen(false);event.currentTarget.blur();}
  }}><Info size={15} aria-hidden="true"/></button>
  <span role="tooltip" id={id} className="bill-report-source-tip">
   {sources.map(source=><span key={source.id}>{source.kind==='mail'
    ?[source.sender,source.sentAt&&Number.isFinite(Date.parse(source.sentAt))?sourceTime.format(new Date(source.sentAt)):''].filter(Boolean).join(' · ')
    :[source.title,sourceDay.format(new Date(source.date+'T00:00:00Z'))].join(' · ')}</span>)}
  </span>
 </span>;
}

type ScopeSeed=ReturnType<typeof suggestReportScope>;
type Result={sources:ReportSource[];suggestions:ReportSuggestion[];chosen:number[]};

export function ReportWorkAssist({row,field,onDescription,seed,mailbox,transport}:{
 row:BillingIntervention;field:ReactNode;onDescription:(text:string)=>void;seed:ScopeSeed;mailbox:ReturnType<typeof useReportMailbox>;transport:BillingTransport;
}){
 const [scope,setScope]=useState<ReportSearchScope>(()=>({...seed.scope,intervention:row.label}));
 const [panel,setPanel]=useState(false),[files,setFiles]=useState<File[]>([]),[skipped,setSkipped]=useState(0);
 const [result,setResult]=useState<Result|null>(null),[pending,setPending]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('');
 const input=useRef<HTMLInputElement>(null),operation=useRef<AbortController|null>(null);
 useEffect(()=>()=>operation.current?.abort(),[]);
 useEffect(()=>{operation.current?.abort();setResult(null);setPending(false);setNotice('');},[mailbox.account?.email]);

 function changeScope(patch:Partial<ReportSearchScope>){
  operation.current?.abort();setPending(false);setResult(null);setError('');setNotice('');
  setScope(previous=>({...previous,...patch}));
 }

 function chooseFiles(list:FileList|null){
  if(!list?.length)return;
  const chosen=Array.from(list).filter(file=>fileSuffix.test(file.name)&&file.size>0&&file.size<=5*1024*1024).slice(0,15);
  operation.current?.abort();setPending(false);setResult(null);setNotice('');
  setFiles(chosen);setSkipped(list.length-chosen.length);
  setError(chosen.length?'':'Choisissez un dossier contenant des PDF, Word, Excel, TXT ou CSV de 5 Mo maximum.');
  setPanel(true);
 }

 async function connect(){
  setError('');
  try{await mailbox.change();}catch(e){setError(e instanceof Error?e.message:'La connexion Outlook n’a pas abouti.');}
 }

 async function search(){
  if(pending)return;
  setNotice('');setError('');setResult(null);
  let target:ReportSearchScope;
  try{target=validateReportSearchScope(scope);}catch(e){setError((e as Error).message);return;}
  if(!mailbox.account&&!files.length){setError('Connectez Outlook ou choisissez un dossier pour rechercher les travaux de la période.');return;}
  const controller=new AbortController();
  operation.current=controller;setPending(true);
  const cancelled=()=>controller.signal.aborted;
  try{
   const warnings:string[]=[];
   const reads=await Promise.allSettled([
    mailbox.account?searchReportOutlook(transport,target,controller.signal):Promise.resolve([]),
    files.length?searchReportFiles(files,target,controller.signal,message=>warnings.push(message)):Promise.resolve([])
   ]);
   if(cancelled())return;
   const issues=[...warnings,...reads.flatMap(read=>read.status==='rejected'?[String((read.reason as Error)?.message||'Une source n’a pas pu être lue.')]:[])];
   const sources=reads.flatMap(read=>read.status==='fulfilled'?read.value:[])
    .map(source=>({...source,text:source.text.slice(0,1950)}))
    .map(source=>({source,relevance:scoreReportSource(target,source).score}))
    .filter(candidate=>candidate.relevance>0)
    .sort((a,b)=>b.relevance-a.relevance)
    .slice(0,30).map(({source})=>source);
   if(!sources.length){setError(issues.join(' '));setNotice('Aucun élément retrouvé pour ce projet et cette période.');return;}
   const {suggestions}=await transport.suggestReportWork({scope:target,sources:sources.map(({id,kind,title,text,date,direction})=>({id,kind,title,text,date,...(direction?{direction}:{})}))});
   if(cancelled())return;
   if(issues.length)setError(issues.join(' '));
   if(!suggestions.length){setNotice('Les éléments trouvés ne suffisent pas à proposer des travaux effectués.');return;}
   setResult({sources,suggestions,chosen:suggestions.flatMap((item,i)=>item.confirmed?[i]:[])});
  }catch(e){if(!cancelled())setError((e as Error).message);}
  finally{if(!cancelled())setPending(false);}
 }

 function insert(){
  if(!result?.chosen.length)return;
  const existing=row.description.trimEnd();
  const already=new Set(existing.split('\n').map(line=>line.replace(/^\s*[•-]\s*/,'').trim().toLocaleLowerCase('fr')));
  const added=result.chosen.map(i=>result.suggestions[i].text).filter(text=>!already.has(text.trim().toLocaleLowerCase('fr')));
  const description=[existing,...added.map(text=>'• '+text)].filter(Boolean).join('\n');
  if(description.length>4000){setError('La sélection dépasse les 4 000 caractères autorisés. Réduisez-la avant d’insérer.');return;}
  if(added.length)onDescription(description);
  setPanel(false);setResult(null);setError('');
  setNotice(added.length?'Sélection insérée dans le travail effectué.':'Ces propositions figurent déjà dans le travail effectué.');
 }

 return <div className="bill-report-assist bill-wide">
  <div className="bill-report-assist-work">
   {field}
   <div className="bill-report-assist-tools">
    <button type="button" className="bill-button bill-report-outlook" data-connected={!!mailbox.account} disabled={mailbox.busy||pending} onClick={()=>void connect()}>
     <Mail size={15} aria-hidden="true"/>{mailbox.account?'Outlook connecté':'Connecter Outlook'}
    </button>
    {mailbox.account&&<span className="bill-report-mailbox"><span>{mailbox.account.email}</span><button type="button" className="bill-icon-button" aria-label="Déconnecter Outlook" disabled={pending||mailbox.busy} onClick={()=>void mailbox.change(true).catch(e=>setError((e as Error).message))}><X size={13}/></button></span>}
    <button type="button" className="bill-button bill-report-ai" aria-expanded={panel} disabled={pending} onClick={()=>{setPanel(!panel);setNotice('');}}>
     <Sparkles size={15} aria-hidden="true"/>Faire remplir par l’IA
    </button>
    <button type="button" className="bill-button bill-button-quiet" disabled={pending} onClick={()=>input.current?.click()}>
     <FolderPlus size={15} aria-hidden="true"/>Ajouter un dossier
    </button>
    <input ref={input} hidden type="file" multiple {...{webkitdirectory:''}} onChange={event=>{chooseFiles(event.currentTarget.files);event.currentTarget.value='';}}/>
   </div>
  </div>
  {panel&&<div className="bill-report-assist-panel">
   <div className="bill-report-assist-scope">
    <Field label="Projet à rechercher" wide><input value={scope.project} maxLength={180} onChange={e=>changeScope({project:e.target.value,terms:e.target.value===seed.scope.project?seed.scope.terms:[]})}/></Field>
    <Field label="Début de recherche"><input type="date" value={scope.start} onChange={e=>changeScope({start:e.target.value})}/></Field>
    <Field label="Fin de recherche"><input type="date" value={scope.end} onChange={e=>changeScope({end:e.target.value})}/></Field>
   </div>
   {!!seed.warnings.length&&(!scope.start||!scope.end)&&<p className="bill-report-assist-note">{seed.warnings.join(' ')}</p>}
   {seed.ranges.length>1&&<div className="bill-report-assist-ranges">
    {seed.ranges.map(range=><button type="button" className="bill-button bill-button-quiet" key={range.start} onClick={()=>changeScope(range)}>
     {shortDay.format(new Date(range.start+'T00:00:00Z'))} – {shortDay.format(new Date(range.end+'T00:00:00Z'))}
    </button>)}
   </div>}
   {!!files.length&&<p className="bill-report-assist-note">{files.length} fichier{files.length===1?'':'s'} sélectionné{files.length===1?'':'s'}{skipped?' · '+skipped+' autre(s) hors limites':''}<button type="button" className="bill-button bill-button-quiet" disabled={pending} onClick={()=>{setFiles([]);setSkipped(0);setResult(null);}}>Retirer le dossier</button></p>}
   <button type="button" className="bill-button bill-report-ai" onClick={()=>void search()} disabled={pending||mailbox.busy}>{pending?'Recherche en cours…':'Rechercher et proposer'}</button>
   {result&&<section aria-label="Propositions" className="bill-report-assist-results">
    <strong>Propositions</strong>
    <ul className="bill-report-suggest-list">{result.suggestions.map((item,index)=><li className="bill-report-suggest-item" key={index}>
     <label><input type="checkbox" checked={result.chosen.includes(index)} onChange={e=>{
      const checked=e.currentTarget.checked;
      setResult({...result,chosen:checked?[...result.chosen,index].sort((a,b)=>a-b):result.chosen.filter(i=>i!==index)});
     }}/><span>{item.text}{!item.confirmed&&<small>À confirmer</small>}</span></label>
     <SourceTip sources={result.sources.filter(source=>item.sourceIds.includes(source.id))} index={index}/>
    </li>)}</ul>
    <button type="button" className="bill-button bill-button-primary" disabled={!result.chosen.length} onClick={insert}>Insérer la sélection</button>
   </section>}
  </div>}
  {error&&<p className="bill-report-assist-error" role="alert">{error}</p>}
  {notice&&<p className="bill-report-assist-note" role="status">{notice}</p>}
 </div>;
}
