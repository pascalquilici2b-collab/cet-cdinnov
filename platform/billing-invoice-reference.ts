import type {Database} from './contracts';
import type {BillingDocument,BillingRegularizationReference} from './billing-contracts';
import {chronologicalInvoiceNumberPlan} from './billing-invoice-quote-number';
import {selectedSeries} from './billing-invoice-regularization';
import {invoiceQuoteIdSQL} from './billing-invoice-regularization-schema.mjs';
import {invoiceReservationJSON} from './billing-invoice-finalization-number-schema.mjs';
import {knownReferenceSQL} from './billing-invoice-reference-schema.mjs';
const fail=(status:number,message:string):never=>{throw Object.assign(Error(message),{status});};
type Plan={documentVersion:number;quoteNumber:string;invoiceNumber:string;blockedReason?:string;reservationAction?:'preserve'|'release';seriesId?:string;baseSeriesId?:string;sequence?:number};
async function planReference(db:Database,record:BillingDocument):Promise<Plan>{
 const quoteNumber=record.data.references.quoteNumber||'',out:Plan={documentVersion:record.version,quoteNumber,invoiceNumber:''};
 const blocked=(message:string)=>({...out,blockedReason:message});
 if(record.data.kind!=='invoice'||record.issuance)return blocked('La régularisation concerne une facture encore en brouillon.');
 if(record.regularization)return blocked('Ce brouillon possède déjà une régularisation confirmée.');
 if(!await db.prepare('SELECT 1 FROM billing_draft_numbers WHERE document_id=?').bind(record.id).first())return blocked('La régularisation est réservée aux anciens brouillons possédant une réservation de numéro.');
 if(!quoteNumber)return blocked('Renseignez puis enregistrez la référence du devis dans « Affaire, marché et références ».');
 if((await db.prepare(`SELECT ${invoiceQuoteIdSQL('?')} quote_id`).bind(record.id).first<{quote_id:string|null}>())?.quote_id)return blocked('Cette facture possède déjà un devis d’origine. Utilisez la régularisation en rattachant le devis correspondant.');
 if((await db.prepare(`SELECT ${knownReferenceSQL('?')} present`).bind(quoteNumber,quoteNumber,quoteNumber,quoteNumber).first<{present:number}>())?.present)return blocked('Ce devis existe déjà dans le logiciel. Utilisez la régularisation en rattachant le devis correspondant.');
 const base=await selectedSeries(db,record.data);if(!base)return blocked('Configurez la série de numérotation des factures avant de poursuivre.');
 const checked=await chronologicalInvoiceNumberPlan(db,record.id,base.id,record.data.issueDate,quoteNumber);
 return {...out,invoiceNumber:checked.number,seriesId:base.id,baseSeriesId:base.id,sequence:checked.sequence_value,reservationAction:checked.reservationAction,...(checked.blockedReason?{blockedReason:checked.blockedReason}:{})};
}
export async function regularizationReference(db:Database,record:BillingDocument):Promise<BillingRegularizationReference>{
 const {documentVersion,quoteNumber,invoiceNumber,blockedReason,reservationAction}=await planReference(db,record);
 return {documentVersion,quoteNumber,invoiceNumber,...(blockedReason?{blockedReason}:{}),...(reservationAction?{reservationAction}:{})};
}
export async function regularizeInvoiceReference(db:Database,record:BillingDocument,version:number,input:{quoteNumber:unknown;referenceConfirmed:unknown;reason?:unknown},user:string){
 if(typeof input.quoteNumber!=='string'||input.referenceConfirmed!==true||input.reason!==undefined&&(typeof input.reason!=='string'||input.reason.length>2000))return fail(400,'Confirmez explicitement la référence du devis enregistrée dans cette facture.');
 const reason=String(input.reason||'').trim(),find=()=>db.prepare('SELECT * FROM billing_invoice_reference_regularizations WHERE document_id=?').bind(record.id).first<{document_version:number;quote_number:string;reason:string}>();
 const same=(r:{document_version:number;quote_number:string;reason:string})=>r.document_version===version&&r.quote_number===input.quoteNumber&&r.reason===reason;
 const previous=await find();if(previous){if(same(previous))return;return fail(409,'Cette facture possède déjà une référence confirmée.');}
 if(record.version!==version||record.data.references.quoteNumber!==input.quoteNumber)return fail(409,'La facture ou la référence du devis a changé. Enregistrez puis rechargez le document.');
 const plan=await planReference(db,record);if(plan.blockedReason)return fail(409,plan.blockedReason);
 const stamp=new Date().toISOString(),original=await db.prepare('SELECT data_json FROM billing_documents WHERE id=?').bind(record.id).first<{data_json:string}>();
 const statements=[];

 statements.push(db.prepare(`INSERT INTO billing_invoice_reference_regularizations(document_id,document_version,quote_number,reference_confirmed,client_json,base_series_id,invoice_series_id,invoice_number,sequence_value,reservation_action,reservation_json,reason,regularized_at,regularized_by)
 VALUES(?,?,?,1,(SELECT json_object('clientId',json_extract(data_json,'$.clientId'),'siren',json_extract(data_json,'$.buyer.siren'),'siret',json_extract(data_json,'$.buyer.siret')) FROM billing_documents WHERE id=? AND version=? AND data_json=?),?,?,?,?,?,(SELECT ${invoiceReservationJSON('n')} FROM billing_draft_numbers n WHERE n.document_id=?),?,?,?)`).bind(record.id,version,input.quoteNumber,record.id,version,original?.data_json||'',plan.baseSeriesId!,plan.seriesId!,plan.invoiceNumber,plan.sequence!,plan.reservationAction!,record.id,reason,stamp,user));
 statements.push(db.prepare('UPDATE billing_documents SET version=version+1,updated_at=?,updated_by=? WHERE id=? AND version=?').bind(stamp,user,record.id,version));
 try{await db.batch(statements);}catch(error){const replay=await find();if(replay&&same(replay))return;if(/BILLING_EXTERNAL_|BILLING_REGULARIZATION|BILLING_QUOTE_REFERENCE|UNIQUE constraint|NOT NULL constraint/.test(String(error)))return fail(409,'La facture, la référence ou la disponibilité du numéro a changé. Rechargez le brouillon.');throw error;}
 const result=await find();if(!result||!same(result))return fail(409,'La régularisation n’a pas été enregistrée. Rechargez le brouillon.');
}
