import type {BillingCreditInput,BillingCreditLedger,BillingDocument,BillingDraft,BillingTaxTotal,BillingTotals} from './billing-contracts';
import {billingDecimal,billingId,calculateBilling,normalizeDraft,validBillingDate} from './billing-domain.ts';

type Source = Pick<BillingDocument,'id'|'version'|'data'|'status'|'totals'> & {issuance:{number:string}|null};
type Credit = BillingCreditLedger['credits'][number];
const fail=(message:string,status=422):never=>{throw Object.assign(new Error(message),{status});};
const key=({category,rate}:BillingTaxTotal)=>category+':'+rate;
const money=(n:bigint)=>String(n/100n)+'.'+String(n%100n).padStart(2,'0');
const inconsistent=()=>fail('Les montants des avoirs ne concordent pas avec la facture. Vérifiez le dossier avant de poursuivre.',409);

/** Both pending and failed issuances retain capacity. Only delivered files offset receivables. */
export function creditLedger(total:BillingTotals,entries:{credit:Credit;totals:BillingTotals}[]):BillingCreditLedger {
  const remainingLines=total.lines.map(({id,netMinor})=>({id,netMinor}));
  const remainingTaxes=total.taxes.map(t=>({...t}));
  const lines=new Map(remainingLines.map(l=>[l.id,l])),groups=new Map(remainingTaxes.map(t=>[key(t),t]));
  let credited=0n,reserved=0n;
  for(const {credit,totals} of entries){
    if(credit.status==='draft')continue;
    if(credit.status==='issued')credited+=BigInt(totals.grossMinor);
    else reserved+=BigInt(totals.grossMinor);
    for(const l of totals.lines){
      const line=lines.get(l.id);
      if(!line||BigInt(l.netMinor)>BigInt(line.netMinor))return inconsistent();
      line.netMinor=String(BigInt(line.netMinor)-BigInt(l.netMinor));
    }
    for(const t of totals.taxes){
      const group=groups.get(key(t));
      if(!group||BigInt(t.baseMinor)>BigInt(group.baseMinor)||BigInt(t.taxMinor)>BigInt(group.taxMinor))return inconsistent();
      group.baseMinor=String(BigInt(group.baseMinor)-BigInt(t.baseMinor));
      group.taxMinor=String(BigInt(group.taxMinor)-BigInt(t.taxMinor));
    }
  }
  const available=BigInt(total.grossMinor)-credited-reserved;
  if(available<0n)return inconsistent();
  return {creditedMinor:String(credited),reservedMinor:String(reserved),availableMinor:String(available),
    remainingLines,remainingTaxes,credits:entries.map(e=>e.credit)};
}

/** A partial price adjustment is a single amount. Never invent days worked or change VAT. */
export function makeCreditDraft(source:Source,ledger:BillingCreditLedger,input:BillingCreditInput):BillingDraft {
  if(source.data.kind!=='invoice'||source.data.creditNote||source.status!=='issued'||!source.issuance||!source.totals)
    return fail('Sélectionnez une facture finalisée pour créer un avoir.',409);
  if(typeof input.reason!=='string'||input.reason.length>2000||typeof input.issueDate!=='string'||!validBillingDate(input.issueDate))
    return fail('Vérifiez la date et le motif de l’avoir.');
  if(input.issueDate<source.data.issueDate)return fail('La date de l’avoir ne peut pas précéder celle de la facture.');
  if(!Array.isArray(input.lines)||!input.lines.length||input.lines.length>source.data.lines.length)
    return fail('Indiquez un montant à créditer sur au moins une ligne de la facture.');
  const available=new Map(ledger.remainingLines.map(l=>[l.id,BigInt(l.netMinor)]));
  const selected=new Map<string,bigint>();
  for(const row of input.lines){
    if(!row||!billingId(row.id)||selected.has(row.id)||!available.has(row.id)||Object.keys(row).sort().join(',')!=='id,netMinor'
      ||typeof row.netMinor!=='string'||!(/^[1-9]\d{0,13}$/).test(row.netMinor))return fail('Ligne ou montant d’avoir invalide.');
    if(BigInt(row.netMinor)>available.get(row.id)!)return fail('Ce montant dépasse le reste à créditer sur la ligne. Vérifiez les autres avoirs puis actualisez.',409);
    selected.set(row.id,BigInt(row.netMinor));
  }
  const original=new Map(source.totals.lines.map(l=>[l.id,l.netMinor]));
  const lines=source.data.lines.filter(l=>selected.has(l.id)).map(line=>{
    const amount=selected.get(line.id)!;
    return original.get(line.id)===String(amount)?line:{...line,quantity:'1',unitCode:'C62',unitPrice:money(amount),discountPercent:'0'};
  });
  const {annotations,details,...invoice}=source.data;
  const draft=normalizeDraft({...invoice,schemaVersion:3,lines,issueDate:input.issueDate,validUntil:'',dueDate:'',
    title:('Avoir sur '+source.issuance.number+' · '+invoice.title).slice(0,300).trimEnd(),
    notes:'',paymentTerms:'Avoir à déduire du montant de la facture d’origine.',
    creditNote:{invoiceId:source.id,invoiceVersion:source.version,invoiceNumber:source.issuance.number,invoiceDate:invoice.issueDate,reason:input.reason.trim()}});
  const totals=calculateBilling(draft);
  for(const tax of totals.taxes){
    const group=ledger.remainingTaxes.find(t=>key(t)===key(tax));
    if(!group)return inconsistent();
    const base=BigInt(group.baseMinor)-BigInt(tax.baseMinor),vat=BigInt(group.taxMinor)-BigInt(tax.taxMinor);
    if(base<0n||vat<0n||(base*billingDecimal(tax.rate,2,'TVA')+5000n)/10000n!==vat)
      return fail('Cet avoir laisserait un écart d’arrondi de TVA à '+tax.rate.replace('.',',')+' %. Ajustez le montant HT ou créditez le solde de ce taux en une fois.');
  }
  if(lines.length!==selected.size||BigInt(totals.grossMinor)>BigInt(ledger.availableMinor))return inconsistent();
  return draft;
}
