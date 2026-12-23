import assert from 'node:assert/strict';
import {ui} from './ui-settle.mjs';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {billingPreview} from './billing-preview.mjs';
import {invoiceFixture} from './billing-payments-fixture.mjs';
import {quoteFixture,samplePDF} from './billing-quote-fixture.mjs';

const require=createRequire(process.env.PLAYWRIGHT_PACKAGE||'C:/Users/quili/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json');
const out=process.env.PORTAL_QA;assert.ok(out,'Private PORTAL_QA directory required');await mkdir(out,{recursive:true});
const preview=await billingPreview({outboundService:async()=>new Response(samplePDF(),{headers:{'Content-Type':'application/pdf'}})}),browser=await require('playwright').chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'msedge'}),headless:true});
const errors=[],checks=[];let page;
try{
 const headers={Origin:'https://app.cdinnov.eu',Cookie:preview.sessions[0].cookie,'X-CDInnov-Request':'1','Content-Type':'application/json'};
 const invoice=invoiceFixture('Facture — parcours de saisie'),quote=quoteFixture('Devis — parcours de saisie'),invalid=invoiceFixture('Facture — correction ciblée');
 invalid.buyer.electronicScheme='';invalid.buyer.postalCode='';invalid.lines[0].unitPrice='';
 const records=[];
 for(const data of [invoice,quote,invalid]){
  const id=randomUUID(),r=await preview.ctx.worker.dispatchFetch('https://preview.test/api/v1/billing/documents',{method:'POST',headers,body:JSON.stringify({id,data})});
  assert.equal(r.status,201,await r.clone().text());records.push({id,data});
 }
 const ctx=await browser.newContext({viewport:{width:1440,height:1050},locale:'fr-FR'});
 await ctx.route('**/*',r=>r.request().url().startsWith(preview.base+'/')?r.continue():r.abort());
 page=await ctx.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
 const step=id=>page.locator('.bill-step[data-step="'+id+'"]');
 const open=id=>ui.open(step(id));
 const focused=async selector=>page.waitForFunction(selector=>document.querySelector(selector)===document.activeElement,selector);
 const settle=()=>ui.still(page.locator('.bill-step-flow'));
 await page.goto(preview.base);
 for(const [index,kind] of ['invoice','quote'].entries()){
  await page.getByRole('navigation',{name:'Documents commerciaux'}).getByRole('button',{name:index?'Devis':'Factures',exact:true}).click();
  await page.getByRole('button',{name:'Ouvrir '+records[index].data.title,exact:true}).click();
  await step('document').locator(':scope>summary').focus();
  for(const [key,id] of [['ArrowDown','buyer'],['ArrowUp','document'],['End','references'],['Home','document']]){
   await page.keyboard.press(key);await focused('.bill-step[data-step="'+id+'"]>summary');
  }
  await ui.equal(()=>step('document').evaluate(el=>el.open),true,'arrow navigation does not change the open panel');
  if(!index){
   await settle();
   // Animations run ten times slower while measuring: a loaded machine still renders enough frames.
   const clock=await page.context().newCDPSession(page);await clock.send('Animation.enable');await clock.send('Animation.setPlaybackRate',{playbackRate:.1});
   const heights=await step('document').evaluate(el=>new Promise(resolve=>{
    const values=[el.getBoundingClientRect().height],started=performance.now();el.querySelector(':scope>summary').click();
    const closed=()=>values.at(-1)<values[0]-60&&values.length>10&&values.slice(-10).every(value=>value===values.at(-1));
    function sample(){values.push(el.getBoundingClientRect().height);if(!closed()&&performance.now()-started<10000)requestAnimationFrame(sample);else resolve(values);}
    requestAnimationFrame(sample);
   }));
   await clock.send('Animation.setPlaybackRate',{playbackRate:1});await clock.detach();
   assert.ok(new Set(heights.map(h=>Math.round(h))).size>3,'panel height changes progressively');
   assert.ok(heights.at(-1)<heights[0]-60,'panel actually closes');
   await open('document');await settle();
   checks.push('measured progressive panel height during closing');
  }
  // Quotes carry no payment section.
  const ids=['document','buyer','lines',...(index?[]:['conditions']),'references'],last=ids.length-1;await ui.equal(()=>page.locator('.bill-step').count(),ids.length);
  for(const [i,id] of ids.entries()){
   await ui.equal(()=>step(id).evaluate(el=>el.open),true);
   await step(id).getByRole('button',{name:'Valider',exact:true}).click();
   await ui.equal(()=>step(id).getAttribute('data-complete'),'true',kind+' '+id);
   await ui.equal(()=>step(id).evaluate(el=>el.open),false);
   await focused('.bill-step[data-step="'+(ids[i+1]||id)+'"]>summary');
   await settle();
   if(i<last)await ui.equal(()=>step(ids[i+1]).evaluate(el=>el.open),true);
   await ui.equal(()=>page.locator('.bill-step[open]').count(),i<last?1:0);
  }
  await ui.equal(()=>page.locator('.bill-step .bill-blue-check').count(),ids.length);
  await page.locator('.bill-step-flow').scrollIntoViewIfNeeded();
  await page.screenshot({path:out+'/'+kind+'-validated.png'});
  await open('document');
  const field=page.getByLabel('Objet du document',{exact:true});
  await field.fill(records[index].data.title+' modifié');
  await ui.equal(()=>step('document').getAttribute('data-complete'),'false','editing invalidates the acknowledgement');
  await ui.equal(()=>step('buyer').getAttribute('data-complete'),'true','other acknowledgements stay valid');
  await step('document').getByRole('button',{name:'Valider',exact:true}).click();await settle();
  await page.getByRole('button',{name:'Enregistrer',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.bill-save-state')?.textContent?.startsWith('Enregistré'));
  const saved=await preview.ctx.db.prepare('SELECT data_json FROM billing_documents WHERE id=?').bind(records[index].id).first();
  const data=JSON.parse(saved.data_json);assert.equal(data.title,records[index].data.title+' modifié');
  assert.deepEqual(data.lines,records[index].data.lines,'closing sections preserves line values');
  assert.deepEqual(data.buyer,records[index].data.buyer,'closing sections preserves client');
  for(const theme of ['light','dark'])for(const width of [1440,390,320]){
   await page.setViewportSize({width,height:1050});await page.evaluate(t=>CDITheme.set(t),theme);
   await open('lines');await settle();
   await ui.ok(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),kind+theme+width);
   if(width!==320)await page.screenshot({path:out+'/'+kind+'-'+theme+'-'+width+'.png'});
  }
  await page.setViewportSize({width:1440,height:1050});await page.locator('.bill-back').click();
  checks.push(kind+': '+ids.length+' sections, focus, reopening, invalidation and persistence');
 }
 await page.getByRole('navigation',{name:'Documents commerciaux'}).getByRole('button',{name:'Factures',exact:true}).click();
 await page.getByRole('button',{name:'Ouvrir '+invalid.title,exact:true}).click();await open('buyer');await settle();
 await step('buyer').getByRole('button',{name:'Valider',exact:true}).click();
 await ui.equal(()=>step('buyer').getAttribute('data-complete'),'false');await ui.equal(()=>step('buyer').evaluate(el=>el.open),true);
 await focused('[data-billing-path="buyer.postalCode"]');
 await page.locator('[data-billing-path="buyer.postalCode"]').fill('20200');
 await step('buyer').getByRole('button',{name:'Valider',exact:true}).click();await settle();
 // Electronic routing is completed later, in the Factur-X converter: it never blocks this step.
 await ui.equal(()=>step('buyer').getAttribute('data-complete'),'true');
 // A review link must reveal and focus an input inside a currently collapsed section.
 await open('document');await settle();
 await ui.equal(()=>page.locator('.bill-review').count(),0);await page.getByRole('button',{name:'Statut du document',exact:true}).click();await page.getByRole('menuitem',{name:'Finalisé',exact:true}).click();await page.getByRole('alert').filter({hasText:'Finalisation impossible : 1 point à compléter'}).waitFor();
 await page.locator('.bill-review').getByRole('button',{name:/Prestation 1 · Prix unitaire HT/}).click();
 await focused('[data-billing-path="lines.0.unitPrice"]');
 await ui.equal(()=>step('lines').evaluate(el=>el.open),true);
 await page.locator('[data-billing-path="lines.0.unitPrice"]').fill('125');
 // During closing, hidden controls must be removed from keyboard navigation.
 await step('lines').getByRole('button',{name:'Valider',exact:true}).click();
 await ui.equal(()=>step('lines').locator('.bill-step-body').getAttribute('inert'),'');
 await page.emulateMedia({reducedMotion:'reduce'});
 await open('lines');
 await ui.equal(()=>step('lines').evaluate(el=>getComputedStyle(el,'::details-content').transitionDuration),'0s');
 await ui.equal(()=>step('buyer').locator('.bill-blue-check path').evaluate(el=>getComputedStyle(el).animationName),'none');
 checks.push('invalid fields and nested disclosures; review focus; reduced motion; hidden controls inert');
 assert.deepEqual(errors,[]);
 assert.equal(preview.requests.filter(r=>/\/(issue|finalize)$/.test(r.path)).length,0);
 await writeFile(out+'/editor-checks.json',JSON.stringify({passed:true,checks,errors},null,2));
 console.log('PASS invoice/quote sections, keyboard focus, invalidation, persistence, review links and reduced motion.');
}catch(error){if(page)await page.screenshot({path:out+'/failure.png',fullPage:true});throw error;}
finally{await browser.close();await preview.close();}
