import {createHash} from 'node:crypto';
import type {Database} from './contracts';
import type {BillingCreditInput,BillingCreditLedger,BillingDraft,BillingTotals} from './billing-contracts';
import {billingId,calculateBilling,inspectDocumentReadiness,normalizeDraft} from './billing-domain.ts';
import {creditLedger,makeCreditDraft} from './billing-credit-domain.ts';
import {activeInvoiceReplacementSQL} from './billing-rectification-state.mjs';

const fail=(status:number,message:string):never=>{throw Object.assign(Error(message),{status});};
const conflict=()=>fail(409,'L’avoir a changé. Rechargez-le avant de continuer.');
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
export function creditDatabaseError(error:unknown):never {
  const message=String(error);
  if(message.includes('BILLING_CREDIT_CAPACITY'))return fail(409,'Un autre avoir a modifié le montant disponible. Rechargez la facture et vérifiez les lignes à créditer.');
  if(message.includes('BILLING_CREDIT_SOURCE'))return fail(409,'Cette opération est incompatible avec les avoirs ou la rectification de cette facture.');
  if(message.includes('BILLING_CREDIT_INVALID'))return fail(409,'L’avoir ne correspond plus à la facture d’origine.');
  if(message.includes('BILLING_CREDIT_UNAVAILABLE'))return fail(503,'La mise à jour des avoirs est en cours.');
  throw error;
}
async function policy(db:Database){
  if(!await db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='billing_credit_issuance_guard'").first())
    fail(503,'Les contrôles des avoirs ne sont pas encore installés. Réessayez après la mise à jour.');
}

/** No buyer, VAT, price, number, or payment status is trusted from the editor. */
export async function creditContext(db:Database,id:string){
  await policy(db);
  const original=await db.prepare(`SELECT i.document_version,i.number,i.snapshot_json,i.totals_json FROM billing_issuances i
    JOIN billing_issue_jobs j ON j.issuance_id=i.id AND j.state='ready'
    WHERE i.document_id=? AND json_extract(i.snapshot_json,'$.kind')='invoice'
    AND json_type(i.snapshot_json,'$.creditNote') IS NULL
    AND NOT EXISTS(SELECT 1 FROM billing_document_trash t WHERE t.document_id=i.document_id)
    AND NOT EXISTS(SELECT 1 FROM billing_invoice_rectifications r WHERE r.original_id=i.document_id AND ${activeInvoiceReplacementSQL('r')})`)
    .bind(id).first<{document_version:number;number:string;snapshot_json:string;totals_json:string}>();
  if(!original)return fail(409,'Choisissez une facture finalisée qui n’a pas été remplacée.');
  const source={id,version:original.document_version,status:'issued' as const,issuance:{number:original.number},
    data:normalizeDraft(JSON.parse(original.snapshot_json)),totals:JSON.parse(original.totals_json) as BillingTotals};
  const rows=await db.prepare(`SELECT d.id,i.number,j.state,coalesce(i.totals_json,d.totals_json) totals_json,
    json_extract(d.data_json,'$.issueDate') issue_date,json_extract(d.data_json,'$.creditNote.reason') reason
    FROM billing_documents d LEFT JOIN billing_issuances i ON i.document_id=d.id LEFT JOIN billing_issue_jobs j ON j.issuance_id=i.id
    WHERE json_extract(d.data_json,'$.creditNote.invoiceId')=?
    AND (i.id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM billing_document_trash t WHERE t.document_id=d.id))
    ORDER BY d.created_at DESC,d.id`).bind(id).all<{id:string;number:string|null;state:string|null;totals_json:string;issue_date:string;reason:string}>();
  const ledger:BillingCreditLedger=creditLedger(source.totals,rows.results.map(row=>{
    const totals:BillingTotals=JSON.parse(row.totals_json);
    return {credit:{id:row.id,number:row.number,status:!row.number?'draft':row.state==='ready'?'issued':row.state==='failed'?'issue_failed':'finalizing',
      issueDate:row.issue_date,reason:row.reason,grossMinor:totals.grossMinor},totals};
  }));
  return {source,ledger};
}
export async function validateCredit(db:Database,draft:BillingDraft){
  const ref=draft.creditNote;
  if(!ref||!ref.reason.trim())return fail(422,'Précisez le motif de l’avoir.');
  const {source,ledger}=await creditContext(db,ref.invoiceId);
  const lines=calculateBilling(draft).lines.map(({id,netMinor})=>({id,netMinor}));
  const rebuilt=makeCreditDraft(source,ledger,{reason:ref.reason,issueDate:draft.issueDate,lines});
  if(JSON.stringify(rebuilt)!==JSON.stringify(draft))return fail(409,'Les lignes, la TVA ou les références ne correspondent pas à la facture d’origine.');
  return rebuilt;
}

export async function saveCredit(db:Database,sourceId:string,id:string,expected:number,creating:boolean,raw:Record<string,unknown>,email:string){
  if(!billingId(id)||sourceId===id)return fail(400,'Identifiant d’avoir invalide.');
  const {issueDate,reason,lines}=raw;
  if(typeof reason!=='string'||!reason.trim())return fail(422,'Précisez le motif de l’avoir.');
  const requestHash=hash(JSON.stringify([sourceId,expected,issueDate,reason,lines]));
  const replay=async()=>{
    const row=await db.prepare(`SELECT create_hash FROM billing_documents d WHERE d.id=? AND json_extract(d.data_json,'$.creditNote.invoiceId')=?
      AND NOT EXISTS(SELECT 1 FROM billing_document_trash t WHERE t.document_id=d.id)`).bind(id,sourceId).first<{create_hash:string}>();
    return row?.create_hash===requestHash;
  };
  if(creating&&await replay())return false;
  const {source,ledger}=await creditContext(db,sourceId);
  if(creating&&source.version!==expected)return conflict();
  const draft=makeCreditDraft(source,ledger,{issueDate,reason,lines} as BillingCreditInput);
  const issues=inspectDocumentReadiness(draft);
  if(issues.length)return fail(422,issues[0].message);
  const data=JSON.stringify(draft),totals=JSON.stringify(calculateBilling(draft)),now=new Date().toISOString();
  try{
    if(creating){
      const inserted=await db.prepare(`INSERT INTO billing_documents(id,kind,status,version,data_json,totals_json,issues_json,create_hash,created_at,updated_at,created_by,updated_by)
        VALUES(?,'invoice','draft',1,?,?,'[]',?,?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING id`).bind(id,data,totals,requestHash,now,now,email,email).first();
      if(inserted)return true;
      if(await replay())return false;
    }else{
      const changed=await db.prepare(`UPDATE billing_documents SET version=version+1,data_json=?,totals_json=?,issues_json='[]',updated_at=?,updated_by=?
        WHERE id=? AND version=? AND json_extract(data_json,'$.creditNote.invoiceId')=?
        AND NOT EXISTS(SELECT 1 FROM billing_issuances WHERE document_id=billing_documents.id)
        AND NOT EXISTS(SELECT 1 FROM billing_document_trash WHERE document_id=billing_documents.id) RETURNING id`)
        .bind(data,totals,now,email,id,expected,sourceId).first();
      if(changed)return false;
    }
  }catch(e){if(/BILLING_DOCUMENT_RESERVED|BILLING_TRASH_CONFLICT/.test(String(e)))return conflict();creditDatabaseError(e);}
  return conflict();
}
