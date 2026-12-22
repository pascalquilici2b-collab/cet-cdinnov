import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {billingPreview} from './billing-preview.mjs';
import {quoteFixture} from './billing-quote-fixture.mjs';
import {blankClient,normalizeDirectory} from './billing-directory-domain.ts';
import {enrichClient} from './billing-client-match.ts';
import {draftWithSettings,blankSettings} from './billing-domain.ts';
import {outlookMessage} from './billing-outlook-message.ts';
import {clientBrands} from './billing-client-brands.ts';
const python=resolve(process.env.BILLING_TEST_PYTHON||'platform/.private/facturx-venv/Scripts/python.exe'),out=resolve('platform/.private/evolutions-20261026/mail');await mkdir(out,{recursive:true});
const require=createRequire(process.env.PLAYWRIGHT_PACKAGE||'C:/Users/quili/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json'),{chromium,expect}=require('playwright/test');
const key='synthetic-contacts-pdf-key-01234567890123456789',service=spawn(python,['-X','utf8','-m','uvicorn','cdi_facturx.api:app','--host','127.0.0.1','--port','0'],{windowsHide:true,env:{...process.env,PYTHONPATH:resolve('facturx-service'),FACTURX_API_KEY:key},stdio:['ignore','pipe','pipe']});
let preview,browser,page,log='';
try{
 const base=await new Promise((done,reject)=>{const timer=setTimeout(()=>reject(Error(log)),20000);const read=b=>{log+=b;const m=log.match(/Uvicorn running on (http:\/\/127.0.0.1:\d+)/);if(m){clearTimeout(timer);done(m[1]);}};service.stdout.on('data',read);service.stderr.on('data',read);service.once('error',reject);});
 preview=await billingPreview({bindings:{BILLING_PDF_SERVICE_URL:'https://pdf.test',BILLING_PDF_SERVICE_KEY:key},outboundService:async req=>{const path=new URL(req.url).pathname;assert.ok(['/api/billing/intervention-report','/api/billing/preview-pdf','/api/billing/preflight-pdf','/api/billing/generate-issued-pdf'].includes(path),'Unexpected outbound call: '+path);const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','X-API-Key':key},body:await req.text()});return new Response(await r.arrayBuffer(),{status:r.status,headers:r.headers});}});
 const headers={Origin:'https://app.cdinnov.eu',Cookie:preview.sessions[0].cookie,'X-CDInnov-Request':'1','Content-Type':'application/json'},call=(path,method='GET',body,version)=>preview.ctx.worker.dispatchFetch('https://local/api/v1/billing'+path,{method,headers:{...headers,...(version?{'If-Match':String(version)}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});

 const d={...quoteFixture('Facture essai évolutions'),kind:'invoice',issueDate:'2026-10-26',dueDate:'2099-11-25',validUntil:''};d.seller.siren='322556580';d.buyer.email='client@example.test';d.details={...draftWithSettings('invoice',blankSettings()).details,periods:['S1','S2'],customPeriod:'Rattrapage 2025',interventions:[{id:randomUUID(),priceId:'',label:'Accompagnement',description:'Coordination et compte rendu effectués.',days:'3'}]};d.references.project='Projet test Outlook';
 const id=randomUUID();let r=await call('/documents','POST',{id,data:d});assert.equal(r.status,201);let record=await r.json();
 const {createNumberSeries,reserveIssuance,claimIssuanceJob,completeIssuanceJob}=await import('./billing-issuance.ts'),{samplePDF}=await import('./billing-quote-fixture.mjs'),{createHash}=await import('node:crypto');
 const series={id:randomUUID(),issuerSiren:d.seller.siren,kind:'invoice',prefix:'FAC-TEST-',width:4,firstValue:1,startDate:'2020-01-01',endDate:'2099-12-31'};await createNumberSeries(preview.ctx.db,series,'fixture');const issuance=await reserveIssuance(preview.ctx.db,{id:randomUUID(),documentId:id,documentVersion:record.version,seriesId:series.id},'fixture'),lease=randomUUID();await claimIssuanceJob(preview.ctx.db,issuance.id,lease,'fixture');const bytes=samplePDF(),sha=createHash('sha256').update(bytes).digest('hex'),artifact={kind:'pdf',key:'billing/'+issuance.id+'/pdf/'+sha,sha256:sha,size:bytes.length,contentType:'application/pdf'};await(await preview.ctx.worker.getR2Bucket('CET_FILES')).put(artifact.key,bytes,{httpMetadata:{contentType:artifact.contentType}});await completeIssuanceJob(preview.ctx.db,issuance.id,lease,{schemaVersion:1,envelopeSha256:issuance.envelopeSha256,generatorVersion:'test',profile:'invoice-pdf',artifacts:[artifact]},'fixture');
 browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'msedge'}),headless:true});page=await browser.newPage({viewport:{width:1500,height:1050},locale:'fr-FR',acceptDownloads:true});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(25000);
 await page.goto(preview.base);await page.getByRole('navigation',{name:'Documents commerciaux'}).getByRole('button',{name:'Factures',exact:true}).click();await page.getByRole('button',{name:'Ouvrir '+d.title,exact:true}).click();await page.getByRole('button',{name:'Envoyer par e-mail',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Envoyer par e-mail',exact:true});await expect(dialog.locator('.bill-mail-attachment')).toHaveCount(2,{timeout:30000});await expect(dialog.getByLabel('Copie (Cc)',{exact:true})).toHaveValue('cdi@cdinnov.com');await expect(dialog.getByLabel('Message',{exact:true})).toContainText('Le relevé d’intervention relatif à la facture '+issuance.number);
 await dialog.getByRole('button',{name:'Contacts',exact:true}).click();await expect(dialog.getByText('Aucun contact enregistré dans la fiche client.',{exact:true})).toBeVisible();await page.keyboard.press('Escape');
 const options=dialog.getByRole('button',{name:'Options du brouillon Outlook',exact:true}),sentItem=dialog.getByRole('menuitem',{name:'Marquer comme envoyé dans Outlook',exact:true}),sentMenu=dialog.getByRole('menu',{name:'Options du brouillon Outlook',exact:true});
 await expect(sentItem).not.toBeVisible();await options.focus();await page.keyboard.press('ArrowDown');await expect(sentItem).toBeEnabled();await page.keyboard.press('Escape');await expect(options).toBeFocused();await expect(dialog).toBeVisible();
 await dialog.getByLabel('Joindre un certificat de dépôt Chorus',{exact:true}).check();
 for(const width of [1500,420,320]){
  await page.setViewportSize({width,height:1050});
  const box=dialog.locator('.bill-mail-certificate'),label=await box.locator('label').boundingBox(),button=await box.getByRole('button',{name:'Importer le certificat Chorus'}).boundingBox();
  assert.ok(Math.abs(label.y+label.height/2-button.y-button.height/2)<3,'Certificate label and import remain aligned');
  assert.ok(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Composer must not overflow');
  for(const theme of ['light','dark']){
   await page.evaluate(t=>CDITheme.set(t),theme);await box.screenshot({path:out+`/certificate-${width}-${theme}.png`});
   await options.click();await expect(sentMenu).toBeVisible();const menuBox=await sentMenu.boundingBox();assert.ok(menuBox.x>=0&&menuBox.x+menuBox.width<=width+1,'Draft submenu fits the viewport');
   await sentMenu.screenshot({path:out+`/draft-menu-${width}-${theme}.png`});await page.keyboard.press('Escape');
   const group=dialog.getByRole('group',{name:'Brouillon Outlook',exact:true}),mainBox=await group.locator('.bill-mail-draft').boundingBox(),arrowBox=await options.boundingBox();assert.ok(Math.abs(mainBox.x+mainBox.width-arrowBox.x)<2,'Draft and menu arrow form one joined control');
  }
 }
 await page.setViewportSize({width:1500,height:1050});
 await dialog.locator('input[type=file][accept=".pdf"]').setInputFiles({name:'Chorus.pdf',mimeType:'application/pdf',buffer:bytes});await expect(dialog.locator('.bill-mail-attachment')).toHaveCount(3);await expect(dialog.getByLabel('Message',{exact:true})).toContainText('Vous trouverez également le certificat de dépôt Chorus.');
 await dialog.getByRole('button',{name:'Retirer Chorus.pdf',exact:true}).click();await expect(dialog.getByLabel('Message',{exact:true})).not.toContainText('certificat');await expect(dialog.getByLabel('Joindre un certificat de dépôt Chorus',{exact:true})).not.toBeChecked();
 await dialog.locator('input[type=file][multiple]').setInputFiles({name:'Complement.pdf',mimeType:'application/pdf',buffer:bytes});await expect(dialog.locator('.bill-mail-attachment')).toHaveCount(3);await dialog.getByRole('button',{name:'Retirer Complement.pdf',exact:true}).click();
 for(const theme of ['light','dark']){await page.evaluate(t=>CDITheme.set(t),theme);await dialog.screenshot({path:out+'/mail-'+theme+'.png'});}const pending=page.waitForEvent('download');await dialog.getByRole('button',{name:'Télécharger le message',exact:true}).click();await(await pending).saveAs(out+'/message.eml');const text=await readFile(out+'/message.eml','utf8');assert.match(text,/Cc: cdi@cdinnov.com/);assert.doesNotMatch(text,/Bcc:/);assert.equal((text.match(/Content-Disposition: attachment/g)||[]).length,2);
 assert.equal((await(await call('/documents/'+id)).json()).sentAt,null);
 // A user may attach the certificate in Outlook: local preparation must not block their attestation.
 await dialog.getByLabel('Joindre un certificat de dépôt Chorus',{exact:true}).check();
 await dialog.locator('.bill-mail-toolbar').screenshot({path:out+'/manual-confirmation.png'});
 await options.click();await sentItem.click();await expect(sentMenu).not.toBeVisible();await expect(options).toBeEnabled();await options.click();await expect(dialog.getByRole('menuitem',{name:'Envoi confirmé',exact:true})).toBeDisabled();await page.keyboard.press('Escape');assert.ok((await(await call('/documents/'+id)).json()).sentAt);await dialog.getByRole('button',{name:'Fermer',exact:true}).click();await expect(page.getByRole('button',{name:'Statut du document',exact:true})).toContainText('Envoyée');
 const delivery=await preview.ctx.db.prepare('SELECT provider_id FROM billing_email_deliveries WHERE document_id=?').bind(id).first();assert.equal(delivery.provider_id,'outlook-manual-confirmation');
 const qid=randomUUID(),qd={...quoteFixture('Devis confirmation Outlook'),issueDate:'2026-10-26',validUntil:'2027-01-26'};qd.buyer.email='client@example.test';
 let qr=await call('/documents','POST',{id:qid,data:qd});assert.equal(qr.status,201);const q=await qr.json();const {quoteFixtureTools}=await import('./billing-quote-fixture.mjs'),qt=await quoteFixtureTools(preview.ctx,preview.sessions[0].cookie);await qt.finalize(q);
 await page.reload();await page.getByRole('navigation',{name:'Documents commerciaux'}).getByRole('button',{name:'Devis',exact:true}).click();await page.getByRole('button',{name:'Ouvrir '+qd.title,exact:true}).click();await page.getByRole('button',{name:'Envoyer par e-mail',exact:true}).click();await expect(dialog.locator('.bill-mail-attachment')).toHaveCount(1);
 // Also available after reopening, without creating a fresh local draft or contacting Microsoft.
 await options.click();await expect(sentItem).toBeEnabled();await sentItem.click();await expect(sentMenu).not.toBeVisible();await expect(options).toBeEnabled();assert.equal((await(await call('/documents/'+qid)).json()).quote.state,'sent');
 await dialog.getByRole('button',{name:'Fermer',exact:true}).click();await page.getByRole('button',{name:'Envoyer par e-mail',exact:true}).click();await options.click();await expect(dialog.getByRole('menuitem',{name:'Envoi confirmé',exact:true})).toBeDisabled();assert.equal((await preview.ctx.db.prepare('SELECT count(*) n FROM billing_email_deliveries WHERE document_id=?').bind(qid).first()).n,1);
 assert.deepEqual(errors,[]);console.log('Outlook : confirmation manuelle facture/devis sans envoi, statut conservé à la réouverture, Chorus aligné en clair/sombre et 320/420/1500 px, relevé et pièces vérifiés.');
}catch(e){if(page){await page.screenshot({path:out+'/failure.png',fullPage:true}).catch(()=>{});await writeFile(out+'/failure.txt',await page.locator('body').innerText());}throw e;}finally{await browser?.close();await preview?.close();service.kill();}
