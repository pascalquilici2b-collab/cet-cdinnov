import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {FolderPlus,Info,Sparkles,X} from 'lucide-react';
import type {BillingIntervention,BillingTransport} from '../billing-contracts';
import type {ReportDraftLead,ReportSearchScope,ReportSource,ReportSuggestion} from '../billing-report-assist';
import {reportDateValid,suggestReportScope,validateReportSearchScope} from '../billing-report-scope';
import {connectReportOutlook,disconnectReportOutlook,reportOutlookConnection,searchReportOutlook} from './billing-report-outlook';
import type {ReportOutlookProgress} from './billing-report-outlook';
import {loadReportFolder,reportFolderSources} from './billing-report-local';
import type {ReportLocalDocument} from './billing-report-local';
import {analyzeReportRows} from './billing-report-batch';
import {Field} from './billing-fields';
import {OutlookIcon} from './outlook-icon';
import './billing-report-assist.css';

type Mailbox={email:string}|null;

function useReportMailbox(transport:BillingTransport){
 const [account,setAccount]=useState<Mailbox>(null),[busy,setBusy]=useState(false);
 const epoch=useRef(0),working=useRef(false);
 useEffect(()=>{
  const ticket=++epoch.current;
  working.current=false;
  setAccount(null);setBusy(true);
  void reportOutlookConnection(transport)
   .then(value=>{if(ticket===epoch.current)setAccount(value);})
   .catch(()=>{})
   .finally(()=>{if(ticket===epoch.current)setBusy(false);});
  return ()=>{epoch.current++;};
 },[transport]);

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
const projectEvidenceLabels={folder:'Dossier Outlook associé',attachment:'Pièce jointe associée',conversation:'Conversation liée au projet',correspondents:'Correspondants habituels du projet'};

function SourceTip({sources,index}:{sources:ReportSource[];index:number}){
 const id=useId(),[open,setOpen]=useState(false);
 if(!sources.length)return null;
 return <span className="bill-report-source" data-open={open||undefined}>
  <button type="button" className="bill-icon-button bill-report-source-trigger" aria-label={'Source de la proposition '+(index+1)} aria-describedby={id} onClick={()=>setOpen(!open)} onBlur={()=>setOpen(false)} onKeyDown={event=>{
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setOpen(false);event.currentTarget.blur();}
  }}><Info size={15} aria-hidden="true"/></button>
  <span role="tooltip" id={id} className="bill-report-source-tip">
   {sources.map(source=>{
    const sentAt=source.sentAt&&Number.isFinite(Date.parse(source.sentAt))?sourceTime.format(new Date(source.sentAt)):'';
    const date=source.kind==='file'&&!sentAt?sourceDay.format(new Date(source.date+'T00:00:00Z')):sentAt;
    return <span key={source.id}>{[source.kind==='file'?source.title:'',source.sender,date,source.projectEvidence&&projectEvidenceLabels[source.projectEvidence.kind]].filter(Boolean).join(' · ')}</span>;
   })}
  </span>
 </span>;
}

type ScopeSeed=ReturnType<typeof suggestReportScope>;
type RowResult={suggestions:ReportSuggestion[];chosen:number[]};
type Progress={label:string;completed?:number;total?:number};
type LeadEditor={key:string;rowId:string;text:string};
const workLineKey=(line:string)=>line.replace(/^\s*[•-]\s*/,'').trim().toLocaleLowerCase('fr');

function ProgressLine({name,progress}:{name:string;progress:Progress}){
 return <div className="bill-report-progress">
  <span role="status">{progress.label}</span>
  <progress aria-label={name} value={progress.completed} max={progress.total}/>
 </div>;
}

function outlookProgress(progress:ReportOutlookProgress):Progress{
 if(progress.phase==='attachments')return {label:'Lecture des pièces jointes Outlook…'};
 if(progress.phase==='reading')return {label:'Lecture des e-mails Outlook · '+progress.read+' sur '+progress.total};
 if(progress.phase==='search')return {label:'Recherche dans Outlook · '+progress.candidates+(progress.candidates===1?' e-mail repéré':' e-mails repérés')};
 return {label:'Préparation de la recherche Outlook…'};
}

function message(error:unknown,fallback:string){
 return error instanceof Error&&error.message?error.message:fallback;
}

export function ReportAssist({rows,seed,scopeKey,transport,onRows,children}:{
 rows:BillingIntervention[];seed:ScopeSeed;scopeKey:string;transport:BillingTransport;onRows:(rows:BillingIntervention[])=>void;
 children:(renderWork:(row:BillingIntervention,field:ReactNode)=>ReactNode)=>ReactNode;
}){
 const mailbox=useReportMailbox(transport);
 const [scope,setScope]=useState(seed.scope),[panel,setPanel]=useState(false);
 const [documents,setDocuments]=useState<ReportLocalDocument[]>([]),[folderProgress,setFolderProgress]=useState<Progress|null>(null);
 const [folderNotice,setFolderNotice]=useState(''),[folderWarnings,setFolderWarnings]=useState<string[]>([]);
 const [results,setResults]=useState<Record<string,RowResult>>({}),[sources,setSources]=useState<ReportSource[]>([]);
 const [leads,setLeads]=useState<ReportDraftLead[]>([]),[leadEditor,setLeadEditor]=useState<LeadEditor|null>(null),[leadError,setLeadError]=useState('');
 const [progress,setProgress]=useState<Progress|null>(null),[running,setRunning]=useState(false);
 const [notice,setNotice]=useState(''),[error,setError]=useState(''),[searchWarnings,setSearchWarnings]=useState<string[]>([]),[insertError,setInsertError]=useState('');
 const input=useRef<HTMLInputElement>(null),operation=useRef<AbortController|null>(null),folderOperation=useRef<AbortController|null>(null);
 const panelId=useId(),rowKey=JSON.stringify(rows.map(row=>[row.id,row.label]));

 function clearAnalysis(){
  operation.current?.abort();operation.current=null;
  setRunning(false);setProgress(null);setResults({});setSources([]);setError('');setNotice('');setSearchWarnings([]);setInsertError('');
  setLeads([]);setLeadEditor(null);setLeadError('');
 }

 useLayoutEffect(()=>{setScope(seed.scope);},[scopeKey]);
 useLayoutEffect(()=>{clearAnalysis();},[scopeKey,rowKey,mailbox.account?.email,transport]);
 useLayoutEffect(()=>{
  folderOperation.current=null;
  setDocuments([]);setFolderProgress(null);setFolderNotice('');setFolderWarnings([]);
  return ()=>{operation.current?.abort();folderOperation.current?.abort();};
 },[transport]);

 function changeScope(patch:Partial<ReportSearchScope>){
  clearAnalysis();setScope(previous=>({...previous,...patch}));
 }

 function cancelFolder(){
  folderOperation.current?.abort();folderOperation.current=null;
  setFolderProgress(null);setFolderNotice('Chargement du dossier annulé.');
 }

 async function chooseFiles(list:FileList|null){
  if(!list?.length)return;
  const selected=Array.from(list);
  const files=selected.filter(file=>fileSuffix.test(file.name)&&file.size>0&&file.size<=5*1024*1024).slice(0,15);
  folderOperation.current?.abort();folderOperation.current=null;
  clearAnalysis();setDocuments([]);setFolderProgress(null);setFolderWarnings([]);setFolderNotice('');
  if(!files.length){
   setFolderWarnings(['Choisissez un dossier contenant des PDF, Word, Excel, TXT ou CSV de 5 Mo maximum.']);return;
  }
  const controller=new AbortController(),warnings:string[]=[];
  folderOperation.current=controller;
  try{
   const loaded=await loadReportFolder(files,{
    signal:controller.signal,
    onProgress:(completed,total)=>{if(!controller.signal.aborted)setFolderProgress({label:'Lecture du dossier · '+completed+' fichier'+(completed===1?'':'s')+' sur '+total,completed,total});},
    onWarning:warning=>warnings.push(warning)
   });
   if(controller.signal.aborted)return;
   setDocuments(loaded);
   const skipped=selected.length-files.length;
   const readable=loaded.length===1?'1 fichier lu':loaded.length?loaded.length+' fichiers lus':'Aucun fichier lisible';
   setFolderNotice(readable+(skipped?' · '+skipped+' hors limites':''));
   setFolderWarnings(warnings);
  }catch(e){if(!controller.signal.aborted)setFolderWarnings([message(e,'Le dossier n’a pas pu être lu.')]);}
  finally{if(!controller.signal.aborted){folderOperation.current=null;setFolderProgress(null);}}
 }

 async function changeMailbox(disconnect=false){
  setError('');
  try{await mailbox.change(disconnect);clearAnalysis();}catch(e){setError(message(e,'La connexion Outlook n’a pas abouti.'));}
 }

 function stopAnalysis(){
  operation.current?.abort();operation.current=null;
  setRunning(false);setProgress(null);setNotice('Analyse arrêtée.'+(Object.keys(results).length||leads.length?' Les propositions déjà reçues restent disponibles.':''));
 }

 async function search(){
  if(operation.current||folderOperation.current||mailbox.busy)return;
  clearAnalysis();
  const labelled=rows.filter(row=>row.label.trim());
  if(!labelled.length){setError('Renseignez l’intitulé d’au moins une intervention avant de lancer l’analyse.');return;}
  if(!mailbox.account&&!documents.length){setError('Connectez Outlook ou chargez un dossier pour rechercher les travaux de la période.');return;}
  let target:ReportSearchScope;
  try{target=validateReportSearchScope(scope);}catch(e){
   setPanel(true);setError(message(e,'Vérifiez le projet et les dates de recherche.'));return;
  }
  const controller=new AbortController(),{signal}=controller;
 operation.current=controller;setRunning(true);setProgress({label:mailbox.account?'Préparation de la recherche Outlook…':'Recherche des éléments du dossier…'});
  const issues:string[]=[],warnings:string[]=[],failed=new Set<string>();
  const submitted=new Set<string>();
  const projectLeads=new Map<string,ReportDraftLead>();
  let analyzed=0,withSuggestions=0,recovered=false,screened=0;
  try{
   const reads=await Promise.allSettled([
    mailbox.account?searchReportOutlook(transport,target,signal,update=>{
     if(!signal.aborted&&update.phase!=='complete')setProgress(outlookProgress(update));
    },warning=>warnings.push(warning)):Promise.resolve([]),
    documents.length?reportFolderSources(documents,target,signal):Promise.resolve([])
   ]);
   if(signal.aborted)return;
   const matching=reads.flatMap(read=>{
    if(read.status==='fulfilled')return read.value;
    issues.push(message(read.reason,'Une source n’a pas pu être lue.'));return [];
   });
   if(!matching.length){
    if(!issues.length)setNotice('Aucune source trouvée pour '+target.project+' sur cette période.');
    setProgress(null);return;
   }
   setSources(matching);
   const complete=(completed:number,total:number)=>setProgress({label:'Analyse des interventions · '+completed+' sur '+total,completed,total});
   await analyzeReportRows({
    rows:labelled,scope:target,sources:matching,transport,signal,onProgress:complete,
    onAnalysis:({sourceIds,diagnostics,leads})=>{
     for(const id of sourceIds)submitted.add(id);
     screened+=diagnostics?.sources??sourceIds.length;
     if(diagnostics?.mode==='evidence'&&diagnostics.evidenceAccepted>0)recovered=true;
     if(leads?.length){
      for(const item of leads){
       const key=workLineKey(item.text),previous=projectLeads.get(key);
       if(previous)previous.sourceIds=[...new Set([...previous.sourceIds,...item.sourceIds])].slice(0,6);
       else if(projectLeads.size<6)projectLeads.set(key,{text:item.text,sourceIds:[...item.sourceIds]});
      }
      setLeads([...projectLeads.values()].map(item=>({...item})));
     }
    },
    onResult:(id,suggestions)=>{
     analyzed++;
     if(!suggestions.length)return;
     withSuggestions++;
     setResults(previous=>({...previous,[id]:{suggestions,chosen:suggestions.flatMap((item,i)=>item.confirmed?[i]:[])}}));
    },
    onError:(id,issue)=>{failed.add(id);issues.push(issue);}
   });
   if(signal.aborted)return;
   if(!analyzed){setProgress(null);return;}
   const missing=rows.length-labelled.length;
   const emails=new Set(matching.filter(source=>source.kind==='mail').map(source=>source.id)).size;
   const excerpts=new Set(matching.filter(source=>source.kind==='file'&&!source.projectEvidence).map(source=>source.id)).size;
   const attachments=new Set(matching.filter(source=>source.kind==='file'&&source.projectEvidence).map(source=>source.id)).size;
   const attachmentSummary=attachments===1?'1 extrait de pièce jointe trouvé':attachments?attachments+' extraits de pièces jointes trouvés':'';
   const found=[emails&&(emails===1?'1 e-mail trouvé':emails+' e-mails trouvés'),
    excerpts&&(excerpts===1?'1 extrait du dossier trouvé':excerpts+' extraits du dossier trouvés'),attachmentSummary].filter(Boolean).join(' · ');
   const transmitted=submitted.size===1?'1 extrait transmis à l’analyse.':submitted.size?submitted.size+' extraits transmis à l’analyse.':'Aucun extrait transmis à l’analyse.';
   const emptyReason=!submitted.size?'Aucun extrait exploitable n’a été sélectionné.':!screened?'Les extraits transmis ont été écartés avant l’analyse.':'Les extraits examinés n’ont pas permis d’établir un travail effectué.';
   const leadSummary=projectLeads.size===1?'1 piste sourcée à vérifier.':projectLeads.size?projectLeads.size+' pistes sourcées à vérifier.':'';
   const summary=withSuggestions
    ?'Propositions prêtes pour '+withSuggestions+(withSuggestions===1?' intervention.':' interventions.')
    :leadSummary?'':'Aucune proposition retenue pour '+target.project+'. '+emptyReason;
   const skipped=missing===1?' 1 intervention sans intitulé ignorée.':missing?' '+missing+' interventions sans intitulé ignorées.':'';
   const errors=failed.size===1?' 1 intervention en erreur.':failed.size?' '+failed.size+' interventions en erreur.':'';
   setNotice([found+'.',transmitted,summary,leadSummary].filter(Boolean).join(' ')+(recovered?' Travaux repérés directement dans les extraits.':'')+skipped+errors);
  }catch(e){
   if(!signal.aborted){
    issues.push(message(e,'L’analyse a été interrompue.'));
    setNotice(withSuggestions||projectLeads.size?'Les propositions déjà reçues restent disponibles.':'');
    setProgress(null);
   }
  }finally{
   if(!signal.aborted){operation.current=null;setRunning(false);setError([...new Set(issues)].join(' '));setSearchWarnings([...new Set(warnings)]);}
  }
 }

 function insert(){
  let inserted=0;
  const next=rows.map(row=>{
   const result=results[row.id];
   if(!result?.chosen.length)return row;
   const existing=row.description.trimEnd();
   const seen=new Set(existing.split('\n').map(workLineKey));
   const added=result.chosen.flatMap(index=>{
    const proposal=result.suggestions[index].text,key=workLineKey(proposal);
    if(seen.has(key))return [];
    seen.add(key);return ['• '+proposal];
   });
   if(!added.length)return row;
   inserted++;
   return {...row,description:[existing,...added].filter(Boolean).join('\n')};
  });
  const oversized=next.findIndex((row,index)=>row!==rows[index]&&row.description.length>4000);
  if(oversized>=0){setInsertError('La sélection dépasse les 4 000 caractères autorisés pour l’intervention '+(oversized+1)+'. Réduisez-la avant d’insérer.');return;}
  if(inserted)onRows(next);
  setResults({});if(!leads.length)setSources([]);setProgress(null);setInsertError('');
  setNotice(inserted?'Sélection insérée dans '+inserted+(inserted===1?' intervention.':' interventions.'):'Ces propositions figurent déjà dans les travaux effectués.');
 }

 function insertLead(){
  if(!leadEditor||running)return;
  const index=rows.findIndex(row=>row.id===leadEditor.rowId),text=leadEditor.text.trim().replace(/^\s*[•-]\s*/,'');
  if(index<0||!text)return;
  const row=rows[index],existing=row.description.trimEnd();
  if(existing.split('\n').some(line=>workLineKey(line)===workLineKey(text))){setLeadError('Ce texte figure déjà dans l’intervention choisie.');return;}
  const description=[existing,'• '+text].filter(Boolean).join('\n');
  if(description.length>4000){setLeadError('Le texte dépasse les 4 000 caractères autorisés pour cette intervention.');return;}
  onRows(rows.map((item,position)=>position===index?{...item,description}:item));
  setLeads(previous=>previous.filter(item=>workLineKey(item.text)!==leadEditor.key));
  setLeadEditor(null);setLeadError('');setNotice('Piste ajoutée à l’intervention '+(index+1)+'.');
 }

 function renderWork(row:BillingIntervention,field:ReactNode){
  const result=results[row.id];
  return <div className="bill-wide">
   {field}
   {result&&<section aria-label="Propositions" className="bill-report-assist-results">
    <strong>Propositions</strong>
    <ul className="bill-report-suggest-list">{result.suggestions.map((item,index)=><li className="bill-report-suggest-item" key={index}>
     <label><input type="checkbox" checked={result.chosen.includes(index)} onChange={event=>{
      const checked=event.currentTarget.checked;
      setInsertError('');
      setResults(previous=>{
       const current=previous[row.id];
       if(!current)return previous;
       const chosen=checked?[...current.chosen,index].sort((a,b)=>a-b):current.chosen.filter(i=>i!==index);
       return {...previous,[row.id]:{...current,chosen}};
      });
     }}/><span>{item.text}{!item.confirmed&&<small>À confirmer</small>}</span></label>
     <SourceTip sources={sources.filter(source=>item.sourceIds.includes(source.id))} index={index}/>
    </li>)}</ul>
   </section>}
  </div>;
 }

 const resultRows=Object.values(results),selected=resultRows.reduce((count,row)=>count+row.chosen.length,0);
 const folderBusy=!!folderProgress;
 return <>
  <section className="bill-report-assist" aria-label="Assistance du relevé">
   <div className="bill-report-assist-tools">
    <button type="button" className="bill-button bill-report-outlook" data-connected={!!mailbox.account} disabled={mailbox.busy||running} title={mailbox.account?'Reconnecter Outlook':undefined} onClick={()=>void changeMailbox()}>
     <OutlookIcon size={20}/>{mailbox.account?'Outlook connecté':'Connecter Outlook'}
    </button>
    <button type="button" className="bill-button bill-button-quiet" disabled={running||folderBusy} onClick={()=>input.current?.click()}>
     <FolderPlus size={15} aria-hidden="true"/>Ajouter un dossier
    </button>
    <button type="button" className="bill-button bill-report-ai" disabled={running||folderBusy||mailbox.busy} onClick={()=>void search()}>
     <Sparkles size={15} aria-hidden="true"/>Faire remplir par l’IA
    </button>
    <input ref={input} hidden type="file" multiple {...{webkitdirectory:''}} onChange={event=>{void chooseFiles(event.currentTarget.files);event.currentTarget.value='';}}/>
   </div>
   {mailbox.account&&<div className="bill-report-mailbox"><span>{mailbox.account.email}</span><button type="button" className="bill-icon-button" aria-label="Déconnecter Outlook" disabled={running||mailbox.busy} onClick={()=>void changeMailbox(true)}><X size={14} aria-hidden="true"/></button></div>}
   {folderProgress&&<div className="bill-report-progress-row">
    <ProgressLine name="Chargement du dossier" progress={folderProgress}/>
    <button type="button" className="bill-button bill-button-quiet" onClick={cancelFolder}>Annuler le chargement</button>
   </div>}
   {folderNotice&&<div className="bill-report-assist-note bill-report-folder-note">
    <span role="status">{folderNotice}</span>
    {!!documents.length&&<button type="button" className="bill-button bill-button-quiet" disabled={running} onClick={()=>{
     clearAnalysis();setDocuments([]);setFolderNotice('');setFolderWarnings([]);
    }}>Retirer le dossier</button>}
   </div>}
   {!!folderWarnings.length&&<p className="bill-report-assist-note" role="status">{folderWarnings.slice(0,3).join(' ')}{folderWarnings.length>3&&' Autres avertissements · '+(folderWarnings.length-3)}</p>}
   <div className="bill-report-assist-perimeter">
    <button type="button" className="bill-button bill-button-quiet" aria-expanded={panel} aria-controls={panelId} onClick={()=>setPanel(!panel)}>Périmètre de la recherche</button>
    {!panel&&scope.project&&reportDateValid(scope.start)&&reportDateValid(scope.end)&&<span>{scope.project} · {shortDay.format(new Date(scope.start+'T00:00:00Z'))} – {shortDay.format(new Date(scope.end+'T00:00:00Z'))}</span>}
   </div>
   <div id={panelId} hidden={!panel} className="bill-report-assist-panel">
    <fieldset disabled={running} className="bill-report-assist-scope">
     <Field label="Projet à rechercher" wide><input value={scope.project} maxLength={300} onChange={e=>changeScope({project:e.target.value,terms:e.target.value===seed.scope.project?seed.scope.terms:[]})}/></Field>
     <Field label="Début de recherche"><input type="date" value={scope.start} onChange={e=>changeScope({start:e.target.value})}/></Field>
     <Field label="Fin de recherche"><input type="date" value={scope.end} onChange={e=>changeScope({end:e.target.value})}/></Field>
     {!!seed.warnings.length&&(!scope.start||!scope.end)&&<p className="bill-wide bill-report-assist-note">{seed.warnings.join(' ')}</p>}
     {seed.ranges.length>1&&<div className="bill-wide bill-report-assist-ranges">
      {seed.ranges.map(range=><button type="button" className="bill-button bill-button-quiet" key={range.start} onClick={()=>changeScope(range)}>
       {shortDay.format(new Date(range.start+'T00:00:00Z'))} – {shortDay.format(new Date(range.end+'T00:00:00Z'))}
      </button>)}
     </div>}
    </fieldset>
   </div>
   {progress&&<div className="bill-report-progress-row">
    <ProgressLine name="Progression de l’analyse" progress={progress}/>
    {running&&<button type="button" className="bill-button bill-button-quiet" onClick={stopAnalysis}>Arrêter l’analyse</button>}
   </div>}
   {error&&<p className="bill-report-assist-error" role="alert">{error}</p>}
   {notice&&<p className="bill-report-assist-note" role="status">{notice}</p>}
   {!!searchWarnings.length&&<div className="bill-report-assist-note">
    {searchWarnings.some(warning=>!warning.startsWith('Recherche ciblée'))&&<p role="status">Lecture Outlook partielle.</p>}
    <details className="bill-report-assist-details">
     <summary>Détails de la recherche Outlook</summary>
     <ul>{searchWarnings.map(warning=><li key={warning}>{warning}</li>)}</ul>
    </details>
   </div>}
   {!running&&!!sources.length&&<details className="bill-report-assist-details bill-report-assist-note">
    <summary>Voir les sources repérées</summary>
    <ul className="bill-report-found-sources">{sources.map(source=><li key={source.id}>
     <span>{source.title}</span><time dateTime={source.date}>{shortDay.format(new Date(source.date+'T00:00:00Z'))}</time>
    </li>)}</ul>
   </details>}
  </section>
  {!running&&!!leads.length&&<section aria-label="Pistes sourcées à vérifier" className="bill-report-draft-leads">
   <strong>Pistes sourcées à vérifier</strong>
   <p className="bill-report-assist-note">Vérifiez le travail réalisé dans la source, puis adaptez le texte à l’intervention choisie.</p>
   <ul className="bill-report-draft-list">{leads.map(lead=>{
    const key=workLineKey(lead.text),editing=leadEditor?.key===key,related=sources.filter(source=>lead.sourceIds.includes(source.id));
    return <li key={key} className="bill-report-draft-lead">
     <span>{lead.text}</span>
     {!!related.length&&<details className="bill-report-assist-details bill-report-lead-source">
      <summary>Voir l’extrait source</summary>
      {related.map(source=><div key={source.id}>
       <p><strong>{source.title||'Message Outlook'}</strong> · <time dateTime={source.date}>{shortDay.format(new Date(source.date+'T00:00:00Z'))}</time></p>
       {source.text&&<blockquote>{source.text}</blockquote>}
      </div>)}
     </details>}
     {editing&&leadEditor?<div className="bill-report-draft-editor">
      <Field label="Intervention à renseigner"><select value={leadEditor.rowId} onChange={event=>{setLeadError('');setLeadEditor({...leadEditor,rowId:event.target.value});}}>
       <option value="">Choisir une intervention</option>
       {rows.map((row,index)=><option key={row.id} value={row.id}>{'Intervention '+(index+1)+(row.label.trim()?' · '+row.label:'')}</option>)}
      </select></Field>
      <Field label="Texte à ajouter"><textarea value={leadEditor.text} rows={2} maxLength={600} onChange={event=>{setLeadError('');setLeadEditor({...leadEditor,text:event.target.value});}}/></Field>
      {leadError&&<p className="bill-report-assist-error" role="alert">{leadError}</p>}
      <div className="bill-report-draft-actions">
       <button type="button" className="bill-button bill-button-quiet" onClick={()=>{setLeadEditor(null);setLeadError('');}}>Annuler</button>
       <button type="button" className="bill-button bill-button-primary" disabled={!leadEditor.rowId||!leadEditor.text.trim()} onClick={insertLead}>Ajouter à l’intervention</button>
      </div>
     </div>:<button type="button" className="bill-button bill-button-quiet" onClick={()=>{setLeadEditor({key,rowId:'',text:lead.text});setLeadError('');}}>Modifier et affecter</button>}
    </li>;
   })}</ul>
  </section>}
  {children(renderWork)}
  {!!resultRows.length&&<div className="bill-report-assist-insert">
   <button type="button" className="bill-button bill-button-primary" disabled={running||!selected} onClick={insert}>Insérer la sélection</button>
   {insertError&&<p className="bill-report-assist-error" role="alert">{insertError}</p>}
  </div>}
 </>;
}
