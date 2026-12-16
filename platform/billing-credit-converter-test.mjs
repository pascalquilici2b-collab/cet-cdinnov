// Real embedded converter, no mailbox, remote converter or business records.
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {invoiceFixture} from './billing-payments-fixture.mjs';
import {facturXSeed} from './billing-facturx.ts';
import {creditLedger,makeCreditDraft} from './billing-credit-domain.ts';
import {calculateBilling} from './billing-domain.ts';

const root=resolve(import.meta.dirname,'..');
const {chromium}=createRequire(process.env.PLAYWRIGHT_PACKAGE||join(root,'package.json'))('playwright/test');
test('Factur-X conserve les remises des factures et avoirs, y compris à la reprise',async()=>{
 const html=await readFile(join(process.env.FRONTEND_ARTIFACT||root,'index.html'),'utf8');
 const embedded=JSON.parse(html.match(/const CDI_FACTURX_DOCUMENT = ("(?:[^"\\]|\\.)*");/)[1]);
 const guard=html.match(/function facturxMatchesRecord\([\s\S]*?\n\}/)[0]+'\n'+
  html.match(/function billingFacturxMatchesSnapshot\([\s\S]*?function billingFacturxDraft\([\s\S]*?\n\}/)[0];
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true});
 try {
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>route.abort());
  await page.setContent(embedded);
  await page.addScriptTag({content:guard});
  for(const discountPercent of ['0','10','12.5']){
   const data=invoiceFixture();
   data.lines[0].discountPercent=discountPercent;
   const source={id:'35a63f8e-8317-4098-a7a2-be571c171b21',version:1,data,status:'issued',totals:calculateBilling(data),issuance:{number:'FAC-TEST1'}};
   for(const mode of ['invoice','total','partial']){
    const draft=mode==='invoice'?data:makeCreditDraft(source,creditLedger(source.totals,[]),{
     reason:'Déduction sur prestation',issueDate:'2026-01-02',
     lines:[{id:data.lines[0].id,netMinor:mode==='total'?source.totals.lines[0].netMinor:'15000'}]});
    const seed=facturXSeed(draft,mode==='invoice'?'FAC-TEST1':'FAC-TEST2');
    const result=await page.evaluate(seed=>{
     const frozen={nativeSeed:seed,number:seed.number,dateFacture:seed.issue_date,ht:seed.totals.net,ttc:seed.totals.gross};
     const accepted=inv=>billingFacturxMatchesSnapshot(inv,frozen);
     fillInvoice(seed);
     const initial=invoiceData();
     const saved=structuredClone(initial);
     saved.buyer.electronic_address='552100554_compta';
     delete saved.lines[0].discount_percent;
     if(seed.type_code==='381'){
      delete saved.preceding_invoice;
      delete saved.preceding_invoice_date;
      delete saved.notes.description;
     }
     fillInvoice(initialInvoice({},billingFacturxDraft(seed,saved),true,true));
     const restored=invoiceData();
     const field=document.querySelector('[data-key="discount_percent"]');
     const altered=structuredClone(restored);
     altered.lines[0].discount_percent='19';
     return {initial:accepted(initial),restored:accepted(restored),altered:accepted(altered),
      address:restored.buyer.electronic_address,rate:Number(restored.lines[0].discount_percent||0),
      readonly:field?field.readOnly:null,unchanged:saved.lines[0].discount_percent===undefined};
    },seed);
    const rate=mode==='partial'?0:Number(discountPercent);
    assert.deepEqual(result,{initial:true,restored:true,altered:false,address:'552100554_compta',rate,readonly:rate?true:null,unchanged:true},mode+' '+discountPercent);
   }
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
