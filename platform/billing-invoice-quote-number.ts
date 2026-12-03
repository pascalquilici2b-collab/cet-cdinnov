import type {Database} from './contracts';
import {regularizedQuoteIdSQL} from './billing-invoice-regularization-schema.mjs';
import {billingNumberSQL} from './billing-monthly-number-schema.mjs';
const fail=(status:number,message:string):never=>{throw Object.assign(Error(message),{status});};
export type InvoiceNumberPlan={quote_id:string|null;quote_number:string;sequence_value:number;number:string;series_id:string;last_issue_date:string|null;next_value:number;start_date:string;end_date:string};
/** A plan is informational. Issuance selects and consumes the current rank in
 * one database statement; a quote reference never supplies an invoice rank. */
export async function chronologicalInvoiceNumberPlan(db:Database,documentId:string,seriesId:string,issueDate:string,quoteNumber:string,quoteId:string|null=null){
 const plan=await db.prepare(`SELECT ? quote_id,? quote_number,s.next_value sequence_value,${billingNumberSQL('?')} number,s.id series_id,s.last_issue_date,s.next_value,s.start_date,s.end_date FROM billing_number_series s WHERE s.id=? AND s.kind='invoice'`).bind(quoteId,quoteNumber,issueDate,issueDate,seriesId).first<InvoiceNumberPlan>();
 if(!plan)return fail(409,'La série de factures est introuvable. Rechargez le document.');
 return checkInvoiceNumberPlan(db,documentId,issueDate,plan);
}
export async function invoiceQuoteNumberPlan(db:Database,documentId:string,seriesId:string,issueDate:string,quoteId?:string){
 if(!quoteId){
  const external=await db.prepare('SELECT quote_number FROM billing_invoice_reference_regularizations WHERE document_id=?').bind(documentId).first<{quote_number:string}>();
  if(external)return chronologicalInvoiceNumberPlan(db,documentId,seriesId,issueDate,external.quote_number);
 }
 const qid=quoteId||((await db.prepare(`SELECT ${regularizedQuoteIdSQL('?')} quote_id`).bind(documentId).first<{quote_id:string|null}>())?.quote_id);
 if(!qid)return null;
 const quote=await db.prepare(`SELECT q.number FROM billing_quote_number_sources q JOIN billing_number_series s ON s.id=? WHERE q.document_id=? AND s.issuer_siren=q.issuer_siren AND s.kind='invoice'`).bind(seriesId,qid).first<{number:string}>();
 if(!quote)return fail(409,'Le devis lié ne possède pas de numéro compatible avec l’émetteur de la facture.');
 return chronologicalInvoiceNumberPlan(db,documentId,seriesId,issueDate,quote.number,qid);
}
export async function checkInvoiceNumberPlan(db:Database,documentId:string,issueDate:string,plan:InvoiceNumberPlan){
 let blockedReason='';
 const seriesId=plan.series_id;
 if(await db.prepare('SELECT 1 FROM billing_retired_series WHERE series_id=? UNION ALL SELECT 1 FROM billing_external_number_series WHERE series_id=?').bind(seriesId,seriesId).first())blockedReason='Cette série historique ne peut plus attribuer de nouveaux numéros. Utilisez la série courante des factures.';
 if(plan.number.length>35||plan.sequence_value>999999999)blockedReason='La série de numérotation a atteint sa limite. Contactez l’administrateur.';
 const used=await db.prepare(`SELECT 1 FROM billing_issuances WHERE issuer_siren=(SELECT issuer_siren FROM billing_number_series WHERE id=?) AND (number=? OR (series_id=? AND sequence_value=?)) UNION ALL SELECT 1 FROM billing_draft_numbers WHERE issuer_siren=(SELECT issuer_siren FROM billing_number_series WHERE id=?) AND number=? LIMIT 1`).bind(seriesId,plan.number,seriesId,plan.sequence_value,seriesId,plan.number).first();
 if(used)blockedReason='Le numéro '+plan.number+' existe déjà dans l’historique. L’administrateur doit vérifier la série avant de poursuivre.';
 if(!blockedReason&&(issueDate<plan.start_date||issueDate>plan.end_date))blockedReason='La date de facture est en dehors de la période de la série de numérotation.';
 if(!blockedReason&&plan.last_issue_date&&issueDate<plan.last_issue_date)blockedReason='La date de facture '+issueDate+' précède la dernière facture numérotée du '+plan.last_issue_date+'. Corrigez la date du brouillon avant sa finalisation.';
 return {...plan,blockedReason,reservationAction:'release' as const};
}
