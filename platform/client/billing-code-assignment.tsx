import {Tags,ChevronLeft,ChevronRight,X,RefreshCw,Check} from 'lucide-react';
import {useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {BusinessCodeAssignmentAPI,BusinessCodeAssignmentPage,BusinessCodeOption} from './billing-code-assignment-api';
import './billing-code-assignment.css';

export const businessCodeAssignedEvent='cdinnov-business-code-assigned';
const message=(error:unknown)=>error instanceof Error?error.message:'L’affectation est indisponible. Vos modifications sont conservées.';
const optionName=(option:{label?:string})=>option.label?.trim()||'Nom non renseigné';
export function businessCodeName(codes:{id:string;code:string;label?:string}[],code:string,codeId?:string){
 const matches=codeId?codes.filter(item=>item.id===codeId):codes.filter(item=>item.code.replace(/\s/g,'')===code.replace(/\s/g,''));
 return matches.length===1?matches[0].label?.trim():undefined;
}

/** Assignment changes the administrative link; finalized invoice snapshots stay untouched. */
export function InvoiceBusinessCodeAssignment({api,invoiceKey,code='',label='',saveFirst=false,disabled=false,showCurrent=true,prepare,onAssigned,onBusy}:{
 api?:BusinessCodeAssignmentAPI;invoiceKey?:string;code?:string;label?:string;saveFirst?:boolean;disabled?:boolean;showCurrent?:boolean;
 prepare?:()=>Promise<string>;onAssigned:(option:BusinessCodeOption)=>Promise<void>|void;onBusy?:(busy:boolean)=>void;
}){
 const title=useId(),searchId=useId(),group=useId();
 const searchField=useRef<HTMLInputElement>(null);
 const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null),summary=useRef<HTMLDivElement>(null);
 const [open,setOpen]=useState(false),[key,setKey]=useState(''),[query,setQuery]=useState(''),[search,setSearch]=useState(''),[offset,setOffset]=useState(0),[retry,setRetry]=useState(0);
 const [page,setPage]=useState<BusinessCodeAssignmentPage|null>(null),[selection,setSelection]=useState<BusinessCodeOption|null>(null),[assigned,setAssigned]=useState<BusinessCodeOption|null>(null);
 const [loading,setLoading]=useState(false),[preparing,setPreparing]=useState(false),[pending,setPending]=useState(false),[error,setError]=useState(''),[committed,setCommitted]=useState<BusinessCodeOption|null>(null);
 const active=useRef(true),generation=useRef(0),running=useRef(false),request=useRef<AbortController|null>(null),operation=useRef<{key:string;id:string}|null>(null);
 const callbacks=useRef({onAssigned,onBusy});callbacks.current={onAssigned,onBusy};
 useEffect(()=>{active.current=true;return()=>{active.current=false;generation.current++;request.current?.abort();};},[]);
 useEffect(()=>{if(!open)return;dialog.current?.showModal();return()=>dialog.current?.close();},[open]);
 useEffect(()=>{if(open&&key&&!preparing)searchField.current?.focus();},[open,key,preparing]);
 useEffect(()=>{const timer=setTimeout(()=>{setSearch(query.trim());setOffset(0);},200);return()=>clearTimeout(timer);},[query]);
 useEffect(()=>{
  if(!open||!key||!api)return;
  const controller=new AbortController(),ticket=++generation.current;request.current?.abort();request.current=controller;
  setLoading(true);setPage(null);setSelection(null);setError('');
  void api.search(key,search,offset,controller.signal).then(result=>{
   if(!active.current||ticket!==generation.current||controller.signal.aborted)return;
   if(result.invoice.key!==key)throw new Error('La facture reçue ne correspond pas à la demande.');
   setPage(result);
  }).catch(reason=>{if(active.current&&ticket===generation.current&&!controller.signal.aborted)setError(message(reason));})
   .finally(()=>{if(active.current&&ticket===generation.current&&!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[api,open,key,search,offset,retry]);

 function close(){
  if(running.current)return;
  generation.current++;request.current?.abort();setOpen(false);setKey('');
  requestAnimationFrame(()=>{(trigger.current||summary.current)?.focus();});
 }
 async function start(){
  if(disabled||running.current||!api)return;
  const ticket=++generation.current;
  setOpen(true);setKey('');setQuery('');setSearch('');setOffset(0);setPage(null);setSelection(null);setError('');setCommitted(null);setPreparing(true);
  try{
   const prepared=prepare?await prepare():invoiceKey;
   if(!active.current||ticket!==generation.current)return;
   if(!prepared)throw new Error('Enregistrez d’abord la facture avant de lui affecter un code affaire.');
   setKey(prepared);
  }catch(reason){if(active.current&&ticket===generation.current)setError(message(reason));}
  finally{if(active.current&&ticket===generation.current)setPreparing(false);}
 }
 async function confirm(){
  if(running.current||!api)return;
  const choice=committed||selection,invoice=page?.invoice;
  if(!choice||(!committed&&(!invoice?.canAttach||loading||query.trim()!==search)))return;
  running.current=true;setPending(true);setError('');callbacks.current.onBusy?.(true);
  const controller=new AbortController(),ticket=generation.current;request.current=controller;
  try{
   if(!committed&&invoice){
    const fingerprint=JSON.stringify([invoice.key,invoice.revision,choice.id,choice.revision]);
    if(operation.current?.key!==fingerprint)operation.current={key:fingerprint,id:crypto.randomUUID()};
    const result=await api.assign(choice.id,{id:operation.current.id,codeRevision:choice.revision,invoices:[{key:invoice.key,revision:invoice.revision}]},controller.signal);
    if(!active.current||ticket!==generation.current||controller.signal.aborted)return;
    if(!result.attached.some(row=>row.key===invoice.key)||result.code.id!==choice.id||result.code.code!==choice.code)throw new Error('La confirmation reçue ne correspond pas à l’affectation demandée. Actualisez la facture.');
    setCommitted(choice);setAssigned(choice);
    window.dispatchEvent(new Event(businessCodeAssignedEvent));
   }
   await callbacks.current.onAssigned(choice);
   if(!active.current||ticket!==generation.current)return;
   setOpen(false);setKey('');requestAnimationFrame(()=>summary.current?.focus());
  }catch(reason){if(active.current&&ticket===generation.current&&!controller.signal.aborted){setError(message(reason));if(reason&&typeof reason==='object'&&'status' in reason&&reason.status===409)setSelection(null);}}
  finally{running.current=false;callbacks.current.onBusy?.(false);if(active.current)setPending(false);}
 }
 const currentCode=code.trim()||assigned?.code||'',currentLabel=label.trim()||assigned?.label||'';
 return <div className="bill-code-assignment">
  {currentCode?(showCurrent?<div className="bill-code-current" ref={summary} tabIndex={-1}><span>Code affaire de rattachement</span><strong>{currentCode}</strong><span>{optionName({label:currentLabel})}</span></div>:null):api?<button ref={trigger} type="button" className="bill-code-button" disabled={disabled} onClick={()=>void start()}><Tags size={15} aria-hidden="true"/> {saveFirst?'Enregistrer puis affecter un code affaire':'Affecter un code affaire'}</button>:null}
  {open&&createPortal(<dialog className="bill-code-dialog" ref={dialog} aria-labelledby={title} aria-busy={loading||preparing||pending} onCancel={event=>{event.preventDefault();event.stopPropagation();close();}} onKeyDown={event=>{
   event.stopPropagation();
   if(event.key==='Escape'){event.preventDefault();close();}
   else if(event.key==='Enter'&&(event.target as HTMLElement).tagName!=='BUTTON')event.preventDefault();
  }}>
   <header><h2 id={title}>Affecter un code affaire</h2></header>
   {committed?<p role="status">Affectation enregistrée : <strong>{committed.code} — {optionName(committed)}</strong>. {error?'Actualisez la facture pour afficher le résultat.':''}</p>:<>
    <label htmlFor={searchId}>Rechercher un code ou un nom d’affaire</label>
    <input ref={searchField} id={searchId} type="search" value={query} maxLength={150} disabled={pending||preparing||!key} autoComplete="off" onChange={event=>{setQuery(event.target.value);setSelection(null);}}/>
    {(preparing||loading)&&<p role="status">{preparing?(saveFirst?'Enregistrement de la facture…':'Préparation…'):'Recherche des codes affaires…'}</p>}
    {page&&!loading&&(!page.invoice.canAttach?<p role="status">Cette facture possède déjà un code affaire{page.invoice.businessCode?' : '+page.invoice.businessCode:''}. Fermez puis actualisez la facture.</p>:<>
     <div className="bill-code-options" role="radiogroup" aria-label="Codes affaires">{page.codes.map(option=><label key={option.id} className="bill-code-option"><input type="radio" name={group} aria-label={option.code+' — '+optionName(option)} checked={selection?.id===option.id} disabled={pending} onChange={()=>setSelection(option)}/><span><strong>{option.code}</strong><span>{optionName(option)}</span></span></label>)}</div>
     {!page.codes.length&&<p role="status">Aucun code affaire trouvé.</p>}
     {page.total>page.limit&&<nav aria-label="Pages des codes affaires"><button className="bill-code-button" type="button" disabled={pending||page.offset===0} onClick={()=>setOffset(Math.max(0,page.offset-page.limit))}><ChevronLeft size={15} aria-hidden="true"/> Codes précédents</button><span>{page.offset+1}–{Math.min(page.offset+page.codes.length,page.total)} sur {page.total}</span><button className="bill-code-button" type="button" disabled={pending||page.offset+page.limit>=page.total} onClick={()=>setOffset(page.offset+page.limit)}><ChevronRight size={15} aria-hidden="true"/> Codes suivants</button></nav>}
    </>)}
    {selection&&<p className="bill-code-confirmation">La facture sera rattachée à <strong>{selection.code} — {optionName(selection)}</strong>.</p>}
   </>}
   {error&&<p className="bill-code-error" role="alert">{error}</p>}
   <footer><button type="button" className="bill-code-button" disabled={pending} onClick={close}><X size={15} aria-hidden="true"/> {committed?'Fermer':'Annuler'}</button>{error&&!committed&&!key?<button type="button" className="bill-code-button" onClick={()=>void start()}><RefreshCw size={15} aria-hidden="true"/> Réessayer</button>:error&&!committed&&key?<button type="button" className="bill-code-button" disabled={loading||pending} onClick={()=>{setSelection(null);setRetry(value=>value+1);}}><RefreshCw size={15} aria-hidden="true"/> Actualiser les codes affaires</button>:null}<button type="button" className="bill-code-button bill-code-primary" disabled={pending||(!committed&&(!selection||!page?.invoice.canAttach||loading||query.trim()!==search))} onClick={()=>void confirm()}><Check size={15} aria-hidden="true"/> {pending?'Affectation…':committed?'Actualiser la facture':'Confirmer l’affectation'}</button></footer>
  </dialog>,document.body)}
 </div>;
}
