import {activeInvoiceReplacementSQL} from './billing-rectification-state.mjs';
import {billingCreditLinksSchema} from './billing-credit-links-schema.mjs';

// The immutable issuance row *is* the reservation, including while rendering
// or awaiting a retry. The payment ledger uses only jobs that have become ready.
// These helpers only interpolate static SQL identifiers, never request values.
const isCredit=json=>`(json_type(${json},'$.creditNote') IS NOT NULL OR json_extract(${json},'$.schemaVersion') IS 3)`;
const sourceId=json=>`json_extract(${json},'$.creditNote.invoiceId')`;
const activeCredits=id=>`EXISTS(SELECT 1 FROM billing_documents c
 WHERE ${sourceId('c.data_json')}=${id}
 AND (NOT EXISTS(SELECT 1 FROM billing_document_trash t WHERE t.document_id=c.id)
 OR EXISTS(SELECT 1 FROM billing_issuances ci WHERE ci.document_id=c.id)))`;
const sourceReady=json=>`EXISTS(
 SELECT 1 FROM billing_issuances i JOIN billing_issue_jobs j ON j.issuance_id=i.id
 JOIN billing_documents d ON d.id=i.document_id
 WHERE i.document_id=${sourceId(json)} AND j.state='ready' AND d.kind='invoice'
 AND NOT ${isCredit('i.snapshot_json')}
 AND NOT EXISTS(SELECT 1 FROM billing_document_trash t WHERE t.document_id=i.document_id)
 AND NOT EXISTS(SELECT 1 FROM billing_invoice_rectifications r WHERE r.original_id=i.document_id AND ${activeInvoiceReplacementSQL()})
 AND json_type(${json},'$.creditNote.invoiceVersion')='integer'
 AND i.document_version=json_extract(${json},'$.creditNote.invoiceVersion')
 AND i.number=json_extract(${json},'$.creditNote.invoiceNumber')
 AND i.issue_date=json_extract(${json},'$.creditNote.invoiceDate')
 AND json_extract(${json},'$.kind')='invoice' AND json_extract(${json},'$.schemaVersion')=3
 AND json_extract(${json},'$.issueDate')>=i.issue_date
 AND json_extract(${json},'$.currency')=json_extract(i.snapshot_json,'$.currency')
 AND json_extract(${json},'$.clientId') IS json_extract(i.snapshot_json,'$.clientId')
 ${['seller','buyer','references'].map(key=>`AND NOT EXISTS(SELECT 1 FROM json_each(i.snapshot_json,'$.${key}') field
   WHERE field.value IS NOT json_extract(${json},'$.${key}.'||field.key))`).join('\n ')}
)`;
const fixedReference=['invoiceId','invoiceVersion','invoiceNumber','invoiceDate'].map(key=>
 `json_extract(NEW.data_json,'$.creditNote.${key}') IS NOT json_extract(OLD.data_json,'$.creditNote.${key}')`).join(' OR\n  ');

// Monetary arithmetic stays entirely in integer cents. Only convert rates,
// which have at most 2 decimal places, to integer basis points.
const rateBP=expr=>`CAST(round(replace(${expr},',','.')*100) AS INTEGER)`;
const tax=(base,rate)=>`((${base})*(${rate})+5000)/10000`;
const checkCents=(expr,min=0)=>`(${expr} IS NOT CAST(CAST(${expr} AS INTEGER) AS TEXT)
 OR ${expr} IS NULL OR CAST(${expr} AS INTEGER) NOT BETWEEN ${min} AND 99999999999999)`;
const parent=sourceId('NEW.snapshot_json');
const gross=`json_extract(NEW.totals_json,'$.grossMinor')`;
const net=`json_extract(NEW.totals_json,'$.netMinor')`;
const vat=`json_extract(NEW.totals_json,'$.taxMinor')`;

// Group the immutable reservations by original invoice. Each line is
// authenticated by its original id and VAT group. A partial adjustment is one
// positive net amount, while an unmodified line retains the original discount.
const exceedsCapacity=`EXISTS(
 WITH
  original AS (SELECT snapshot_json,totals_json FROM billing_issuances WHERE document_id=${parent}),
  prior AS (SELECT totals_json FROM billing_issuances WHERE ${sourceId('snapshot_json')}=${parent}),
  used_lines AS (
   SELECT json_extract(t.value,'$.id') id,sum(CAST(json_extract(t.value,'$.netMinor') AS INTEGER)) amount
   FROM prior,json_each(prior.totals_json,'$.lines') t GROUP BY 1),
  used_taxes AS (
   SELECT json_extract(t.value,'$.category') category,json_extract(t.value,'$.rate') rate,
    sum(CAST(json_extract(t.value,'$.baseMinor') AS INTEGER)) base,sum(CAST(json_extract(t.value,'$.taxMinor') AS INTEGER)) vat
   FROM prior,json_each(prior.totals_json,'$.taxes') t GROUP BY category,rate),
  original_lines AS (
   SELECT json_extract(t.value,'$.id') id,CAST(json_extract(t.value,'$.netMinor') AS INTEGER) amount,
    json_extract(o.snapshot_json,'$.lines['||t.key||']') line
   FROM original o,json_each(o.totals_json,'$.lines') t),
  lines AS (
   SELECT json_extract(t.value,'$.id') id,json_extract(t.value,'$.netMinor') amount,
    json_extract(NEW.snapshot_json,'$.lines['||t.key||']') line
   FROM json_each(NEW.totals_json,'$.lines') t),
  claims AS (
   SELECT json_extract(line,'$.vatCategory') category,${rateBP("json_extract(line,'$.vatRate')")} rate_bp,
    sum(CAST(amount AS INTEGER)) base FROM lines GROUP BY category,rate_bp),
  taxes AS (
   SELECT json_extract(t.value,'$.category') category,json_extract(t.value,'$.rate') rate,
    json_extract(t.value,'$.baseMinor') base,json_extract(t.value,'$.taxMinor') vat
   FROM json_each(NEW.totals_json,'$.taxes') t),
  original_taxes AS (
   SELECT json_extract(t.value,'$.category') category,json_extract(t.value,'$.rate') rate,
    CAST(json_extract(t.value,'$.baseMinor') AS INTEGER) base,CAST(json_extract(t.value,'$.taxMinor') AS INTEGER) vat
   FROM original o,json_each(o.totals_json,'$.taxes') t)
 SELECT 1 WHERE
    CAST(${gross} AS INTEGER)+(SELECT coalesce(sum(CAST(json_extract(totals_json,'$.grossMinor') AS INTEGER)),0) FROM prior)
      > coalesce((SELECT CAST(json_extract(totals_json,'$.grossMinor') AS INTEGER) FROM original),0)
 OR (SELECT count(*) FROM lines) IS NOT json_array_length(NEW.snapshot_json,'$.lines')
 OR (SELECT count(*) FROM lines)<>(SELECT count(DISTINCT id) FROM lines)
 OR (SELECT sum(CAST(amount AS INTEGER)) FROM lines) IS NOT CAST(${net} AS INTEGER)
 OR (SELECT sum(CAST(vat AS INTEGER)) FROM taxes) IS NOT CAST(${vat} AS INTEGER)
 OR (SELECT count(*) FROM claims)<>(SELECT count(*) FROM taxes)
 OR (SELECT count(*) FROM taxes)<>(SELECT count(*) FROM (SELECT category,rate FROM taxes GROUP BY category,rate))
 OR EXISTS(
   SELECT 1 FROM lines l LEFT JOIN original_lines o ON o.id=l.id LEFT JOIN used_lines u ON u.id=l.id
   WHERE o.id IS NULL OR json_extract(l.line,'$.id') IS NOT l.id OR ${checkCents('l.amount',1)}
    OR CAST(l.amount AS INTEGER)>o.amount-coalesce(u.amount,0)
    OR json_extract(l.line,'$.vatCategory') IS NOT json_extract(o.line,'$.vatCategory')
    OR json_extract(l.line,'$.vatRate') IS NOT json_extract(o.line,'$.vatRate')
    OR json_extract(l.line,'$.exemptionReason') IS NOT json_extract(o.line,'$.exemptionReason')
    OR NOT ((CAST(l.amount AS INTEGER)=o.amount
      AND json_extract(l.line,'$.quantity') IS json_extract(o.line,'$.quantity')
      AND json_extract(l.line,'$.unitPrice') IS json_extract(o.line,'$.unitPrice')
      AND json_extract(l.line,'$.discountPercent') IS json_extract(o.line,'$.discountPercent'))
     OR (json_extract(l.line,'$.quantity') IS '1' AND json_extract(l.line,'$.discountPercent') IS '0'
      AND replace(json_extract(l.line,'$.unitPrice'),',','.') IS printf('%d.%02d',l.amount/100,l.amount%100))))
 OR EXISTS(
   SELECT 1 FROM taxes t LEFT JOIN claims c ON c.category=t.category AND c.rate_bp=${rateBP('t.rate')}
    LEFT JOIN original_taxes o ON o.category=t.category AND o.rate=t.rate
    LEFT JOIN used_taxes u ON u.category=t.category AND u.rate=t.rate
   WHERE o.category IS NULL OR c.category IS NULL OR ${checkCents('t.base',1)} OR ${checkCents('t.vat')}
    OR CAST(t.base AS INTEGER)<>c.base OR CAST(t.vat AS INTEGER)<>${tax('c.base','c.rate_bp')}
    OR c.base>o.base-coalesce(u.base,0) OR CAST(t.vat AS INTEGER)>o.vat-coalesce(u.vat,0)
    OR o.vat-coalesce(u.vat,0)-t.vat<>${tax('o.base-coalesce(u.base,0)-c.base','c.rate_bp')})
)`;

/** Run as a single D1 batch, after the invoice chronology migration. The old
 * all-credit interlock is removed last. No document, payment or counter is edited. */
export const billingCreditSchema=[
 ...billingCreditLinksSchema,
 `CREATE INDEX IF NOT EXISTS billing_credit_source ON billing_documents(${sourceId('data_json')})`,
 `CREATE INDEX IF NOT EXISTS billing_credit_reservations ON billing_issuances(${sourceId('snapshot_json')})`,
 ...['INSERT','UPDATE'].map(op=>`CREATE TRIGGER IF NOT EXISTS billing_credit_document_${op.toLowerCase()} BEFORE ${op} ON billing_documents
 WHEN ${isCredit('NEW.data_json')}${op==='UPDATE'?' OR '+isCredit('OLD.data_json'):''} BEGIN
 SELECT CASE WHEN NEW.source_document_id IS NOT NULL${op==='UPDATE'?' OR '+fixedReference:''}
  OR NOT ${sourceReady('NEW.data_json')} THEN RAISE(ABORT,'BILLING_CREDIT_SOURCE') END;
 END`),
 `CREATE TRIGGER IF NOT EXISTS billing_credit_issuance_guard BEFORE INSERT ON billing_issuances
 WHEN ${isCredit('NEW.source_json')} OR ${isCredit('NEW.snapshot_json')} BEGIN
 SELECT CASE WHEN NEW.source_json<>NEW.snapshot_json
  OR NOT EXISTS(SELECT 1 FROM billing_documents d WHERE d.id=NEW.document_id AND d.source_document_id IS NULL
   AND d.data_json=NEW.source_json AND d.totals_json=NEW.totals_json)
  OR json_type(NEW.snapshot_json,'$.creditNote.reason') IS NOT 'text'
  OR length(trim(json_extract(NEW.snapshot_json,'$.creditNote.reason')))=0
  OR json_type(NEW.snapshot_json,'$.lines') IS NOT 'array'
  OR json_type(NEW.totals_json,'$.lines') IS NOT 'array' OR json_type(NEW.totals_json,'$.taxes') IS NOT 'array'
  OR ${checkCents(net,1)} OR ${checkCents(vat)} OR ${checkCents(gross,1)}
  OR CAST(${gross} AS INTEGER)<>${net}+${vat}
  THEN RAISE(ABORT,'BILLING_CREDIT_INVALID') END;
 SELECT CASE WHEN NOT ${sourceReady('NEW.snapshot_json')} THEN RAISE(ABORT,'BILLING_CREDIT_SOURCE') END;
 SELECT CASE WHEN ${exceedsCapacity} THEN RAISE(ABORT,'BILLING_CREDIT_CAPACITY') END;
 END`,
 ...['accounts','operations'].map(table=>`CREATE TRIGGER IF NOT EXISTS billing_credit_payment_${table} BEFORE INSERT ON billing_payment_${table}
 WHEN EXISTS(SELECT 1 FROM billing_documents WHERE id=NEW.document_id AND ${isCredit('data_json')})
 BEGIN SELECT RAISE(ABORT,'BILLING_PAYMENT_CONFLICT'); END`),
 `CREATE TRIGGER IF NOT EXISTS billing_credit_rectification_guard BEFORE INSERT ON billing_invoice_rectifications
 WHEN EXISTS(SELECT 1 FROM billing_documents WHERE id IN (NEW.original_id,NEW.replacement_id) AND ${isCredit('data_json')})
 OR ${activeCredits('NEW.original_id')}
 BEGIN SELECT RAISE(ABORT,'BILLING_RECTIFICATION_CONFLICT'); END`,
 `CREATE TRIGGER IF NOT EXISTS billing_credit_trash_guard BEFORE INSERT ON billing_document_trash
 WHEN ${activeCredits('NEW.document_id')} OR EXISTS(SELECT 1 FROM billing_issuances WHERE document_id=NEW.document_id AND ${isCredit('snapshot_json')})
 BEGIN SELECT RAISE(ABORT,'BILLING_TRASH_CONFLICT'); END`,
 `CREATE TRIGGER IF NOT EXISTS billing_credit_restore_guard BEFORE DELETE ON billing_document_trash BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM billing_invoice_rectifications r WHERE r.replacement_id=OLD.document_id AND ${activeCredits('r.original_id')})
  THEN RAISE(ABORT,'BILLING_RECTIFICATION_CONFLICT') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM billing_documents c WHERE c.id=OLD.document_id AND ${isCredit('c.data_json')} AND NOT ${sourceReady('c.data_json')})
  THEN RAISE(ABORT,'BILLING_TRASH_CONFLICT') END;
 END`,
 'DROP TRIGGER IF EXISTS billing_credit_unavailable_guard'
];
