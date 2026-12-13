import {useId,useLayoutEffect,useRef,useState} from 'react';
import {ArrowLeft,ChevronRight,Cloud,Folder,Unlink,X,FolderOpen,ChevronDown,Link2,Unplug} from 'lucide-react';
import type {BillingTransport} from '../billing-contracts';
import {connectReportDrive,disconnectReportDrive,listReportDriveFolders,reportDriveStatus,setReportDriveFolder} from './billing-report-drive';
import type {ReportDriveFolder} from './billing-report-drive';

export interface ReportDriveBinding {projectKey:string;transport:BillingTransport;email:string;folder:ReportDriveFolder;}

interface Props {
 transport:BillingTransport;
 projectKey:string;
 project:string;
 disabled:boolean;
 onBinding:(binding:ReportDriveBinding|null)=>void;
}

export function ReportDriveControl({transport,projectKey,project,disabled,onBinding}:Props){
 const [email,setEmail]=useState(''),[linked,setLinked]=useState<ReportDriveFolder|null>(null);
 const [open,setOpen]=useState(false),[browsing,setBrowsing]=useState(false);
 const [path,setPath]=useState<ReportDriveFolder[]>([]),[folders,setFolders]=useState<ReportDriveFolder[]>([]);
 const [cursor,setCursor]=useState<string>(),[busy,setBusy]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState('');
 const dialog=useRef<HTMLDialogElement>(null),task=useRef<AbortController|null>(null),titleId=useId();
 const interacted=useRef(false);
 const updateBinding=useRef(onBinding);updateBinding.current=onBinding;
 function publish(account:string,folder:ReportDriveFolder|null){
  setEmail(account);setLinked(folder);
  updateBinding.current(account&&folder?{transport,projectKey,email:account,folder}:null);
 }
 useLayoutEffect(()=>{
  let active=true;interacted.current=false;task.current=null;setEmail('');setLinked(null);setOpen(false);setSaving(false);setBusy(false);
  if(projectKey)void reportDriveStatus(transport,projectKey).then(status=>{
   if(active&&!interacted.current)publish(status?.email||'',status?.folder||null);
  }).catch(()=>{});
  return ()=>{active=false;task.current?.abort();};
 },[transport,projectKey]);
 useLayoutEffect(()=>{
  if(open&&!dialog.current?.open)dialog.current?.showModal();
  else if(!open&&dialog.current?.open)dialog.current.close();
 },[open]);
 function close(){
  if(saving)return;
  task.current?.abort();task.current=null;setOpen(false);setBusy(false);setError('');
 }
 async function run(work:(signal:AbortSignal)=>Promise<void>,mutation=false){
  task.current?.abort();
  const controller=new AbortController();task.current=controller;setBusy(true);setSaving(mutation);setError('');
  try{await work(controller.signal);}
  catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'OneDrive ne répond pas. Réessayez.');}
  finally{if(!controller.signal.aborted){task.current=null;setBusy(false);setSaving(false);}}
 }
 async function children(next:ReportDriveFolder[],signal:AbortSignal,more?:string){
  const page=await listReportDriveFolders(transport,next.at(-1)?.id||null,more,AbortSignal.any([signal,AbortSignal.timeout(20000)]));
  signal.throwIfAborted();setPath(next);setCursor(page.cursor);
  setFolders(previous=>more?[...new Map([...previous,...page.folders].map(folder=>[folder.id,folder])).values()]:page.folders);
  setBrowsing(true);
 }
 function begin(){
  interacted.current=true;setOpen(true);setError('');setBrowsing(false);setPath([]);setFolders([]);setCursor(undefined);
  if(linked)return;
  void run(async signal=>{
   if(!email){
    const connected=await connectReportDrive(transport);signal.throwIfAborted();
    const status=await reportDriveStatus(transport,projectKey);signal.throwIfAborted();
    publish(status?.email||connected.email,status?.folder||null);
    if(status?.folder)return;
   }
   await children([],signal);
  });
 }
 function link(folder:ReportDriveFolder|null){
  void run(async signal=>{
   await setReportDriveFolder(transport,projectKey,folder);signal.throwIfAborted();
   publish(email,folder);setOpen(false);
  },true);
 }
 const here=path.at(-1);
 return <>
  <button type="button" className="bill-button bill-button-quiet bill-report-drive-trigger" data-linked={!!linked} disabled={disabled||!projectKey}
   title={linked?'Gérer le dossier '+linked.name:projectKey?'Choisir le dossier OneDrive de ce projet':'Renseignez le projet avant de lier un dossier OneDrive'}
   onClick={begin}><Cloud size={17} aria-hidden="true"/>{linked?'OneDrive · '+linked.name:'Lier un dossier OneDrive'}</button>
  <dialog ref={dialog} className="bill-directory-dialog bill-report-drive-dialog" aria-labelledby={titleId} onCancel={e=>{e.preventDefault();e.stopPropagation();close();}}>
   <div className="bill-dialog-top"><strong id={titleId}><Cloud size={19} aria-hidden="true"/>Dossier OneDrive du projet</strong><button type="button" className="bill-icon-button" aria-label="Fermer OneDrive" onClick={close} disabled={saving}><X size={18}/></button></div>
   <div className="bill-report-drive-body">
    <strong>{project}</strong>
    {email&&<span className="bill-report-assist-note">{email}</span>}
    {linked&&!browsing&&<p><Folder size={16} aria-hidden="true"/> {linked.name}</p>}
    <p className="bill-report-assist-note">Lier le dossier enregistre son emplacement. Les pièces utiles seront lues lors de la recherche des travaux.</p>
    {busy&&<div className="bill-report-progress"><span role="status">{saving?'Enregistrement…':'Ouverture des dossiers OneDrive…'}</span><progress aria-label="Progression OneDrive"/></div>}
    {error&&<p role="alert" className="bill-report-assist-error">{error}</p>}
    {!browsing&&!busy&&<div className="bill-report-drive-buttons">
     <button type="button" className="bill-button" onClick={()=>email?void run(signal=>children([],signal)):begin()}><FolderOpen size={15} aria-hidden="true"/> {linked?'Choisir un autre dossier':email?'Parcourir mes dossiers':'Connecter OneDrive'}</button>
     {linked&&<button type="button" className="bill-button bill-button-quiet" onClick={()=>link(null)}><Unlink size={14}/>Retirer le dossier OneDrive</button>}
    </div>}
    {browsing&&<>
     <nav aria-label="Emplacement OneDrive" className="bill-report-drive-path">{here&&<button type="button" className="bill-icon-button" disabled={busy} aria-label="Dossier parent" onClick={()=>void run(signal=>children(path.slice(0,-1),signal))}><ArrowLeft size={16}/></button>}<span>{['Mon OneDrive',...path.map(folder=>folder.name)].join(' / ')}</span></nav>
     <ul aria-label="Dossiers OneDrive" className="bill-report-drive-list">{folders.map(folder=><li key={folder.id}><button type="button" disabled={busy} onClick={()=>void run(signal=>children([...path,folder],signal))}><Folder size={16}/><span>{folder.name}</span><ChevronRight size={15}/></button></li>)}</ul>
     {!folders.length&&!cursor&&!busy&&<p className="bill-report-assist-note">Aucun sous-dossier.</p>}
     {cursor&&<button type="button" className="bill-button bill-button-quiet" disabled={busy} onClick={()=>void run(signal=>children(path,signal,cursor))}><ChevronDown size={15} aria-hidden="true"/> Afficher la suite</button>}
     {here&&<button type="button" className="bill-button bill-button-primary" disabled={busy} onClick={()=>link(here)}><Link2 size={15} aria-hidden="true"/> Lier ce dossier</button>}
    </>}
    {email&&!busy&&<button type="button" className="bill-button bill-button-quiet" onClick={()=>void run(async signal=>{await disconnectReportDrive(transport);signal.throwIfAborted();publish('',null);setOpen(false);},true)}><Unplug size={15} aria-hidden="true"/> Déconnecter OneDrive</button>}
   </div>
  </dialog>
 </>;
}
