import assert from 'node:assert/strict';
import {ui} from './ui-settle.mjs';
import {createRequire} from 'node:module';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {billingPreview} from './billing-preview.mjs';
import {automaticNumberSeries} from './billing-numbering.ts';
import {quoteFixture,quoteFixtureTools,samplePDF} from './billing-quote-fixture.mjs';
const require=createRequire(process.env.PLAYWRIGHT_PACKAGE||'C:/Users/quili/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json');
const out=process.env.PORTAL_QA;assert.ok(out);await mkdir(out,{recursive:true});
const preview=await billingPreview({outboundService:async()=>new Response(samplePDF(),{headers:{'Content-Type':'application/pdf'}})}),browser=await require('playwright').chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'msedge'}),headless:true});
let debugPage;
try{
 const {create,call,send,input,finalize}=await quoteFixtureTools(preview.ctx,preview.sessions[0].cookie,{endDate:'2020-12-31'});
 let source=await create(quoteFixture('Accompagnement du projet Horizon'));source=await (await send(source,input(source,'accepted','Accord initial par e-mail','2020-01-02'))).json();
 const sourceIssued=await preview.ctx.db.prepare('SELECT * FROM billing_issuances WHERE document_id=?').bind(source.id).first();
 const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'fr-FR'});await context.route('**/*',route=>route.request().url().startsWith(preview.base+'/')?route.continue():route.abort());
 const page=await context.newPage(),errors=[],reactWarnings=[];debugPage=page;page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(/unique.*key|same key|React error|Each child/i.test(m.text()))reactWarnings.push(m.text());});page.setDefaultTimeout(20000);
 const nav=name=>page.getByRole('navigation',{name:'Documents commerciaux'}).getByRole('button',{name,exact:true});
 const panel=page.getByRole('region',{name:'Versions du devis'}),follow=page.getByRole('region',{name:'Suivi du devis'});
 const get=id=>call('/documents/'+id).then(r=>r.json());
 const save=async()=>{await page.getByRole('button',{name:'Enregistrer',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.bill-save-state')?.textContent?.startsWith('Enregistré'));};
 const step=async(id)=>{const section=page.locator('[data-step="'+id+'"]');await ui.open(section);};
 const version=async n=>{await panel.getByRole('combobox',{name:'Version du devis',exact:true}).click();await page.getByRole('option',{name:new RegExp('^Version '+n)}).click();};
 const invoicing=page.getByRole('button',{name:'Créer la facture',exact:true});
 await page.goto(preview.base);await nav('Devis').click();await page.getByRole('button',{name:'Ouvrir Accompagnement du projet Horizon',exact:true}).click();await panel.getByRole('button',{name:'Préparer une nouvelle version',exact:true}).click();
 const reason=panel.getByLabel('Motif de la nouvelle version',{exact:true});await ui.equal(()=>panel.count(),1);await ui.equal(()=>reason.evaluate(e=>document.activeElement===e),true);await reason.fill('Ajout d’une journée d’accompagnement');
 page.once('dialog',d=>d.dismiss());await nav('Clients').click();await ui.equal(()=>reason.inputValue(),'Ajout d’une journée d’accompagnement');
 let lost=false;await page.route('**/api/v1/billing/documents/*/revise',async route=>{if(!lost){lost=true;await route.fetch();await route.abort('connectionfailed');}else await route.continue();});
 await panel.getByRole('button',{name:'Créer la nouvelle version',exact:true}).click();await panel.getByRole('alert').waitFor();await ui.equal(()=>reason.inputValue(),'Ajout d’une journée d’accompagnement');await panel.getByRole('button',{name:'Créer la nouvelle version',exact:true}).click();await page.locator('.cdi-action-success,.cdi-button-success').filter({hasText:'Nouvelle version créée'}).waitFor();
 await ui.equal(()=>page.getByLabel('Validité du devis (mois)',{exact:true}).inputValue(),'');await ui.equal(()=>page.getByLabel('Client — Raison sociale',{exact:true}).inputValue(),source.data.buyer.name);let current=await get((await get(source.id)).quote.revision.currentId);assert.equal(current.quote.revision.ordinal,2);
 assert.equal((await preview.ctx.db.prepare('SELECT count(*) n FROM billing_quote_revisions WHERE root_document_id=?').bind(source.id).first()).n,1);
 await page.getByLabel('Validité du devis (mois)',{exact:true}).fill('3');await step('lines');await page.getByLabel('Quantité',{exact:true}).fill('4');await save();current=await get(current.id);assert.equal(current.totals.grossMinor,'360000');
 await panel.locator('summary').filter({hasText:'Toutes les versions'}).click();await panel.getByRole('button',{name:'Ouvrir la version 1',exact:true}).click();await panel.getByRole('heading',{name:'Version précédente',exact:true}).waitFor();await ui.equal(()=>invoicing.count(),0);await ui.equal(()=>follow.getByRole('button',{name:'Corriger la réponse',exact:true}).count(),0);
 await version(2);await step('lines');await page.getByLabel('Quantité',{exact:true}).waitFor();await ui.equal(()=>page.getByLabel('Quantité',{exact:true}).inputValue(),'4');
 console.log('OK Révision créée après réponse perdue sans doublon, garde de saisie, copie indépendante et navigation des versions');

 await panel.getByRole('button',{name:'Abandonner cette révision',exact:true}).click();await panel.getByLabel('Motif de l’abandon',{exact:true}).fill('Le client maintient le périmètre initial');
 assert.equal((await call('/documents/'+current.id,'PUT',{data:{...current.data,title:'Version ajustée dans une autre session'}},{'If-Match':String(current.version)})).status,200);
 await panel.getByRole('button',{name:'Confirmer l’abandon',exact:true}).click();await panel.getByRole('button',{name:'Actualiser les versions',exact:true}).click();await ui.equal(()=>panel.getByLabel('Motif de l’abandon',{exact:true}).inputValue(),'Le client maintient le périmètre initial');await panel.getByRole('button',{name:'Confirmer l’abandon',exact:true}).click();await panel.getByRole('heading',{name:'Révision abandonnée',exact:true}).waitFor();await ui.equal(()=>page.getByLabel('Objet du document',{exact:true}).count(),0);await ui.equal(()=>page.getByRole('button',{name:'Finaliser',exact:true}).count(),0);
 await version(1);await follow.getByText('Accepté',{exact:true}).waitFor();await ui.equal(()=>page.getByRole('button',{name:'Lier un engagement',exact:true}).isEnabled(),true);
 await nav('Devis').click();await page.getByLabel('Filtrer par statut').selectOption('abandoned');await page.getByRole('button',{name:'Ouvrir Version ajustée dans une autre session',exact:true}).click();await panel.getByRole('heading',{name:'Révision abandonnée',exact:true}).waitFor();await version(1);
 console.log('OK Abandon avec conflit sans perte, ancienne version restaurée et brouillon abandonné consultable');

 await panel.getByRole('button',{name:'Préparer une nouvelle version',exact:true}).click();await reason.fill('Périmètre confirmé après échanges');await panel.getByRole('button',{name:'Créer la nouvelle version',exact:true}).click();await page.getByLabel('Validité du devis (mois)',{exact:true}).fill('3');await step('lines');await page.getByLabel('Quantité',{exact:true}).fill('5');await save();current=await get((await get(source.id)).quote.revision.currentId);assert.equal(current.quote.revision.ordinal,3);
 await panel.locator('summary').filter({hasText:'Toutes les versions'}).click();await panel.getByRole('button',{name:'Ouvrir la version 1',exact:true}).waitFor();await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:join(out,'devis-revisions-desktop.png'),fullPage:true});
 await page.evaluate(()=>CDITheme.set('dark'));await page.setViewportSize({width:390,height:844});await panel.getByRole('button',{name:'Abandonner cette révision',exact:true}).click();await panel.getByLabel('Motif de l’abandon',{exact:true}).fill('Motif de démonstration');await panel.screenshot({path:join(out,'devis-revisions-mobile-dark.png')});await ui.equal(()=>page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);await page.setViewportSize({width:320,height:800});await ui.equal(()=>page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);page.once('dialog',d=>d.accept());await panel.getByRole('button',{name:'Annuler',exact:true}).click();
 // The revision takes its number from the automatic series of its own date.
 current=await finalize(current,await automaticNumberSeries(preview.ctx.db,current.data,'direction@example.test'));await page.setViewportSize({width:1440,height:1000});await page.evaluate(()=>CDITheme.set('light'));await nav('Devis').click();await page.getByLabel('Filtrer par statut').selectOption('all');await page.getByRole('button',{name:'Ouvrir Accompagnement du projet Horizon',exact:true}).click();await follow.waitFor();await ui.equal(()=>invoicing.count(),0);
 await follow.getByRole('button',{name:'Enregistrer un accord',exact:true}).click();await follow.getByLabel('Origine de l’accord',{exact:true}).selectOption('Devis signé');await follow.getByRole('button',{name:'Enregistrer le suivi',exact:true}).click();await follow.getByText('Accepté',{exact:true}).waitFor();await ui.equal(()=>invoicing.count(),0,'an accepted quote still needs its commitment');
 await page.getByRole('button',{name:'Lier un engagement',exact:true}).click();const commitment=page.getByRole('dialog',{name:'Lier un engagement',exact:true});await commitment.getByLabel('Type d’engagement').selectOption('signed_quote');await commitment.getByLabel('Pièce d’engagement').setInputFiles({name:'Devis signé.pdf',mimeType:'application/pdf',buffer:samplePDF()});await commitment.getByRole('button',{name:'Joindre l’engagement',exact:true}).click();
 await invoicing.click();await page.getByRole('dialog',{name:'Facturer le devis',exact:true}).getByRole('button',{name:'Créer la facture',exact:true}).click();await page.locator('.cdi-action-success,.cdi-button-success').filter({hasText:'Facture créée'}).waitFor();
 const finalSource=await get(source.id);assert.ok(finalSource.quote.invoice);assert.deepEqual(await preview.ctx.db.prepare('SELECT * FROM billing_issuances WHERE document_id=?').bind(source.id).first(),sourceIssued);
 assert.deepEqual(errors,[]);assert.deepEqual(reactWarnings,[]);console.log('OK Versions numérotées, accord distinct avant facture, mobile 390/320, historique et PDF source conservés');console.log(JSON.stringify({javascriptErrors:errors,reactWarnings,apiRequests:preview.requests.length,screenshots:out}));
}catch(error){if(debugPage){await debugPage.screenshot({path:join(out,'failure.png'),fullPage:true});console.error((await debugPage.locator('[data-react-billing]').innerText()).slice(0,6500));}throw error;}finally{await browser.close();await preview.close();}
