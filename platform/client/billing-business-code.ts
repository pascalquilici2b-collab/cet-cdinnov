import type {BillingDocument} from '../billing-contracts';

/** Display the administrative attachment without rewriting the invoice/PDF. */
export const documentBusinessCode=(document:Pick<BillingDocument,'businessCodeAssociation'|'data'>)=>document.businessCodeAssociation?.code??document.data.references.businessCode;
