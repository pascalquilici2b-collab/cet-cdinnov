import {billingNumberSQL} from './billing-monthly-number-schema.mjs';
import {billingInvoiceFinalizationNumberSchema,invoiceReservationJSON} from './billing-invoice-finalization-number-schema.mjs';
import {invoiceLegacyNumberResolvedSQL,invoiceQuoteIdSQL} from './billing-invoice-regularization-schema.mjs';
import {knownReferenceSQL} from './billing-invoice-reference-schema.mjs';
import {revisionInactive} from './billing-revision-schema.mjs';

const pick=(name)=>billingInvoiceFinalizationNumberSchema.find(sql=>sql.startsWith('CREATE TRIGGER IF NOT EXISTS '+name+' '));
const active=`s.next_value BETWEEN 1 AND 999999999 AND NOT EXISTS(SELECT 1 FROM billing_retired_series r WHERE r.series_id=s.id) AND NOT EXISTS(SELECT 1 FROM billing_external_number_series x WHERE x.series_id=s.id)`;
const fresh=billingNumberSQL("json_extract(d.data_json,'$.issueDate')");
const available=`NOT EXISTS(SELECT 1 FROM billing_issuances i WHERE i.issuer_siren=s.issuer_siren AND (i.number=NEW.invoice_number OR i.series_id=s.id AND i.sequence_value=s.next_value))
 AND NOT EXISTS(SELECT 1 FROM billing_draft_numbers n WHERE n.issuer_siren=s.issuer_siren AND n.number=NEW.invoice_number)`;
const editable=`NOT EXISTS(SELECT 1 FROM billing_issuances i WHERE i.document_id=d.id)
 AND NOT EXISTS(SELECT 1 FROM billing_document_trash t WHERE t.document_id=d.id)
 AND NOT EXISTS(SELECT 1 FROM billing_email_deliveries e WHERE e.document_id=d.id AND e.state IN('sending','sent','unknown'))`;
const issuer=`coalesce(nullif(replace(json_extract(d.data_json,'$.seller.siren'),' ',''),''),substr(replace(json_extract(d.data_json,'$.seller.siret'),' ',''),1,9))`;
const chronology=`(s.last_issue_date IS NULL OR json_extract(d.data_json,'$.issueDate')>=s.last_issue_date)
 AND json_extract(d.data_json,'$.issueDate') BETWEEN s.start_date AND s.end_date`;
const issuance=pick('billing_issuance_guard')
 .replaceAll('EXISTS(SELECT 1 FROM billing_invoice_number_retirements r WHERE r.document_id=n.document_id)',invoiceLegacyNumberResolvedSQL('n.document_id'))
 .replace("OR (d.kind='invoice' AND ","OR (d.kind='invoice' AND NOT EXISTS(SELECT 1 FROM billing_external_number_series x WHERE x.series_id=s.id) AND ");

/** Apply in a single explicit D1 batch, after the historical schemas. Historical
 * issuances, reservations, regularization audits and counters remain untouched.
 * Every future invoice takes the next current invoice rank at finalization;
 * quote/reference links remain business links and never choose that rank. */
export const billingInvoiceChronologySchema=[
 `CREATE TABLE IF NOT EXISTS billing_invoice_chronology_policy(id INTEGER PRIMARY KEY CHECK(id=1),activated_at TEXT NOT NULL)`,
 ...['UPDATE','DELETE'].map(op=>`CREATE TRIGGER IF NOT EXISTS billing_invoice_chronology_policy_no_${op.toLowerCase()} BEFORE ${op} ON billing_invoice_chronology_policy BEGIN SELECT RAISE(ABORT,'BILLING_NUMBER_POLICY_IMMUTABLE'); END`),
 'DROP TRIGGER IF EXISTS billing_issuance_guard',issuance,
 'DROP TRIGGER IF EXISTS billing_issuance_insert',pick('billing_issuance_insert'),
 'DROP TRIGGER IF EXISTS billing_invoice_regularization_guard',
 `CREATE TRIGGER billing_invoice_regularization_guard BEFORE INSERT ON billing_invoice_regularizations BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM billing_documents d JOIN billing_documents q ON q.id=NEW.quote_id
 JOIN billing_quote_number_sources n ON n.document_id=q.id JOIN billing_number_series s ON s.id=NEW.invoice_series_id
 WHERE d.id=NEW.document_id AND d.version=NEW.document_version AND d.kind='invoice' AND q.version=NEW.quote_version AND q.kind='quote' AND NEW.quote_number=n.number
 AND EXISTS(SELECT 1 FROM billing_draft_numbers old WHERE old.document_id=d.id)
 AND s.kind='invoice' AND s.issuer_siren=n.issuer_siren AND s.issuer_siren=${issuer} AND ${active}
 AND NEW.invoice_number=${fresh} AND NEW.reservation_action='release' AND ${available} AND ${chronology}
 AND (d.source_document_id IS NULL OR d.source_document_id=q.id)
 AND (${invoiceQuoteIdSQL('d.id')} IS NULL OR ${invoiceQuoteIdSQL('d.id')}=q.id)
 AND (${invoiceQuoteIdSQL('d.id')}=q.id OR (NOT EXISTS(SELECT 1 FROM billing_document_trash t WHERE t.document_id=q.id) AND NOT ${revisionInactive('q.id')}))
 AND (SELECT ${invoiceReservationJSON('a')} FROM billing_draft_numbers a WHERE a.document_id=d.id) IS NEW.reservation_json
 AND ${editable}) THEN RAISE(ABORT,'BILLING_REGULARIZATION_CONFLICT') END; END`,
 'DROP TRIGGER IF EXISTS billing_external_reference_guard',
 `CREATE TRIGGER billing_external_reference_guard BEFORE INSERT ON billing_invoice_reference_regularizations BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM billing_documents d JOIN billing_number_series s ON s.id=NEW.invoice_series_id
 WHERE d.id=NEW.document_id AND d.version=NEW.document_version AND d.kind='invoice'
 AND EXISTS(SELECT 1 FROM billing_draft_numbers n WHERE n.document_id=d.id)
 AND d.source_document_id IS NULL AND ${invoiceQuoteIdSQL('d.id')} IS NULL
 AND json_extract(d.data_json,'$.references.quoteNumber')=NEW.quote_number AND NOT ${knownReferenceSQL('NEW.quote_number')}
 AND NOT EXISTS(SELECT 1 FROM billing_invoice_regularizations r WHERE r.document_id=d.id)
 AND s.kind='invoice' AND s.id=NEW.base_series_id AND s.issuer_siren=${issuer} AND ${active}
 AND NEW.client_json=json_object('clientId',json_extract(d.data_json,'$.clientId'),'siren',json_extract(d.data_json,'$.buyer.siren'),'siret',json_extract(d.data_json,'$.buyer.siret'))
 AND NEW.invoice_number=${fresh} AND NEW.sequence_value=s.next_value AND NEW.reservation_action='release'
 AND ${available} AND ${chronology} AND ${editable}
 AND (SELECT ${invoiceReservationJSON('n')} FROM billing_draft_numbers n WHERE n.document_id=d.id)=NEW.reservation_json)
 THEN RAISE(ABORT,'BILLING_EXTERNAL_REFERENCE_CONFLICT') END; END`,
 `CREATE TRIGGER IF NOT EXISTS billing_external_series_chronology_guard BEFORE INSERT ON billing_external_number_series BEGIN SELECT RAISE(ABORT,'BILLING_EXTERNAL_SERIES_RESTRICTED'); END`,
 `INSERT OR IGNORE INTO billing_invoice_chronology_policy(id,activated_at) VALUES(1,datetime('now'))`
];
export async function invoiceChronologyPolicyReady(db){
 if(!await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='billing_invoice_chronology_policy'").first())return false;
 return !!await db.prepare('SELECT 1 FROM billing_invoice_chronology_policy WHERE id=1').first();
}
