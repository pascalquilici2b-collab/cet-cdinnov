import {showSuccess} from './action-feedback';
import {useEffect,useRef,useState} from 'react';
import {ClipboardList,Download,Eye,Pencil,RefreshCw,X} from 'lucide-react';
import type {BillingContext,BillingDraft,BillingInterventionReport,BillingTransport} from '../billing-contracts';
import {blankDocumentDetails} from '../billing-domain';
import {PDFPreview} from './billing-pdf-preview';
import {Interventions} from './billing-interventions';
import {ReportAssist} from './billing-report-assist';
import {suggestReportScope} from '../billing-report-scope';
import {PeriodSelect} from './billing-period-select';
import {Field} from './billing-fields';
import {BrandMark} from './loading';
import './billing-support.css';
export function InterventionReport({id,number,draft,context,transport,onSaved,compact}:{id:string;number:string;draft:BillingDraft;context:BillingContext|null;transport:BillingTransport;compact?:boolean;onSaved?:()=>void}){
 const [editing,setEditing]=useState(true);
 const [savedReport,setSavedReport]=useState<{id:string;version:number}|null>(null);
 const [open,setOpen]=useState(false),[report,setReport]=useState<BillingInterventionReport|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[pdf,setPDF]=useState<Blob|null>(null),[dirty,setDirty]=useState(false),[previewing,setPreviewing]=useState(false),[previewError,setPreviewError]=useState(''),[retry,setRetry]=useState(0);
 const dialog=useRef<HTMLDialogElement>(null);
 const scopeSeed=open&&editing&&report?suggestReportScope(draft,context,report):null;
 const scopeKey=scopeSeed&&report?JSON.stringify([report.periods,report.customPeriod,scopeSeed.scope]):'';
 useEffect(()=>{if(!open){dialog.current?.close();return;}dialog.current?.showModal();let active=true;setReport(null);setPDF(null);setBusy(true);setError('');setPreviewError('');transport.report(id).then(r=>{if(active){setReport(r);setSavedReport({id,version:r.version});setEditing(!r.version);setDirty(false);}}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setBusy(false);});return()=>{active=false;};},[open,id,transport]);
 const content=report?JSON.stringify({date:report.date,title:report.title,periods:report.periods,...(report.customPeriod?{customPeriod:report.customPeriod}:{}),rows:report.rows}):'';
 // Previewing does not save a report or modify the archived invoice.
 useEffect(()=>{if(!open||!content)return;let active=true;setPreviewing(true);setPreviewError('');const timer=setTimeout(()=>{(editing?transport.previewReport(id,JSON.parse(content)):transport.reportPDF(id)).then(blob=>{if(active)setPDF(blob);}).catch(e=>{if(active)setPreviewError(e.message);}).finally(()=>{if(active)setPreviewing(false);});},editing?650:0);return()=>{active=false;clearTimeout(timer);};},[open,id,content,transport,retry,editing]);
 const close=()=>{if(busy||dirty&&!window.confirm('Fermer sans enregistrer les modifications du relevé ?'))return;setOpen(false);setPDF(null);};
 const change=(patch:Partial<BillingInterventionReport>)=>{setReport(previous=>previous?{...previous,...patch}:null);setDirty(true);};
 async function save(download:boolean){if(!report||busy)return;setBusy(true);setError('');try{const {version,...data}=report,updated=dirty||!version?await transport.saveReport(id,version,data):report;setReport(updated);setSavedReport({id,version:updated.version});setDirty(false);setEditing(false);showSuccess('Relevé enregistré');onSaved?.();if(download){const blob=await transport.reportPDF(id);setPDF(blob);setPreviewError('');const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='Releve-'+number.replace(/[^A-Za-z0-9_-]/g,'-')+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 const details={...draft.details||blankDocumentDetails(),periods:report?.periods||[],customPeriod:report?.customPeriod||'',period:report?.periods[0]||'' as const,interventions:report?.rows||[]};
 const complete=!!report?.rows.length&&report.rows.every(r=>r.label.trim()&&r.description.trim()&&Number(r.days.replace(',','.'))>0);
 const saved=!!((savedReport?.id===id&&savedReport.version)||context?.interventionReports?.[id]);
 return <><button type="button" className="bill-button bill-report-button" data-saved={saved} title={saved?'Voir le relevé d’intervention':'Générer le relevé d’intervention'} aria-label={(saved?'Voir le relevé ':'Générer le relevé ')+number} onClick={()=>setOpen(true)}>{saved?<Eye size={17}/>:<ClipboardList size={17}/>} {compact?'Relevé':saved?'Voir le relevé':'Générer le relevé'}</button>
 <dialog ref={dialog} className="bill-directory-dialog bill-support-dialog bill-report-dialog" aria-label="Relevé d’intervention" onCancel={e=>{e.preventDefault();close();}}><div className="bill-dialog-top"><strong><ClipboardList size={20}/>Relevé d’intervention</strong><button type="button" aria-label="Fermer le relevé" onClick={close} disabled={busy}><X size={20}/></button></div>
 {error&&<p className="bill-report-error" role="alert">{error}</p>}<div className="bill-report-layout" data-editing={editing}><div className="bill-support-body bill-report-fields" hidden={!editing}><p className="bill-support-reference">Relatif à la facture {number}</p>{busy&&!report?<BrandMark/>:report&&<>
 <fieldset disabled={busy} className="bill-fields"><Field label="Date du relevé"><input type="date" value={report.date} onChange={e=>change({date:e.target.value})}/></Field><Field label="Période concernée"><PeriodSelect label="Période du relevé" value={details} onChange={periods=>change({periods})} onCustomChange={customPeriod=>change({customPeriod})}/></Field><Field label="Objet du relevé" wide><input value={report.title} maxLength={300} onChange={e=>change({title:e.target.value})}/></Field></fieldset>
 {scopeSeed&&<fieldset disabled={busy}><ReportAssist key={id} rows={report.rows} seed={scopeSeed} scopeKey={scopeKey} driveProject={{market:draft.references.marketId||draft.references.marketReference||'',client:draft.clientId||draft.buyer.name,id:draft.references.projectId||''}} transport={transport} onRows={rows=>change({rows})}>
  <Interventions draft={{...draft,details}} context={context} reportOnly onChange={p=>change({rows:p.details!.interventions})}/>
 </ReportAssist></fieldset>}
 </>}
 </div><div className="bill-report-preview-pane" aria-label="Aperçu du relevé d’intervention" aria-busy={previewing}>
 {previewError?<div className="bill-report-preview-message" role="alert"><p>{previewError}</p><button type="button" className="bill-button" onClick={()=>setRetry(n=>n+1)}><RefreshCw size={16}/>Réessayer l’aperçu</button></div>:pdf?<PDFPreview record={null} file={pdf}/>:<div className="bill-report-preview-message" role="status"><BrandMark/><span>Préparation de l’aperçu…</span></div>}
 {previewing&&pdf&&<span className="bill-report-updating" role="status"><Eye size={14}/>Actualisation…</span>}
 </div></div><div className="bill-support-actions">{editing?<button type="button" className="bill-button" disabled={busy||!complete} onClick={()=>void save(false)}><Eye size={17}/>Enregistrer et voir le relevé</button>:<button type="button" className="bill-button" disabled={busy||!report} onClick={()=>setEditing(true)}><Pencil size={17}/>Modifier le relevé</button>}<button type="button" className="bill-button bill-button-primary" disabled={busy||!complete} onClick={()=>void save(true)}><Download size={17}/>{busy?'Préparation…':'Télécharger le relevé'}</button></div></dialog></>;
}
