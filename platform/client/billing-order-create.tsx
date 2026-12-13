import {useEffect,useRef,useState} from 'react';
import {FileCheck2,Plus,Sparkles,X,NotebookPen} from 'lucide-react';
import {minor} from '../../marches/domain.mjs';
import type {BillingContextOrder,BillingOrderInput,BillingTransport} from '../billing-contracts';
import {Field} from './billing-fields';
import {analyzeCommitmentFile} from './commitment-document-analysis';
import './billing-support.css';

export type OrderTarget={marketId:string;marketLabel:string;projectId:string;projectName:string;sharedProject:boolean};

export function OrderCreate({target,transport,onCreated,onClose}:{target:OrderTarget;transport:BillingTransport;onCreated:(order:BillingContextOrder,projectId:string)=>void;onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),fileInput=useRef<HTMLInputElement>(null),alive=useRef(true);
 const [id]=useState(()=>crypto.randomUUID());
 const [fields,setFields]=useState({reference:'',date:'',amount:'',serviceCode:'',engagement:'',otherReference:'',notes:''});
 const [file,setFile]=useState<File|null>(null),[extractedText,setExtractedText]=useState('');
 const [pending,setPending]=useState<'reading'|'saving'|null>(null);
 const [error,setError]=useState(''),[progress,setProgress]=useState(''),[warnings,setWarnings]=useState<string[]>([]);

 useEffect(()=>{
  alive.current=true;
  const element=dialog.current;
  element?.showModal();
  return ()=>{alive.current=false;element?.close();};
 },[]);

 function update(key:keyof typeof fields,value:string){setFields(previous=>({...previous,[key]:value}));}

 async function analyze(pdf:File){
  setPending('reading');setError('');setWarnings([]);setProgress('Lecture du PDF…');setExtractedText('');
  try{
   const {fields:found,reading}=await analyzeCommitmentFile(pdf,transport,{
    allowPartial:true,
    onProgress:message=>{if(alive.current)setProgress(message);},
    onWarnings:messages=>{if(alive.current)setWarnings(messages);},
    cancelled:()=>!alive.current
   });
   if(!alive.current)return;
   setExtractedText(reading.text);
   const reference=found.reference&&found.reference.length<=120?found.reference:'';
   if(found.reference&&!reference)setWarnings(messages=>[...messages,'La référence détectée dépasse 120 caractères. Vérifiez la référence à saisir.']);
   setFields(previous=>({
    ...previous,
    reference:reference||previous.reference,
    date:found.date||previous.date,
    amount:found.amountMinor==null?previous.amount:(found.amountMinor/100).toFixed(2),
    serviceCode:found.serviceCode||previous.serviceCode,
    engagement:found.engagement||previous.engagement,
    otherReference:found.otherReference||previous.otherReference
   }));
   const prefilled=reference||found.date||found.amountMinor!=null||found.serviceCode||found.engagement||found.otherReference;
   const review=reading.complete?'Analyse terminée. Vérifiez les champs avant de rattacher le bon.':'Lecture partielle. Vérifiez les champs préremplis sur le PDF.';
   setProgress(prefilled?review:'Aucun champ reconnu. Vous pouvez renseigner le bon manuellement.');
  }catch(e){if(alive.current){setError((e as Error).message);setProgress('Vous pouvez renseigner les champs manuellement.');}}
  finally{if(alive.current)setPending(null);}
 }

 function selectFile(pdf:File|null){
  setExtractedText('');setWarnings([]);setProgress('');setError('');
  if(pdf&&(!/\.pdf$/i.test(pdf.name)||pdf.size<5||pdf.size>5*1024*1024)){
   setFile(null);
   if(fileInput.current)fileInput.current.value='';
   setError('Choisissez un PDF non vide de 5 Mo maximum.');
   return;
  }
  setFile(pdf);
  if(pdf)void analyze(pdf);
  else if(fileInput.current)fileInput.current.value='';
 }

 async function save(){
  if(pending)return;
  setError('');
  try{
   const {amount,...values}=fields;
   const reference=values.reference.trim();
   if(!reference)throw new Error('Renseignez la référence du bon de commande.');
   const order:BillingOrderInput={...values,reference,id,projectId:target.projectId,amountMinor:minor(amount.trim())};
   setPending('saving');
   const created=await transport.createOrder(target.marketId,order,file,extractedText);
   if(alive.current)onCreated(created.order,created.projectId);
  }catch(e){if(alive.current)setError((e as Error).message);}
  finally{if(alive.current)setPending(null);}
 }

 return <dialog ref={dialog} className="bill-directory-dialog bill-support-dialog bill-order-create-dialog" aria-labelledby="bill-order-create-title" onCancel={e=>{e.preventDefault();if(pending!=='saving')onClose();}}>
  <header className="bill-dialog-top">
   <strong id="bill-order-create-title"><FileCheck2 size={20} aria-hidden="true"/>Ajouter un bon de commande</strong>
   <button type="button" className="bill-icon-button" aria-label="Fermer" disabled={pending==='saving'} onClick={onClose}><X size={20}/></button>
  </header>
  <form onSubmit={e=>{e.preventDefault();e.stopPropagation();void save();}}>
   <div className="bill-support-body">
    <p className="bill-support-reference">{target.marketLabel}{target.projectName&&!target.sharedProject?' · '+target.projectName:''}</p>
    <fieldset disabled={!!pending}>
     <Field label="Bon de commande (PDF)" hint="Import facultatif. PDF de 5 Mo maximum.">
      <input ref={fileInput} type="file" autoFocus accept=".pdf,application/pdf" onChange={e=>selectFile(e.currentTarget.files?.[0]??null)}/>
     </Field>
     {file&&<div className="bill-order-pdf-actions">
      <button type="button" className="bill-button bill-analyze-button" onClick={()=>void analyze(file)}><Sparkles size={16}/>Analyser le PDF</button>
      <button type="button" className="bill-icon-button" aria-label="Retirer le PDF" onClick={()=>selectFile(null)}><X size={16}/></button>
     </div>}
     {progress&&<p className="bill-order-reading" role="status">{progress}</p>}
     {!!warnings.length&&<ul className="bill-order-reading">{warnings.map((message,index)=><li key={index}>{message}</li>)}</ul>}
     <div className="bill-fields">
      <Field label="Référence du bon de commande" wide><input required maxLength={120} value={fields.reference} onChange={e=>update('reference',e.target.value)}/></Field>
      <Field label="Date de commande"><input type="date" value={fields.date} onChange={e=>update('date',e.target.value)}/></Field>
      <Field label="Montant HT (€)"><input inputMode="decimal" maxLength={20} value={fields.amount} onChange={e=>update('amount',e.target.value)}/></Field>
     </div>
     <details className="bill-extra-fields" open={fields.serviceCode||fields.engagement||fields.otherReference?true:undefined}>
      <summary><NotebookPen size={15} aria-hidden="true"/> Références complémentaires et notes</summary>
      <div className="bill-fields">
       <Field label="Service / n° de service"><input maxLength={300} value={fields.serviceCode} onChange={e=>update('serviceCode',e.target.value)}/></Field>
       <Field label="N° d’engagement"><input maxLength={300} value={fields.engagement} onChange={e=>update('engagement',e.target.value)}/></Field>
       <Field label="Autre référence" wide><input maxLength={300} value={fields.otherReference} onChange={e=>update('otherReference',e.target.value)}/></Field>
       <Field label="Notes" wide><textarea rows={2} maxLength={1500} value={fields.notes} onChange={e=>update('notes',e.target.value)}/></Field>
      </div>
     </details>
    </fieldset>
   </div>
   {error&&<p className="bill-order-create-error" role="alert">{error}</p>}
   <footer className="bill-support-actions">
    <button type="button" className="bill-button" disabled={pending==='saving'} onClick={onClose}><X size={15} aria-hidden="true"/> Annuler</button>
    <button type="submit" className="bill-button bill-button-primary" disabled={!!pending}><Plus size={17}/>{pending==='saving'?'Enregistrement…':'Ajouter et rattacher'}</button>
   </footer>
  </form>
 </dialog>;
}
