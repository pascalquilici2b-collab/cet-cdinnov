import {ListChecks,Eye,FolderOpen} from 'lucide-react';
import type {BusinessCodeAssignmentAPI} from './billing-code-assignment-api';
import {InvoiceBusinessCodeAssignment} from './billing-code-assignment';
import {TrackingEdit} from './billing-tracking-edit';
import type {ReactNode} from 'react';
import {useEffect,useState} from 'react';
import type {BillingDocument,BillingTransport} from '../billing-contracts';
import {formatMinor} from '../billing-domain';
import {PDFPreview} from './billing-pdf-preview';
import {billingStateLabel,billingDisplayState,invoiceDueDate} from '../billing-display-state';
import {BillingStateIcon} from './billing-state-icon';
import {Help} from './billing-help';
import {billingDocumentNumber} from './billing-document-number';
import {documentBusinessCode} from './billing-business-code';

const date=(value:string)=>value?value.split('-').reverse().join('/'):'À préciser';
export function IssuedDocument({codeAssignmentApi,businessCodeLabel,record,transport,children,fallback,onDocument}:{codeAssignmentApi?:BusinessCodeAssignmentAPI;businessCodeLabel?:string;onDocument:(d:BillingDocument)=>void;record:BillingDocument;transport:BillingTransport;children:ReactNode;fallback:ReactNode}){
 const d=record.data,businessCode=documentBusinessCode(record),ready=record.status==='issued',identity=billingDocumentNumber(record)||(d.creditNote?'Avoir en préparation':d.kind==='invoice'?'Facture en préparation':'Devis · version '+(record.quote?.revision.ordinal||1));
 const [view,setView]=useState<'summary'|'document'>(ready?'document':'summary');
 useEffect(()=>{if(ready)setView('document');},[ready]);
 return <section className={'bill-issued-layout bill-issued-show-'+view} aria-label="Consultation du document">
  <div className="bill-issued-mobile-heading"><strong>{identity}</strong><span>{record.totals?formatMinor(record.totals.grossMinor):'—'}</span></div>
  <div className="bill-issued-mobile-tabs" role="group" aria-label="Affichage du document"><button type="button" aria-pressed={view==='summary'} onClick={()=>setView('summary')}><ListChecks size={15} aria-hidden="true"/> Résumé</button><button type="button" aria-pressed={view==='document'} onClick={()=>setView('document')}><Eye size={15} aria-hidden="true"/> {ready?'Document PDF':'Aperçu'}</button></div>
  <aside className="bill-document-summary">
   <div className="bill-document-identity"><span className="bill-document-state" data-status={billingDisplayState(record)}><BillingStateIcon state={billingDisplayState(record)}/>{billingStateLabel(record)}</span><p>{d.creditNote?'Avoir':d.kind==='invoice'?'Facture':'Devis'}</p><h2>{identity}</h2><h3>{record.followup?.title||d.title||'Sans objet'}</h3></div>
   {!d.creditNote&&<TrackingEdit record={record} transport={transport} onDocument={onDocument}/>}<div className="bill-document-amount"><span>{d.creditNote?'Montant de l’avoir TTC':'Total TTC'}</span><strong>{record.totals?formatMinor(record.totals.grossMinor):'—'}</strong><small>{record.totals?formatMinor(record.totals.netMinor)+' HT · '+formatMinor(record.totals.taxMinor)+' de TVA':''}</small></div>
   {d.kind==='invoice'&&children}
   {!d.creditNote&&d.kind==='invoice'&&<InvoiceBusinessCodeAssignment key={record.id} api={codeAssignmentApi} invoiceKey={"native:"+record.id} code={businessCode} label={businessCodeLabel} onAssigned={async()=>onDocument(await transport.get(record.id))}/>}
   <div className="bill-document-customer"><span>CLIENT</span><h3>{d.buyer.name}</h3><p>{d.buyer.addressLine1}<br/>{d.buyer.postalCode} {d.buyer.city}</p>{d.buyer.email&&<p>{d.buyer.email}</p>}</div>
   <dl className="bill-document-dates"><div><dt>Date du document</dt><dd>{date(d.issueDate)}</dd></div>{!d.creditNote&&<div><dt>{d.kind==='quote'?'Valable jusqu’au':'Échéance'}</dt><dd>{date(d.kind==='quote'?d.validUntil:invoiceDueDate(d.issueDate,d.dueDate))}</dd></div>}</dl>
   {(businessCode||d.references.marketReference)&&<details className="bill-document-details"><summary><FolderOpen size={15} aria-hidden="true"/> Dossier associé</summary><p>{businessCode}</p><p>{d.references.marketReference}</p></details>}
   {d.kind==='quote'&&children}
  </aside>
  {ready||d.creditNote&&!record.issuance?<PDFPreview record={record} transport={transport}/>:d.creditNote?<p className="bill-muted" role="status">{record.status==='issue_failed'?'Reprenez la finalisation pour générer le PDF de l’avoir.':'Préparation du PDF de l’avoir…'}</p>:fallback}
 </section>;
}
