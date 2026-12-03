/** Local browser regression: invoice numbering is independent from old quotes.
 * Uses the real Worker, SQLite guards and React interface with fictitious data
 * and a synthetic PDF adapter. No production service or e-mail is contacted.
 * node platform/billing-invoice-chronology-ui-test.mjs
 */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID,createHash} from 'node:crypto';
import {build} from 'esbuild';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {billingPreview} from './billing-preview.mjs';
import {quoteFixture} from './billing-quote-fixture.mjs';
import {blankSettings,calculateBilling,addBillingDays} from './billing-domain.ts';
import {billingToday} from './billing-quote-domain.ts';
import {billingCanonicalJSON,createNumberSeries} from './billing-issuance.ts';
import {billingMonthlyNumberSchema,billingNumberSQL} from './billing-monthly-number-schema.mjs';
import {migrateBilling} from './billing-schema.mjs';

const {chromium}=createRequire(process.env.PLAYWRIGHT_PACKAGE||new URL('../package.json',import.meta.url))('playwright');
const root=fileURLToPath(new URL('../',import.meta.url)),out=resolve(root,'.private/invoice-chronology-ui');
await mkdir(out,{recursive:true});
const hash=value=>createHash('sha256').update(value).digest('hex'),today=billingToday(),prefix='FAC-'+today.replaceAll('-','').slice(0,6);
function pdf(text){
 const stream='BT /F1 12 Tf 40 780 Td ('+text.replace(/[^\x20-\x7e]/g,' ').replace(/[()\\]/g,'\\$&')+') Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 let bytes='%PDF-1.4\n',offsets=[];for(const [i,object] of objects.entries()){offsets.push(Buffer.byteLength(bytes));bytes+=`${i+1} 0 obj\n${object}\nendobj\n`;}
 const start=Buffer.byteLength(bytes);return Buffer.from(bytes+`xref\n0 6\n0000000000 65535 f \n${offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`);
}
let failFirstInvoice=true;const serviceCalls=[];
const preview=await billingPreview({outboundService:async request=>{
 const url=new URL(request.url);assert.equal(url.origin,'https://billing-fixture.invalid');const payload=await request.json();
 serviceCalls.push({path:url.pathname,number:payload.number||null,quoteNumber:payload.document?.references.quoteNumber||''});
 if(url.pathname.endsWith('/preflight-pdf'))return Response.json({valid:true,snapshotSha256:hash(billingCanonicalJSON({schemaVersion:1,document:payload.document,totals:calculateBilling(payload.document)})),checks:{render:true,amounts:true}});
 if(url.pathname.endsWith('/preview-pdf'))return new Response(pdf('FICTITIOUS DRAFT'),{headers:{'Content-Type':'application/pdf'}});
 assert.ok(url.pathname.endsWith('/generate-issued-pdf'));
 if(payload.document.kind==='invoice'&&failFirstInvoice){failFirstInvoice=false;return Response.json({detail:{message:'Synthetic rendering failure'}},{status:422});}
 const bytes=pdf('FICTITIOUS '+payload.number+' - quote '+(payload.document.references.quoteNumber||''));
 return Response.json({schemaVersion:1,envelopeSha256:payload.envelopeSha256,generatorVersion:'synthetic-chronology-ui',profile:payload.document.kind==='quote'?'quote-pdf':'invoice-pdf',artifacts:[{kind:'pdf',sha256:hash(bytes),size:bytes.length,contentType:'application/pdf',base64:bytes.toString('base64')}]});
}});
const headers={Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1','Content-Type':'application/json',Cookie:preview.sessions[0].cookie};
const call=(path,method='GET',body,version)=>preview.ctx.worker.dispatchFetch('https://preview.test/api/v1/billing'+path,{method,headers:{...headers,...(version===undefined?{}:{'If-Match':String(version)})},...(body===undefined?{}:{body:JSON.stringify(body)})});
const ok=async(response,status=200)=>{assert.equal(response.status,status,await response.clone().text());return response.json();};
const read=id=>call('/documents/'+id).then(ok);
const create=async data=>{const doc=await ok(await call('/documents','POST',{id:randomUUID(),data}),201);return data.kind==='quote'?ok(await call('/documents/'+doc.id+'/number','POST',{},doc.version)):doc;};
let browser;
try{
 const template=quoteFixture('Devis historique fictif');template.issueDate=today;template.validUntil=addBillingDays(today,90);template.buyer.siren='552100554';
 const settings={...blankSettings(),seller:template.seller,paymentTerms:'30 jours',iban:'FR1420041010050500013M02606',bic:'PSSTFRPPXXX'};
 await ok(await call('/settings','PUT',{data:settings},0));
 const series={};
 for(const kind of ['quote','invoice']){
  series[kind]=await createNumberSeries(preview.ctx.db,{id:randomUUID(),issuerSiren:template.seller.siren,kind,prefix:kind==='quote'?'DEV-2610':'FAC-AAAAMM',width:3,firstValue:kind==='quote'?52:90,startDate:'1970-01-01',endDate:'9999-12-31'},'synthetic-ui');
  if(kind==='invoice')await preview.ctx.db.prepare('INSERT INTO billing_monthly_series VALUES(?)').bind(series[kind].id).run();
  await preview.ctx.db.prepare('INSERT INTO billing_default_series VALUES(?,?,?)').bind(template.seller.siren,kind,series[kind].id).run();
 }
 const next=async()=>(await preview.ctx.db.prepare('SELECT next_value FROM billing_number_series WHERE id=?').bind(series.invoice.id).first()).next_value;
 const reserveHistoricalDraft=async id=>{
  await preview.ctx.db.batch(billingMonthlyNumberSchema.filter(sql=>/billing_draft_number_guard/.test(sql)).map(sql=>preview.ctx.db.prepare(sql)));
  await preview.ctx.db.prepare(`INSERT INTO billing_draft_numbers SELECT d.id,s.id,s.issuer_siren,s.next_value,${billingNumberSQL('?')},?,?,? FROM billing_documents d JOIN billing_number_series s ON s.id=? WHERE d.id=?`).bind(today,today,today,new Date().toISOString(),'synthetic-ui',series.invoice.id,id).run();
  await migrateBilling(preview.ctx.db);
 };
 const quote=await create(template);assert.equal(quote.reservedNumber.number,'DEV-2610052');assert.equal(await next(),90);
 const compiled=await build({entryPoints:[resolve(root,'platform/client/billing.tsx')],outfile:out+'/billing.js',bundle:true,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',minify:true,write:false,external:['/platform/pdf-editor-font.ttf'],define:{'process.env.NODE_ENV':'"production"'}});
 const js=compiled.outputFiles.find(f=>f.path.endsWith('.js')).text,css=compiled.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const html=`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/platform/billing.css"><style>body{margin:0;padding:24px;background:#f7f9f8}</style><main id="app"></main><script type="module">import {mountBilling,createBillingTransport} from '/platform/billing.js';const transport=createBillingTransport({baseUrl:location.origin,getSession:async()=>"synthetic-session",isActive:()=>true});window.qaTransport=transport;mountBilling(document.querySelector('#app'),{transport,initialKind:'invoice',onLegacy:()=>{}});</script></html>`;
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const context=await browser.newContext({viewport:{width:1440,height:1050},acceptDownloads:true}),page=await context.newPage(),pageErrors=[],browserCalls=[];
 page.setDefaultTimeout(20000);page.on('pageerror',e=>pageErrors.push(e.message));page.on('request',r=>browserCalls.push(r.url()));
 await page.route('**/*',async route=>{const url=new URL(route.request().url());if(/^(blob:|data:)/.test(url.protocol))return route.continue();if(url.origin!==preview.base)return route.abort();if(url.pathname==='/'||url.pathname==='/index.html'){const response=await route.fetch();return route.fulfill({response,body:html});}if(url.pathname==='/platform/billing.js')return route.fulfill({body:js,contentType:'application/javascript'});if(url.pathname==='/platform/billing.css')return route.fulfill({body:css,contentType:'text/css'});return route.continue();});
 const nav=kind=>page.getByRole('navigation',{name:'Documents commerciaux'}).getByRole('button',{name:kind,exact:true});
 const step=async name=>{const panel=page.locator('[data-step="'+name+'"]');if(await panel.getAttribute('open')===null)await panel.locator(':scope > summary').click();};
 const finish=async()=>{const status=page.getByRole('button',{name:'Statut du document',exact:true});await page.waitForFunction(()=>{const b=document.querySelector('button[aria-label="Statut du document"]');return b&&!b.disabled;});await status.focus();await page.keyboard.press('ArrowDown');const dialog=page.getByRole('dialog',{name:'Finaliser ce document ?'});await page.waitForFunction(()=>document.querySelector('[role=menuitem][data-status=finalized]')||document.querySelector('.cdi-dialog[role=dialog]'));if(!await dialog.isVisible()){await page.getByRole('menuitem',{name:'Finalisé',exact:true}).focus();await page.keyboard.press('Enter');}await dialog.waitFor();await dialog.getByRole('button',{name:'Finaliser',exact:true}).click();};
 const saveIfDirty=async()=>{const save=page.getByRole('button',{name:'Enregistrer',exact:true});if(await save.isEnabled()){await save.click();await page.waitForFunction(()=>document.querySelector('.bill-save-state')?.textContent?.startsWith('Enregistré à'));}};
 const downloadPDF=async(number,path)=>{const wait=page.waitForEvent('download');await page.getByRole('button',{name:'Télécharger le PDF',exact:true}).click();const file=await wait;assert.equal(file.suggestedFilename(),number+'-pdf.pdf');await file.saveAs(out+'/'+path);return readFile(out+'/'+path);};
 await page.goto(preview.base);await nav('Devis').click();await page.getByRole('button',{name:'Ouvrir '+template.title,exact:true}).click();await finish();await page.getByRole('button',{name:'Télécharger le PDF',exact:true}).waitFor();
 let q=await read(quote.id);assert.equal(q.issuance.number,'DEV-2610052');assert.equal(await next(),90);
 q=await ok(await call('/documents/'+q.id+'/quote-events','POST',{id:randomUUID(),documentVersion:q.version,action:'accepted',occurredOn:today,note:'Accord fictif local'},q.quote.version),201);
 const params=new URLSearchParams({kind:'signed_quote',reference:'DEV-2610052',date:today,amountMinor:q.totals.netMinor,marketId:'',projectId:'',marketReference:''});
 await ok(await preview.ctx.worker.dispatchFetch('https://preview.test/api/v1/billing/documents/'+q.id+'/engagement?'+params,{method:'PUT',headers:{...headers,'If-Match':String(q.version),'X-Filename':'accord-fictif.pdf','Content-Type':'application/pdf'},body:pdf('FICTITIOUS SIGNED QUOTE')}),201);
 const invoiceData={...template,kind:'invoice',title:'Facture historique fictive',dueDate:addBillingDays(today,30),iban:settings.iban,bic:settings.bic,paymentTerms:settings.paymentTerms,lines:template.lines.map(l=>({...l,quantity:'1'}))};
 const legacy=await create(invoiceData);
 // Reproduce a legacy reserved draft without weakening the application runtime.
 await reserveHistoricalDraft(legacy.id);assert.equal(await next(),91);
 await page.reload();await page.getByRole('button',{name:'Ouvrir '+legacy.data.title,exact:true}).click();await saveIfDirty();const before=await read(legacy.id);
 const regularize=page.getByRole('button',{name:'Régulariser en rattachant le devis correspondant',exact:true}),dialog=page.getByRole('dialog',{name:'Régulariser le brouillon'});
 await regularize.click();const choice=dialog.getByLabel('Devis à rattacher',{exact:true});await choice.locator('option[value="'+q.id+'"]').waitFor({state:'attached'});await choice.selectOption(q.id);
 await dialog.getByText(prefix+'091',{exact:true}).waitFor();assert.doesNotMatch(await dialog.innerText(),/reprendra le numéro du devis/);await dialog.getByRole('button',{name:'Annuler',exact:true}).click();assert.deepEqual(await read(legacy.id),before);assert.equal(await next(),91);
 await regularize.click();await choice.locator('option[value="'+q.id+'"]').waitFor({state:'attached'});await choice.selectOption(q.id);await dialog.getByText(prefix+'091',{exact:true}).waitFor();
 await page.screenshot({path:out+'/independent-invoice-number.png',fullPage:true});await dialog.getByRole('button',{name:'Rattacher et régulariser',exact:true}).click();await dialog.waitFor({state:'detached'});
 let linked=await read(legacy.id);assert.equal(linked.sourceDocumentId,q.id);assert.equal(linked.data.references.quoteNumber,'DEV-2610052');assert.equal(linked.regularization.invoiceNumber,prefix+'091');assert.equal(linked.retiredNumber.number,prefix+'090');assert.equal(await next(),91);
 await step('references');assert.equal(await page.getByLabel('Référence du devis',{exact:true}).inputValue(),'DEV-2610052');assert.equal(await page.getByLabel('Référence du devis',{exact:true}).isEditable(),false);
 await finish();await page.getByRole('button',{name:'Statut du document',exact:true}).filter({hasText:'À reprendre'}).waitFor();linked=await read(legacy.id);assert.equal(linked.issuance.number,prefix+'091');assert.equal(await next(),92);
 await page.getByRole('button',{name:'Reprendre',exact:true}).click();await page.getByRole('button',{name:'Télécharger le PDF',exact:true}).waitFor();linked=await read(legacy.id);assert.equal(linked.issuance.number,prefix+'091');assert.equal(await next(),92);
 const firstPDF=await downloadPDF(prefix+'091','invoice-091.pdf');assert.ok(firstPDF.toString().includes(prefix+'091'));assert.ok(firstPDF.toString().includes('DEV-2610052'));
 const legacyIssuance=linked.issuance.id,legacyTotals=linked.totals;
 // Another invoice from the same accepted quote uses the following invoice rank.
 await page.reload();await nav('Devis').click();await page.getByRole('button',{name:'Ouvrir '+template.title,exact:true}).click();await page.getByRole('button',{name:'Créer une autre facture',exact:true}).click();
 const convert=page.getByRole('dialog',{name:'Facturer le devis'});await convert.getByLabel('Quantité à facturer — Étude et accompagnement',{exact:true}).fill('1');await convert.getByRole('button',{name:'Créer la facture',exact:true}).click();await page.locator('.bill-document-number').filter({hasText:'Brouillon'}).waitFor();
 const secondRow=await preview.ctx.db.prepare("SELECT id FROM billing_documents WHERE kind='invoice' AND source_document_id=?").bind(q.id).first();assert.ok(secondRow);let second=await read(secondRow.id);assert.equal(second.data.references.quoteNumber,'DEV-2610052');assert.equal(second.sourceDocumentId,q.id);assert.equal(await next(),92);
 assert.equal(second.followup.link.reference,'DEV-2610052');await finish();await page.getByRole('button',{name:'Télécharger le PDF',exact:true}).waitFor();second=await read(second.id);assert.equal(second.issuance.number,prefix+'092');assert.equal(await next(),93);const secondPDF=await downloadPDF(prefix+'092','invoice-092.pdf');assert.ok(secondPDF.toString().includes('DEV-2610052'));assert.equal((await read(legacy.id)).issuance.id,legacyIssuance);assert.deepEqual((await read(legacy.id)).totals,legacyTotals);
 await page.screenshot({path:out+'/second-invoice-same-quote.png',fullPage:true});
 // Rectification archives the earlier PDF while preserving the original quote
 // and its engagement. Only finalization of the replacement consumes a rank.
 const sourceSnapshot=await preview.ctx.db.prepare('SELECT * FROM billing_issuances WHERE document_id=?').bind(second.id).first();
 await page.getByRole('button',{name:'Rectifier la facture',exact:true}).click();
 const correctionDialog=page.getByRole('dialog',{name:'Rectifier avant transmission'});
 await correctionDialog.getByRole('button',{name:'Facture non transmise · Rectifier',exact:true}).click();await correctionDialog.waitFor({state:'detached'});await page.locator('.bill-document-number').filter({hasText:'Brouillon'}).waitFor();
 const archived=await read(second.id);let replacement=await read(archived.rectification.replacementId);
 const amounts=t=>({...t,lines:t.lines.map(({id,...amount})=>amount)});
 assert.equal(replacement.sourceDocumentId,q.id);assert.equal(replacement.followup.link.reference,'DEV-2610052');assert.equal(replacement.data.references.quoteNumber,'DEV-2610052');assert.deepEqual(amounts(replacement.totals),amounts(second.totals));assert.equal(replacement.rectification.parentId,second.id);assert.equal(await next(),93);
 const archivedFile=await call('/documents/'+second.id+'/files/pdf');assert.equal(archivedFile.status,200);assert.deepEqual(Buffer.from(await archivedFile.arrayBuffer()),secondPDF);
 await finish();await page.getByRole('button',{name:'Télécharger le PDF',exact:true}).waitFor();replacement=await read(replacement.id);assert.equal(replacement.issuance.number,prefix+'093');assert.equal(await next(),94);assert.deepEqual(await preview.ctx.db.prepare('SELECT * FROM billing_issuances WHERE document_id=?').bind(second.id).first(),sourceSnapshot);
 assert.equal((await read(second.id)).rectification.replacementNumber,prefix+'093');assert.equal((await read(q.id)).quote.invoices.some(i=>i.id===replacement.id),true);
 const replacementPDF=await downloadPDF(prefix+'093','invoice-093-rectified.pdf');assert.ok(replacementPDF.toString().includes('DEV-2610052'));await page.screenshot({path:out+'/rectification-preserves-links.png',fullPage:true});
 // An opaque external quote number is also only a business reference. It must
 // not create a special invoice series or copy that external reference.
 const external=await create({...invoiceData,title:'Facture devis externe fictive',references:{...invoiceData.references,quoteNumber:'260318004'}});await reserveHistoricalDraft(external.id);assert.equal(await next(),95);
 await page.reload();await page.getByRole('button',{name:'Ouvrir '+external.data.title,exact:true}).click();await saveIfDirty();await page.getByRole('button',{name:'Confirmer la référence du devis',exact:true}).click();
 const provided=page.getByRole('dialog',{name:'Confirmer la référence du devis'});await provided.getByText(prefix+'095',{exact:true}).waitFor();assert.equal(await provided.getByLabel('Référence du devis',{exact:true}).inputValue(),'260318004');await provided.getByRole('checkbox').check();await provided.getByRole('button',{name:'Confirmer et régulariser',exact:true}).click();await provided.waitFor({state:'detached'});assert.equal(await next(),95);
 await finish();await page.getByRole('button',{name:'Télécharger le PDF',exact:true}).waitFor();const externalFinal=await read(external.id);assert.equal(externalFinal.issuance.number,prefix+'095');assert.equal(externalFinal.sourceDocumentId,null);assert.equal(externalFinal.data.references.quoteNumber,'260318004');assert.equal(await next(),96);assert.equal((await preview.ctx.db.prepare('SELECT count(*) n FROM billing_external_number_series').first()).n,0);
 // A quote created later never consumes or chooses an invoice number.
 const later=await create({...template,title:'Devis suivant fictif'});assert.equal(later.reservedNumber.number,'DEV-2610053');assert.equal(await next(),96);
 assert.deepEqual(pageErrors,[]);assert.ok(browserCalls.every(url=>url.startsWith(preview.base)||/^(data:|blob:)/.test(url)));
 await writeFile(out+'/checks.json',JSON.stringify({passed:true,quoteNumber:'DEV-2610052',firstInvoice:linked.issuance.number,secondInvoice:second.issuance.number,rectificationNumber:replacement.issuance.number,externalReferenceInvoice:externalFinal.issuance.number,nextInvoiceRank:await next(),quoteReferenceAndEngagementPreserved:true,rectificationPreservesQuoteAndEngagement:true,archivedIssuanceAndPDFUnchanged:true,externalQuoteDoesNotCreateNumberSeries:true,legacyReservationRetainedInAudit:true,cancelDoesNotMutate:true,renderFailureAndRetryUsesOneNumber:true,downloadNamesAndPDFNumbersVerified:true,quoteCounterIndependent:true,pageErrors,browserCallsLocalOnly:true,serviceCalls,pdfService:'synthetic PDF adapter; native renderer unaffected'},null,2));
 console.log('PASS local invoice chronology UI: DEV-2610052 -> '+linked.issuance.number+' then '+second.issuance.number+'; retry/cancel/downloads/links verified.');
}catch(error){if(browser){for(const page of browser.contexts().flatMap(c=>c.pages())){await writeFile(out+'/failure.txt',await page.locator('body').innerText());await page.screenshot({path:out+'/failure.png',fullPage:true});}console.error(preview.requests.slice(-12));}throw error;}finally{await browser?.close();await preview.close();}
