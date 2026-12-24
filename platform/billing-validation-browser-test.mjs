import assert from 'node:assert/strict';
import {ui} from './ui-settle.mjs';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {billingPreview} from './billing-preview.mjs';
import {samplePDF} from './billing-quote-fixture.mjs';
import {invoiceFixture} from './billing-payments-fixture.mjs';
const require=createRequire(process.env.PLAYWRIGHT_PACKAGE||'C:/Users/quili/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json');
const {chromium}=require('playwright'),out=process.env.PORTAL_QA;
assert.ok(out,'Private PORTAL_QA output directory required');await mkdir(out,{recursive:true});
const preview=await billingPreview({outboundService:async()=>new Response(samplePDF(),{headers:{'Content-Type':'application/pdf'}})}),browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'msedge'}),headless:true}),errors=[];let page;
try{
 const data=invoiceFixture('Vérification guidée — document fictif'),id=randomUUID();
 data.seller.electronicScheme='';data.legalNotes.penalties='';data.buyer.siren='';data.buyer.siret='123';
 data.lines.push({...data.lines[0],id:randomUUID(),description:'Deuxième prestation',unitPrice:''},{...data.lines[0],id:randomUUID(),description:'Troisième prestation',discountPercent:'120'});
 const created=await preview.ctx.worker.dispatchFetch('https://preview.example/api/v1/billing/documents',{method:'POST',headers:{Origin:'https://app.cdinnov.eu',Cookie:preview.sessions[0].cookie,'X-CDInnov-Request':'1','Content-Type':'application/json'},body:JSON.stringify({id,data})});assert.equal(created.status,201);
 const context=await browser.newContext({viewport:{width:1550,height:1100},locale:'fr-FR',reducedMotion:'no-preference'});
 await context.route('**/*',route=>route.request().url().startsWith(preview.base+'/')||route.request().url().startsWith('data:')?route.continue():route.abort());
 page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/React|flushSync|unmount/i.test(m.text()))errors.push(m.text());});
 const field=path=>page.locator('[data-billing-path="'+path+'"]');
 const focused=async path=>await ui.equal(()=>field(path).evaluate(el=>el===document.activeElement),true,'focus '+path);
 const review=()=>page.getByRole('region',{name:'Vérification du document',exact:true});
 const step=section=>page.locator('.bill-step[data-step="'+section+'"]');
 const complete=async(section,value)=>await ui.equal(()=>step(section).getAttribute('data-complete'),String(value),'completion of '+section);
 const reveal=section=>ui.open(step(section));
 const finalize=async()=>{await page.getByRole('button',{name:'Statut du document',exact:true}).click();await page.getByRole('menuitem',{name:'Finalisé',exact:true}).click();};
 const point=label=>review().getByRole('button',{name:label});
 const save=async()=>{await page.getByRole('button',{name:'Enregistrer',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.bill-save-state')?.textContent?.startsWith('Enregistré'));};
 await page.goto(preview.base);await page.getByRole('navigation',{name:'Documents commerciaux'}).getByRole('button',{name:'Factures',exact:true}).click();await page.getByRole('button',{name:'Ouvrir '+data.title,exact:true}).click();
 // Completion is an explicit acknowledgement since the step editor (billing-editor-motion covers it).
 for(const section of ['document','buyer','lines','conditions','references'])await complete(section,false);
 await ui.equal(()=>page.locator('[aria-invalid=true]').count(),0,'no errors on untouched opening');await ui.equal(()=>review().count(),0,'review stays out of the editor until finalisation is requested');
 // A click waits for the field to be displayed: the opening animation hides it for its first frames, where focus() is lost.
 await reveal('lines');await field('lines.1.unitPrice').click();await focused('lines.1.unitPrice');await field('lines.1.unitPrice').press('Tab');await ui.equal(()=>field('lines.1.unitPrice').getAttribute('aria-invalid'),'true');
 await finalize();await page.getByRole('alert').filter({hasText:'Finalisation impossible : 3 points à compléter'}).waitFor();
 await point(/^SIRET/).waitFor();await ui.equal(()=>page.getByRole('dialog').count(),0,'no confirmation before correction');
 // Electronic routing and legal notes no longer block the ordinary PDF (inspectDocumentReadiness).
 await ui.equal(()=>point(/^Type d’adresse électronique/).count(),0);await ui.equal(()=>point(/^Pénalités de retard/).count(),0);
 assert.equal(preview.requests.filter(r=>r.path.endsWith('/issue')).length,0);
 await point(/^SIRET/).click();await focused('buyer.siret');
 await ui.equal(()=>field('buyer.siret').evaluate(el=>{let p=el.parentElement;while(p){if(p.tagName==='DETAILS'&&!p.open)return false;p=p.parentElement;}return true;}),true);
 await ui.until(async()=>{const descriptions=await field('buyer.siret').evaluate(el=>(el.getAttribute('aria-describedby')||'').split(' ').map(id=>document.getElementById(id)?.textContent));
  assert.ok(descriptions.some(text=>text?.includes('le SIRET comporte 14 chiffres')),JSON.stringify(descriptions));});
 await field('buyer.siret').fill('');await ui.equal(()=>field('buyer.siret').getAttribute('aria-invalid'),null);await focused('buyer.siret');
 await ui.equal(()=>point(/^SIRET/).count(),0);
 await review().scrollIntoViewIfNeeded();await page.screenshot({path:join(out,'validation-desktop.png'),fullPage:false});
 console.log('OK delayed inline guidance, nested disclosure focus, hints and no issuance before correction');

 // Links must reveal the editor on mobile before moving keyboard focus.
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Aperçu',exact:true}).click();
 await ui.equal(()=>page.locator('.bill-workspace .bill-editor').isVisible(),false);
 await point(/^Prestation 3 · Remise/).click();await focused('lines.2.discountPercent');
 await ui.equal(()=>page.getByRole('button',{name:'Saisie',exact:true}).getAttribute('aria-pressed'),'true');
 await ui.equal(()=>field('lines.2.discountPercent').evaluate(el=>getComputedStyle(el).fontSize),'16px');
 await field('lines.2.discountPercent').fill('10');
 // Removing a preceding line must not redirect validation to its old index.
 await page.getByRole('button',{name:'Supprimer la prestation 1',exact:true}).click();
 await point(/^Prestation 1 · Prix unitaire HT/).click();await focused('lines.0.unitPrice');
 await ui.equal(()=>field('lines.0.description').inputValue(),'Deuxième prestation');
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>CDITheme.set(theme),theme);
  for(const width of [390,320]){
   await page.setViewportSize({width,height:844});
   await point(/^Prestation 1 · Prix unitaire HT/).click();await focused('lines.0.unitPrice');
   await ui.ok(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow '+theme+' '+width);
   await ui.equal(()=>field('lines.0.unitPrice').locator('..').locator('.bill-field-error').evaluate(el=>getComputedStyle(el).color),theme==='dark'?'rgb(255, 181, 168)':'rgb(153, 59, 47)');
   if(width===390)await page.screenshot({path:join(out,'validation-mobile-'+theme+'.png'),fullPage:false});
  }
 }
 await save();const stored=await preview.ctx.db.prepare('SELECT data_json,version FROM billing_documents WHERE id=?').bind(id).first();
 assert.equal(stored.version,2);assert.equal(JSON.parse(stored.data_json).lines[0].unitPrice,'','unfinished draft still saved');
 await field('lines.0.unitPrice').fill('125,50');await focused('lines.0.unitPrice');await review().waitFor({state:'detached'});
 await step('lines').getByRole('button',{name:'Valider',exact:true}).click();await complete('lines',true);
 await reveal('lines');await field('lines.0.unitPrice').fill('-1');await complete('lines',false);await review().getByText('1 point à compléter',{exact:true}).waitFor();
 await step('lines').getByRole('button',{name:'Valider',exact:true}).click();await complete('lines',false);
 await field('lines.0.unitPrice').fill('125,50');await complete('lines',true); // Same content as the acknowledged one.
 await ui.equal(()=>page.locator('[aria-invalid=true]').count(),0);await save();
 await finalize();await page.getByRole('dialog').getByRole('button',{name:'Finaliser',exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Annuler',exact:true}).click();
 assert.equal((await preview.ctx.db.prepare('SELECT count(*) AS n FROM billing_issuances').first()).n,0);
 await page.locator('.bill-back').click();await page.getByRole('button',{name:'Nouvelle facture',exact:true}).click();
 await page.getByLabel('Objet du document',{exact:true}).waitFor();
 await ui.equal(()=>page.locator('[aria-invalid=true]').count(),0,'review state reset for a different document');
 await ui.equal(()=>review().count(),0);
 console.log('OK mobile preview-to-field navigation, line removal, light/dark at 320/390 px, unfinished persistence and live readiness');
 assert.deepEqual(errors,[]);console.log('PASS guided-validation browser checks; '+preview.requests.length+' API requests');
}catch(error){if(page)await page.screenshot({path:join(out,'validation-failure.png'),fullPage:true});throw error;}
finally{await browser.close();await preview.close();}
