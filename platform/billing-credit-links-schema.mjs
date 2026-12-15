import {billingOrderAllocationsViewSchema} from './billing-order-budget-schema.mjs';

// Classification and order tracking belong to the credited invoice. They can
// change independently of its archived PDF and of any related credit notes.
export const billingCreditLinksSchema=[
 ...billingOrderAllocationsViewSchema,
 `CREATE TRIGGER IF NOT EXISTS billing_credit_no_own_code BEFORE INSERT ON billing_business_code_associations
  WHEN NEW.source_kind='native' AND EXISTS(SELECT 1 FROM billing_documents d WHERE d.id=NEW.source_id AND json_extract(d.data_json,'$.creditNote') IS NOT NULL)
  BEGIN SELECT RAISE(ABORT,'BILLING_BUSINESS_CODE_CONFLICT'); END`,
 ...['INSERT','UPDATE'].map(action=>`CREATE TRIGGER IF NOT EXISTS billing_credit_no_own_followup_${action.toLowerCase()} BEFORE ${action} ON billing_document_followup
  WHEN EXISTS(SELECT 1 FROM billing_documents d WHERE d.id=NEW.document_id AND json_extract(d.data_json,'$.creditNote') IS NOT NULL)
  BEGIN SELECT RAISE(ABORT,'BILLING_LINK_WRITE_CONFLICT'); END`)
];
