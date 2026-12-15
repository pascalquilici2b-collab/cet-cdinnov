import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {Check,FolderPlus,Info,Sparkles,X,FolderMinus,SlidersHorizontal,CalendarDays,CircleStop,Mail,Search,Plus} from 'lucide-react';
import type {BillingIntervention,BillingTransport} from '../billing-contracts';
import type {ReportDraftLead,ReportSearchScope,ReportSource} from '../billing-report-assist';
import {reportActivityLimit,reportRowLimit} from '../billing-report-assist';
import {reportLeadCovered} from '../billing-report-leads';
import {reportActivityKey} from '../billing-report-proof';
import {normalizeReportIdentity,reportDateValid,suggestReportScope,validateReportSearchScope} from '../billing-report-scope';
import {connectReportOutlook,disconnectReportOutlook,reportOutlookConnection,searchReportOutlook} from './billing-report-outlook';
import type {ReportOutlookProgress} from './billing-report-outlook';
import {shortlistReportFiles} from './billing-report-shortlist';
import {loadReportFolder,reportFolderSources} from './billing-report-local';
import type {ReportLocalDocument} from './billing-report-local';
import {analyzeReportRows,reportRequestTimedOut} from './billing-report-batch';
import {Field} from './billing-fields';
import {OutlookIcon} from './outlook-icon';
import {searchReportDrive} from './billing-report-drive';
import {ReportDriveControl} from './billing-report-drive-control';
import type {ReportDriveBinding} from './billing-report-drive-control';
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
const projectEvidenceLabels={folder:'Dossier Outlook associé',attachment:'Pièce jointe associée',conversation:'Conversation liée au projet',correspondents:'Correspondants habituels du projet'};

function SourceTip({sources,index,driveFolder}:{sources:ReportSource[];index:number;driveFolder?:string}){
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
    return <span key={source.id}>{[source.kind==='file'?source.title:'',source.id.startsWith('drive:')&&driveFolder?'OneDrive · '+driveFolder:'',source.sender,date,!source.id.startsWith('drive:')&&source.projectEvidence&&projectEvidenceLabels[source.projectEvidence.kind]].filter(Boolean).join(' · ')}</span>;
   })}
  </span>
 </span>;
}

type ScopeSeed=ReturnType<typeof suggestReportScope>;
type Progress={label:string;completed?:number;total?:number};
type Proposal=ReportDraftLead&{key:string;rowId?:string;confirmed?:boolean;grounded:boolean};
type ProposalEditor={key:string;rowId:string;text:string};
const workLineKey=reportActivityKey;

/** A delayed document can complete an earlier email that explicitly named
 * this deliverable. Only bring back that evidence, not the whole Outlook pool. */
function supportingMail(files:ReportSource[],previous:ReportSource[],scope:ReportSearchScope){
 const projectWords=new Set([scope.project,...scope.terms].flatMap(term=>normalizeReportIdentity(term).split(' ')));
 const generic=new Set('compte rendu comptes rendus financier financiers comité pilotage technique dossier administratif rapport partenaire projet document version final finale réunion relevé pièces justificatives transmission'.normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(' '));
 const filenames=new Set(files.filter(source=>source.kind==='file').map(source=>normalizeReportIdentity(source.title)));
 const names=[...filenames].map(name=>name.replace(/ (?:pdf|docx|xlsx|csv|txt)$/,'')).filter(name=>{
  const words=name.split(' ');
  return name.length>=5&&words.some(word=>/\d/.test(word)||word.length>=3&&!generic.has(word)&&!projectWords.has(word));
 });
 return previous.filter(source=>{
  if(source.kind!=='mail')return false;
  if(source.fileHints?.some(name=>filenames.has(normalizeReportIdentity(name))))return true;
  if(!names.length)return false;
  const mail=' '+normalizeReportIdentity(source.title+' '+source.text)+' ';
  return names.some(name=>mail.includes(' '+name+' '));
 }).slice(0,4);
}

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

export function ReportAssist({rows,seed,scopeKey,driveProject,transport,onRows,children}:{
 rows:BillingIntervention[];seed:ScopeSeed;scopeKey:string;transport:BillingTransport;onRows:(rows:BillingIntervention[])=>void;
 driveProject?:{market:string;client:string;id:string};children:ReactNode;
}){
 const mailbox=useReportMailbox(transport);
 const [scope,setScope]=useState(seed.scope),[panel,setPanel]=useState(false);
 const [documents,setDocuments]=useState<ReportLocalDocument[]>([]),[folderProgress,setFolderProgress]=useState<Progress|null>(null);
 const [folderNotice,setFolderNotice]=useState(''),[folderWarnings,setFolderWarnings]=useState<string[]>([]);
 const [sources,setSources]=useState<ReportSource[]>([]),[proposals,setProposals]=useState<Proposal[]>([]);
 const [editor,setEditor]=useState<ProposalEditor|null>(null);
 const [driveBinding,setDriveBinding]=useState<ReportDriveBinding|null>(null),[driveRevision,setDriveRevision]=useState(0),[driveProgress,setDriveProgress]=useState<Progress|null>(null);
 const [driveWarning,setDriveWarning]=useState('');
 const reviewed=useRef(new Set<string>()),currentRows=useRef(rows);currentRows.current=rows;
 const projectName=normalizeReportIdentity(scope.project);
 const linkedProject=driveProject?.id&&projectName===normalizeReportIdentity(seed.scope.project)?driveProject.id:'';
 const driveKey=!projectName?'':linkedProject?'project/'+linkedProject:JSON.stringify([driveProject?.market||'',driveProject?.client||'',projectName]);
 const linkedDrive=driveBinding?.projectKey===driveKey&&driveBinding.transport===transport?driveBinding:null;
 const [proposalError,setProposalError]=useState<{key:string;message:string}|null>(null);
 const [progress,setProgress]=useState<Progress|null>(null),[running,setRunning]=useState(false);
 const [notice,setNotice]=useState(''),[error,setError]=useState(''),[searchWarnings,setSearchWarnings]=useState<string[]>([]);
 const input=useRef<HTMLInputElement>(null),operation=useRef<AbortController|null>(null),folderOperation=useRef<AbortController|null>(null);
 const proposalList=useRef<HTMLUListElement>(null),searchButton=useRef<HTMLButtonElement>(null);
 const panelId=useId(),proposalId=useId(),rowKey=JSON.stringify(rows.map(row=>[row.id,row.label]));

 function clearAnalysis(resetReviewed=true){
  if(resetReviewed)reviewed.current.clear();
  operation.current?.abort();operation.current=null;
  setRunning(false);setProgress(null);setDriveProgress(null);setDriveWarning('');setProposals([]);setSources([]);setError('');setNotice('');setSearchWarnings([]);
  setEditor(null);setProposalError(null);
 }

 useLayoutEffect(()=>{setScope(seed.scope);},[scopeKey]);
 useLayoutEffect(()=>{clearAnalysis();},[scopeKey,rowKey,driveKey,mailbox.account?.email,transport]);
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
  const files=shortlistReportFiles(selected,scope);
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
  setRunning(false);setProgress(null);setDriveProgress(null);setNotice('Analyse arrêtée.'+(proposals.length?' Les propositions déjà reçues restent disponibles.':''));
 }

 async function search(){
  if(operation.current||folderOperation.current||mailbox.busy)return;
  clearAnalysis(false);
  const labelled=rows.filter(row=>row.label.trim());
  if(!labelled.length){setError('Renseignez l’intitulé d’au moins une intervention avant de lancer l’analyse.');return;}
  if(!mailbox.account&&!documents.length&&!linkedDrive){setError('Connectez Outlook, liez un dossier OneDrive ou ajoutez un dossier local pour rechercher les travaux de la période.');return;}
  let target:ReportSearchScope;
  try{target=validateReportSearchScope(scope);}catch(e){
   setPanel(true);setError(message(e,'Vérifiez le projet et les dates de recherche.'));return;
  }
  const controller=new AbortController(),{signal}=controller;
  operation.current=controller;setRunning(true);setProgress({label:mailbox.account?'Préparation de la recherche Outlook…':'Recherche des pièces du projet…'});
  const issues:string[]=[],warnings:string[]=[],driveIssues:string[]=[];
  const submitted=new Set<string>(),locallyReviewed=new Set<string>();
  const pool=new Map<string,ReportSource>(),items=new Map<string,Proposal>(),ambiguous=new Set<string>();
  const excerpts=new Map<string,ReportSource>();
  const provenance=new Map<string,Set<string>>();
  let recovered=false,screened=0,successfulBatches=0,batchErrors=0;

  const limits=new Map(labelled.map(row=>[row.id,reportRowLimit(row.days)]));
  const totalLimit=reportActivityLimit(labelled);
  function visibleItems(){
   const inserted=new Set(currentRows.current.flatMap(row=>row.description.split('\n').map(workLineKey)));
   const remaining=new Map(limits);
   const grounded=[...items.values()].filter(item=>item.grounded);
   const priority=(item:Proposal)=>item.rowId?2:item.grounded?1:0;
   return [...items.values()].filter(item=>!reviewed.current.has(item.key)&&!inserted.has(item.key))
    .sort((a,b)=>priority(b)-priority(a)).filter(item=>{
     if(!item.grounded)return !grounded.some(proof=>reportLeadCovered(item,{...proof,confirmed:!!proof.confirmed}));
     if(!item.rowId)return true;
     const slots=remaining.get(item.rowId)||0;
     remaining.set(item.rowId,slots-1);
     return slots>0;
    }).slice(0,totalLimit).map(item=>({
    ...item,sourceIds:[...new Set(item.sourceIds.flatMap(id=>[id,...(provenance.get(id)||[])]))]
   }));
  }
  function collect(item:ReportDraftLead,rowId?:string,confirmed?:boolean,grounded=!!rowId){
   const key=workLineKey(item.text),prior=items.get(key);
   if(!key)return;
   if(prior?.rowId&&rowId&&prior.rowId!==rowId)ambiguous.add(key);
   items.set(key,{
    text:prior?.text||item.text,key,grounded:grounded||!!prior?.grounded,
    rowId:ambiguous.has(key)?undefined:prior?.rowId||rowId,
    confirmed:prior?.rowId&&rowId?prior.confirmed&&confirmed:rowId?confirmed:prior?.confirmed,
    sourceIds:[...new Set([...(prior?.sourceIds||[]),...item.sourceIds])]
   });
  }
  async function analyze(matching:ReportSource[]){
   signal.throwIfAborted();
   const previous=[...pool.values()],fresh:ReportSource[]=[];
   for(const source of matching){
    if(pool.has(source.id))continue;
    pool.set(source.id,source);
    // Keep distinct email directions and projects. Only identical text, date
    // and normalized title can share an extraction across attached/cloud files.
    const key=JSON.stringify([source.kind,source.date,source.direction,normalizeReportIdentity(source.title),source.text,source.projectEvidence?.reference]);
    const existing=excerpts.get(key);
    if(existing){
     const ids=provenance.get(existing.id)||new Set<string>();ids.add(source.id);provenance.set(existing.id,ids);
    }else{excerpts.set(key,source);fresh.push(source);}
   }
   setSources([...pool.values()]);setProposals(visibleItems());
   if(!fresh.length)return;
   await analyzeReportRows({
    rows:labelled,scope:target,sources:[...fresh,...supportingMail(fresh,previous,target)],transport,signal,
    onProgress:(completed,total)=>{if(!signal.aborted)setProgress({label:'Analyse des travaux du semestre · '+completed+' sur '+total,completed,total});},
    onAnalysis:({sourceIds,localSourceIds,diagnostics,leads,groundedCount=0})=>{
     if(signal.aborted)return;
     successfulBatches++;
     for(const id of sourceIds)submitted.add(id);
     for(const id of localSourceIds||[])locallyReviewed.add(id);
     screened+=diagnostics?.sources??sourceIds.length;
     if(diagnostics?.mode==='evidence'&&diagnostics.evidenceAccepted>0)recovered=true;
     leads?.forEach((item,index)=>collect(item,undefined,undefined,index<groundedCount));
     setProposals(visibleItems());
    },
    onResult:(id,suggestions)=>{
     if(signal.aborted)return;
     for(const item of suggestions)collect(item,id,item.confirmed);
     setProposals(visibleItems());
    },
    onError:(_id,issue)=>{batchErrors++;issues.push(issue);}
   });
  }
  type SourceRead={name:'outlook'|'local'|'drive';sources:ReportSource[];error?:unknown;};
  const read=(name:SourceRead['name'],work:Promise<ReportSource[]>):Promise<SourceRead>=>work.then(sources=>({name,sources}),error=>({name,sources:[],error}));
  try{
   const mailboxRead=mailbox.account?read('outlook',searchReportOutlook(transport,target,signal,update=>{
    if(!signal.aborted&&update.phase!=='complete')setProgress(outlookProgress(update));
   },warning=>warnings.push(warning))):undefined;
   const pending=mailboxRead?[mailboxRead]:[];
   if(documents.length)pending.push(read('local',reportFolderSources(documents,target,signal)));
   let cloud:SourceRead|undefined;
   async function readDrive(){
    const mail=mailboxRead?await mailboxRead:undefined;
    signal.throwIfAborted();
    if((mail?.error as {code?:string})?.code==='REPORT_SESSION_CHANGED')throw mail?.error;
    const hints=[...new Set((mail?.sources||[]).flatMap(source=>source.fileHints||[]))];
    return searchReportDrive(transport,driveKey,target,signal,p=>{
     if(!signal.aborted)setDriveProgress(p.phase==='metadata'?{label:'Recherche OneDrive · '+p.files+' fichiers repérés'}:
      {label:'Lecture ciblée OneDrive · '+p.read+' sur '+(p.total??p.files),completed:p.read,total:p.total??p.files});
    },warning=>driveIssues.push(warning),hints);
   }
   const cloudRead=linkedDrive?read('drive',readDrive()).then(value=>{cloud=value;return value;}):undefined;
   function ready(reads:SourceRead[]){
    const matching:ReportSource[]=[];
    for(const result of reads){
     if(!result.error){matching.push(...result.sources);continue;}
     if((result.error as {code?:string})?.code==='REPORT_SESSION_CHANGED')throw result.error;
     if(result.name==='drive')driveIssues.push(message(result.error,'La lecture ciblée de OneDrive n’a pas abouti.'));
     else if(result.name==='outlook'&&reportRequestTimedOut(result.error))issues.push('La lecture Outlook a dépassé son délai avant de pouvoir restituer les sources. Vous pouvez relancer la recherche.');
     else issues.push(message(result.error,'Une source n’a pas pu être lue.'));
    }
    return matching;
   }
   const first=await Promise.all(pending);signal.throwIfAborted();
   // Fast document searches join the first batch. Longer reads run beside
   // the semester analysis and cannot delay its Outlook proposals.
   const included=cloud;
   if(included){first.push(included);setDriveProgress(null);}
   await analyze(ready(first));signal.throwIfAborted();
   if(cloudRead&&!included){
    setProgress({label:'Recherche des éléments complémentaires dans OneDrive…'});
    const additional=await cloudRead;signal.throwIfAborted();setDriveProgress(null);
    await analyze(ready([additional]));signal.throwIfAborted();
   }
   if(!pool.size){
    if(!issues.length)setNotice(warnings.some(warning=>warning.startsWith('La durée maximale'))
     ?'La recherche a atteint son délai avant de trouver un extrait exploitable pour '+target.project+'. Vous pouvez la relancer.'
     :'Aucune source trouvée pour '+target.project+' sur cette période.');
    return;
   }
   const matching=[...pool.values()];
   const emails=matching.filter(source=>source.kind==='mail').length;
   const files=matching.filter(source=>source.kind==='file'&&!source.id.startsWith('drive:'));
   const excerpts=files.filter(source=>!source.projectEvidence).length,attachments=files.length-excerpts;
   const cloudFiles=matching.filter(source=>source.id.startsWith('drive:')).length;
   const found=[emails&&(emails===1?'1 e-mail trouvé':emails+' e-mails trouvés'),excerpts&&(excerpts===1?'1 extrait du dossier trouvé':excerpts+' extraits du dossier trouvés'),
    attachments&&(attachments===1?'1 extrait de pièce jointe trouvé':attachments+' extraits de pièces jointes trouvés'),cloudFiles&&(cloudFiles===1?'1 extrait OneDrive':cloudFiles+' extraits OneDrive')].filter(Boolean).join(' · ');
   if(batchErrors&&!successfulBatches){setNotice(found+'.');return;}
   const transmitted=submitted.size===1?'1 extrait transmis à l’analyse.':submitted.size?submitted.size+' extraits transmis à l’analyse.':locallyReviewed.size?'':'Aucun extrait transmis à l’analyse.';
   const localSummary=locallyReviewed.size?'L’analyse IA a dépassé son délai. '+(locallyReviewed.size===1?'1 extrait examiné localement.':locallyReviewed.size+' extraits examinés localement.'):'';
   const emptyReason=locallyReviewed.size?'Aucune piste exploitable dans les extraits examinés.':!submitted.size?'Aucun extrait exploitable n’a été sélectionné.':!screened?'Les extraits transmis ont été écartés avant l’analyse.':'Les extraits examinés n’ont pas permis d’établir un travail effectué.';
   const count=visibleItems().length;
   const summary=count?(count===1?'1 proposition à valider.':count+' propositions à valider.'):items.size?'Toutes les propositions ont déjà été examinées.':'Aucune proposition retenue pour '+target.project+'. '+emptyReason;
   const missing=rows.length-labelled.length;
   const skipped=missing===1?' 1 intervention sans intitulé ignorée.':missing?' '+missing+' interventions sans intitulé ignorées.':'';
   setNotice([found+'.',transmitted,localSummary,summary].filter(Boolean).join(' ')+(recovered?' Travaux repérés directement dans les extraits.':'')+skipped);
  }catch(e){
   if(!signal.aborted){
    if((e as {code?:string})?.code==='REPORT_SESSION_CHANGED'){
     clearAnalysis();setDriveBinding(null);setDriveRevision(value=>value+1);setError('Le compte Microsoft a changé. Reconnectez votre compte pour reprendre la recherche.');return;
    }
    issues.push(message(e,'L’analyse a été interrompue.'));
    setNotice(items.size?'Les propositions déjà reçues restent disponibles.':'');
   }
  }finally{
   if(!signal.aborted){
    controller.abort();operation.current=null;setRunning(false);setProgress(null);setDriveProgress(null);setDriveWarning([...new Set(driveIssues)].join(' '));
    setError([...new Set(issues)].join(' '));setSearchWarnings([...new Set(warnings)]);
   }
  }
 }

 function removeProposal(proposal:Proposal,decision:'accept'|'reject'){
  const {key}=proposal;
  reviewed.current.add(key);
  const index=proposals.findIndex(item=>item.key===key);
  const list=proposalList.current;
  if(list?.children[index]?.contains(document.activeElement)){
   const sibling=list.children[index+1]||list.children[index-1];
   const next=sibling?.querySelector<HTMLButtonElement>('.bill-report-proposal-'+decision+':enabled')||searchButton.current;
   next?.focus({preventScroll:true});
  }
  setProposals(previous=>previous.filter(item=>item.key!==key));
  setEditor(previous=>previous?.key===key?null:previous);
  setProposalError(previous=>previous?.key===key?null:previous);
 }

 function insert(proposal:Proposal,rowId:string,value:string){
  const index=rows.findIndex(row=>row.id===rowId),text=value.trim().replace(/^\s*[•-]\s*/,'').trim();
  if(index<0||!text)return;
  const row=rows[index],existing=row.description.trimEnd();
  if(existing.split('\n').some(line=>workLineKey(line)===workLineKey(text))){setProposalError({key:proposal.key,message:'Ce texte figure déjà dans l’intervention choisie.'});return;}
  const description=[existing,'• '+text].filter(Boolean).join('\n');
  if(description.length>4000){setProposalError({key:proposal.key,message:'Le texte dépasse les 4 000 caractères autorisés pour cette intervention.'});return;}
  onRows(rows.map((item,position)=>position===index?{...item,description}:item));
  removeProposal(proposal,'accept');setNotice('Proposition ajoutée à l’intervention '+(index+1)+'.');
 }

 function interventionLabel(row:BillingIntervention,index:number){
  return 'Intervention '+(index+1)+(row.label.trim()?' · '+row.label:'');
 }

 const folderBusy=!!folderProgress;
 return <>
  <section className="bill-report-assist" aria-label="Assistance du relevé">
   <div className="bill-report-assist-tools">
    <button type="button" className="bill-button bill-report-outlook" data-connected={!!mailbox.account} disabled={mailbox.busy||running} title={mailbox.account?'Reconnecter Outlook':undefined} onClick={()=>void changeMailbox()}>
     <OutlookIcon size={20}/>{mailbox.account?'Outlook connecté':'Connecter Outlook'}
    </button>
    <ReportDriveControl key={JSON.stringify([driveKey,driveRevision])} projectKey={driveKey} project={scope.project} transport={transport} disabled={running||folderBusy}
     onBinding={binding=>{
      if(linkedDrive&&(binding?.email!==linkedDrive.email||binding?.folder.id!==linkedDrive.folder.id))clearAnalysis();
      setDriveBinding(binding);
     }}/>
    <button ref={searchButton} type="button" className="bill-button bill-report-ai" disabled={running||folderBusy||mailbox.busy} onClick={()=>void search()}>
     <Sparkles size={15} aria-hidden="true"/>Faire remplir par l’IA
    </button>
    <input ref={input} hidden type="file" multiple {...{webkitdirectory:''}} onChange={event=>{void chooseFiles(event.currentTarget.files);event.currentTarget.value='';}}/>
   </div>
   {mailbox.account&&<div className="bill-report-mailbox"><span>{mailbox.account.email}</span><button type="button" className="bill-icon-button" aria-label="Déconnecter Outlook" disabled={running||mailbox.busy} onClick={()=>void changeMailbox(true)}><X size={14} aria-hidden="true"/></button></div>}
   {folderProgress&&<div className="bill-report-progress-row">
    <ProgressLine name="Chargement du dossier" progress={folderProgress}/>
    <button type="button" className="bill-button bill-button-quiet" onClick={cancelFolder}><X size={15} aria-hidden="true"/> Annuler le chargement</button>
   </div>}
   {folderNotice&&<div className="bill-report-assist-note bill-report-folder-note">
    <span role="status">{folderNotice}</span>
    {!!documents.length&&<button type="button" className="bill-button bill-button-quiet" disabled={running} onClick={()=>{
     clearAnalysis();setDocuments([]);setFolderNotice('');setFolderWarnings([]);
    }}><FolderMinus size={15} aria-hidden="true"/> Retirer le dossier</button>}
   </div>}
   {!!folderWarnings.length&&<p className="bill-report-assist-note" role="status">{folderWarnings.slice(0,3).join(' ')}{folderWarnings.length>3&&' Autres avertissements · '+(folderWarnings.length-3)}</p>}
   <div className="bill-report-assist-perimeter">
    <button type="button" className="bill-button bill-button-quiet" aria-expanded={panel} aria-controls={panelId} onClick={()=>setPanel(!panel)}><SlidersHorizontal size={15} aria-hidden="true"/> Périmètre de la recherche</button>
    {!panel&&scope.project&&reportDateValid(scope.start)&&reportDateValid(scope.end)&&<span>{scope.project} · {shortDay.format(new Date(scope.start+'T00:00:00Z'))} – {shortDay.format(new Date(scope.end+'T00:00:00Z'))}</span>}
   </div>
   <div id={panelId} hidden={!panel} className="bill-report-assist-panel">
    <fieldset disabled={running} className="bill-report-assist-scope">
     <Field label="Projet à rechercher" wide><input value={scope.project} maxLength={300} onChange={e=>changeScope({project:e.target.value,terms:e.target.value===seed.scope.project?seed.scope.terms:[]})}/></Field>
     <Field label="Début de recherche"><input type="date" value={scope.start} onChange={e=>changeScope({start:e.target.value})}/></Field>
     <Field label="Fin de recherche"><input type="date" value={scope.end} onChange={e=>changeScope({end:e.target.value})}/></Field>
     {!!seed.warnings.length&&(!scope.start||!scope.end)&&<p className="bill-wide bill-report-assist-note">{seed.warnings.join(' ')}</p>}
     {seed.ranges.length>1&&<div className="bill-wide bill-report-assist-ranges">
      {seed.ranges.map(range=><button type="button" className="bill-button bill-button-quiet" key={range.start} onClick={()=>changeScope(range)}><CalendarDays size={15} aria-hidden="true"/>
       {shortDay.format(new Date(range.start+'T00:00:00Z'))} – {shortDay.format(new Date(range.end+'T00:00:00Z'))}
      </button>)}
     </div>}
    </fieldset>
    <button type="button" className="bill-button bill-button-quiet" disabled={running||folderBusy} onClick={()=>input.current?.click()}>
     <FolderPlus size={15} aria-hidden="true"/>Ajouter un dossier
    </button>
   </div>
   {progress&&<div className="bill-report-progress-row">
    <ProgressLine name="Progression de l’analyse" progress={progress}/>
    {running&&<button type="button" className="bill-button bill-button-quiet" onClick={stopAnalysis}><CircleStop size={15} aria-hidden="true"/> Arrêter l’analyse</button>}
   </div>}
   {driveProgress&&<ProgressLine name="Lecture OneDrive" progress={driveProgress}/>}
   {driveWarning&&<p className="bill-report-assist-note" role="status">{driveWarning}</p>}
   {error&&<p className="bill-report-assist-error" role="alert">{error}</p>}
   {notice&&<p className="bill-report-assist-note" role="status">{notice}</p>}
   {!!searchWarnings.length&&<div className="bill-report-assist-note">
    {searchWarnings.some(warning=>!warning.startsWith('Recherche ciblée'))&&<p role="status">Lecture Outlook partielle.</p>}
    <details className="bill-report-assist-details">
     <summary><Mail size={15} aria-hidden="true"/> Détails de la recherche Outlook</summary>
     <ul>{searchWarnings.map(warning=><li key={warning}>{warning}</li>)}</ul>
    </details>
   </div>}
   {!running&&!!sources.length&&<details className="bill-report-assist-details bill-report-assist-note">
    <summary><Search size={15} aria-hidden="true"/> Voir les sources repérées</summary>
    <ul className="bill-report-found-sources">{sources.map(source=><li key={source.id}>
     <span>{source.title}</span><time dateTime={source.date}>{shortDay.format(new Date(source.date+'T00:00:00Z'))}</time>
    </li>)}</ul>
   </details>}
  </section>
  {!!proposals.length&&<section aria-label="Propositions de travaux" className="bill-report-proposals">
   <strong>Propositions de travaux</strong>
   <ul ref={proposalList} className="bill-report-proposal-list">{proposals.map((proposal,index)=>{
    const editing=editor?.key===proposal.key?editor:null;
    const rowIndex=rows.findIndex(row=>row.id===proposal.rowId);
    const textId=proposalId+'-text-'+index;
    return <li key={proposal.key} className="bill-report-proposal">
     <div className="bill-report-proposal-content" id={textId}>
      <span>{proposal.text}</span>
      <small>{rowIndex<0?'Piste à affecter':interventionLabel(rows[rowIndex],rowIndex)}{rowIndex>=0&&!proposal.confirmed?' · À confirmer':''}</small>
     </div>
     <div className="bill-report-proposal-actions">
      <SourceTip sources={sources.filter(source=>proposal.sourceIds.includes(source.id))} index={index} driveFolder={linkedDrive?.folder.name}/>
      <button type="button" className="bill-icon-button bill-report-proposal-accept" aria-label="Valider" aria-describedby={textId} title="Valider" disabled={!!editing} onClick={()=>{
       if(proposal.rowId)insert(proposal,proposal.rowId,proposal.text);
       else {setEditor({key:proposal.key,rowId:'',text:proposal.text});setProposalError(null);}
      }}><Check size={17} strokeWidth={2.5} aria-hidden="true"/></button>
      <button type="button" className="bill-icon-button bill-report-proposal-reject" aria-label="Refuser" aria-describedby={textId} title="Refuser" onClick={()=>{removeProposal(proposal,'reject');setNotice('Proposition refusée.');}}><X size={16} strokeWidth={2.5} aria-hidden="true"/></button>
     </div>
     {editing&&<div className="bill-report-draft-editor">
      <Field label="Intervention à renseigner"><select autoFocus value={editing.rowId} onChange={event=>{setProposalError(null);setEditor({...editing,rowId:event.target.value});}}>
       <option value="">Choisir une intervention</option>
       {rows.map((row,position)=><option key={row.id} value={row.id}>{interventionLabel(row,position)}</option>)}
      </select></Field>
      <Field label="Texte à ajouter"><textarea value={editing.text} rows={2} maxLength={600} onChange={event=>{setProposalError(null);setEditor({...editing,text:event.target.value});}}/></Field>
      <div className="bill-report-draft-actions">
       <button type="button" className="bill-button bill-button-quiet" onClick={()=>{setEditor(null);setProposalError(null);}}><X size={15} aria-hidden="true"/> Annuler</button>
       <button type="button" className="bill-button bill-button-primary" disabled={!editing.rowId||!workLineKey(editing.text)} onClick={()=>insert(proposal,editing.rowId,editing.text)}><Plus size={15} aria-hidden="true"/> Ajouter à l’intervention</button>
      </div>
     </div>}
     {proposalError?.key===proposal.key&&<p className="bill-report-proposal-error bill-report-assist-error" role="alert">{proposalError.message}</p>}
    </li>;
   })}</ul>
  </section>}
  {children}
 </>;
}
