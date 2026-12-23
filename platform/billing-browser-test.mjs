import assert from 'node:assert/strict';
import {ui} from './ui-settle.mjs';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {billingPreview} from './billing-preview.mjs';
import {quoteFixture,quoteFixtureTools,samplePDF} from './billing-quote-fixture.mjs';
const require=createRequire(process.env.PLAYWRIGHT_PACKAGE||'C:/Users/quili/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json');
const {chromium}=require('playwright');
const out=process.env.PORTAL_QA;assert.ok(out,'Private PORTAL_QA output directory required');await mkdir(out,{recursive:true});
const preview=await billingPreview({bindings:{BILLING_PDF_SERVICE_URL:'',BILLING_PDF_SERVICE_KEY:''}}),browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'msedge'}),headless:true});
const errors=[],warnings=[],step=message=>console.log('OK '+message);let activePage;
try{
 const context=await browser.newContext({viewport:{width:1550,height:1100},locale:'fr-FR'});
 await context.route('**/*',route=>route.request().url().startsWith(preview.base+'/')||route.request().url().startsWith('data:')?route.continue():route.abort());
 const page=activePage=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/React|flushSync|unmount/i.test(m.text()))warnings.push(m.text());});
 const downloads=[];page.on('download',download=>downloads.push(download));
 const saved=()=>page.waitForFunction(()=>document.querySelector('.bill-save-state')?.textContent?.startsWith('Enregistré'));
 const save=async()=>{await page.getByRole('button',{name:'Enregistrer',exact:true}).click();await saved();};
 const reveal=async section=>{const step=page.locator('.bill-step[data-step="'+section+'"]');await ui.open(step);};
 const navigate=name=>page.locator('.bill-nav').getByRole('button',{name,exact:true}).click();
 const records=async()=> (await preview.ctx.db.prepare('SELECT * FROM billing_documents ORDER BY created_at,id').all()).results;
 const expectTitle=async value=>await ui.equal(()=>page.getByLabel('Objet du document',{exact:true}).inputValue(),value);
 await page.goto(preview.base);await page.locator('[data-react-billing]').waitFor();await navigate('Factures');
 await page.locator('[data-imported-invoice="invoice-1"]').waitFor();await ui.equal(()=>page.locator('.bill-list-table tbody tr').count(),2);
 step('Démarrage réel du portail et liste de facturation');
 await ui.equal(()=>page.locator('[data-react-finance]').count(),0);
 await page.getByRole('button',{name:'Nouvelle facture',exact:true}).first().click();
 await page.getByLabel('Objet du document',{exact:true}).waitFor();
 // A PDF is only downloaded once issued (03c10a1): a draft offers none.
 await ui.equal(()=>page.getByRole('button',{name:/Télécharger le PDF/}).count(),0);
 await page.getByLabel('Objet du document',{exact:true}).fill('Accompagnement technique — octobre');
 await ui.match(()=>page.locator('.bill-paper-grand').innerText(),/À compléter/);
 // The issuer comes from the settings and is no longer typed in each document.
 await ui.equal(()=>page.getByLabel('Émetteur — Raison sociale',{exact:true}).count(),0);await reveal('buyer');
 await page.getByRole('button',{name:'Choisir dans le carnet clients',exact:true}).click();await page.getByRole('dialog',{name:'Choisir un client',exact:true}).getByRole('button',{name:'Choisir Client fictif',exact:true}).click();
 await page.getByLabel('Client — Adresse',{exact:true}).fill('2 avenue du Test');
 await page.getByLabel('Client — Code postal',{exact:true}).fill('20200');
 await page.getByLabel('Client — Ville',{exact:true}).fill('Bastia');
 await reveal('lines');await page.getByLabel('Description',{exact:true}).fill('Suivi de projet et assistance technique');
 await page.getByLabel('Quantité',{exact:true}).fill('3,875');
 await page.getByLabel('Prix unitaire HT (€)',{exact:true}).fill('620');
 await ui.match(async()=>(await page.locator('.bill-paper-grand').innerText()).replace(/[\u00a0\u202f]/g,' '),/2 883,00 €/);
 await reveal('document');await page.getByLabel('Date du document',{exact:true}).fill('2026-10-20');await page.getByLabel('Date d’échéance',{exact:true}).fill('2026-11-20');
 await save();let rows=await records();assert.equal(rows.length,1);const firstId=rows[0].id;
 assert.equal(JSON.parse(rows[0].totals_json).grossMinor,'288300');
 await expectTitle('Accompagnement technique — octobre');assert.equal(downloads.length,0);await ui.equal(async()=>(await records())[0].version,2);
 await page.locator('.bill-editor').evaluate(el=>el.scrollTop=0);await page.screenshot({path:join(out,'billing-editor-desktop.png'),fullPage:true});
 await page.evaluate(()=>{CDITheme.set('dark');window.scrollTo(0,0);});
 await ui.equal(()=>page.locator('.bill-paper').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
 await ui.equal(()=>page.locator('.bill-paper-ref-subject dd').evaluate(el=>getComputedStyle(el).color),'rgb(35, 60, 52)');
 await ui.notEqual(()=>page.getByLabel('Objet du document',{exact:true}).evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
 await page.screenshot({path:join(out,'billing-editor-dark.png'),fullPage:false});await page.evaluate(()=>CDITheme.set('light'));
 step('Création avec aperçu, données client, quantités fractionnées, sauvegarde réelle');

 await page.getByLabel('Objet du document',{exact:true}).fill('Ma saisie non enregistrée');
 page.once('dialog',dialog=>dialog.dismiss());await page.evaluate(()=>setView('dashboard'));
 await ui.equal(()=>page.evaluate(()=>currentView),'facturier');await expectTitle('Ma saisie non enregistrée');
 page.once('dialog',dialog=>dialog.dismiss());await page.locator('.bill-nav').getByRole('button',{name:/^Devis/}).click();await expectTitle('Ma saisie non enregistrée');
 const serverData={...JSON.parse(rows[0].data_json),title:'Modification dans un autre onglet'};
 const external=await preview.ctx.worker.dispatchFetch('https://preview.example/api/v1/billing/documents/'+firstId,{method:'PUT',headers:{Origin:'https://app.cdinnov.eu',Cookie:preview.sessions[0].cookie,'X-CDInnov-Request':'1','Content-Type':'application/json','If-Match':'2'},body:JSON.stringify({data:serverData})});assert.equal(external.status,200);
 await page.getByRole('button',{name:'Enregistrer',exact:true}).click();await page.getByRole('alert').filter({hasText:'Ce document a changé'}).waitFor();await expectTitle('Ma saisie non enregistrée');
 await page.getByRole('button',{name:'Conserver dans un nouveau brouillon',exact:true}).click();await saved();
 rows=await records();assert.equal(rows.length,2);assert.equal(JSON.parse(rows.find(r=>r.id===firstId).data_json).title,'Modification dans un autre onglet');
 await page.locator('.bill-back').click();await page.getByLabel('Rechercher un document',{exact:true}).fill('Ma saisie');
 await page.waitForFunction(()=>document.querySelectorAll('.bill-list-table tbody tr').length===1);
 await page.getByRole('button',{name:'Ouvrir Ma saisie non enregistrée',exact:true}).click();await expectTitle('Ma saisie non enregistrée');
 step('Navigation protégée, conflit réel sans perte, copie indépendante, recherche et réouverture');

 // Settings use their own optimistic version and are copied only into new documents.
 const settingsButton=()=>page.getByRole('button',{name:'Paramètres de facturation',exact:true});
 const settingsPanel=()=>page.getByRole('region',{name:'Paramètres de facturation',exact:true});
 const fetchSettings=async()=>{
  const response=await preview.ctx.worker.dispatchFetch('https://preview.example/api/v1/billing/settings',{headers:{Origin:'https://app.cdinnov.eu',Cookie:preview.sessions[0].cookie,'X-CDInnov-Request':'1'}});
  assert.equal(response.status,200);return response.json();
 };
 const saveDefaults=async()=>{await page.getByRole('button',{name:'Enregistrer les paramètres',exact:true}).click();await page.getByRole('status').filter({hasText:'Paramètres enregistrés'}).first().waitFor();};
 const existingBeforeSettings=(await records()).find(r=>r.id===firstId).data_json;
 await settingsButton().click();await settingsPanel().getByLabel('Émetteur — Raison sociale',{exact:true}).fill('Entreprise des paramètres');
 await page.getByLabel('Émetteur — Adresse',{exact:true}).fill('8 rue des Paramètres');
 await page.getByLabel('Émetteur — Code postal',{exact:true}).fill('20000');await page.getByLabel('Émetteur — Ville',{exact:true}).fill('Ajaccio');
 await page.getByLabel('Émetteur — SIREN',{exact:true}).fill('123456789');await page.getByLabel('Émetteur — SIRET',{exact:true}).fill('12345678900012');
 await page.getByLabel('Émetteur — N° de TVA',{exact:true}).fill('FR00123456789');
 await settingsPanel().locator('summary').filter({hasText:'Adresse de facturation électronique'}).click();
 await page.getByLabel('Émetteur — Adresse de facturation électronique',{exact:true}).fill('123456789');
 await page.getByLabel('Émetteur — Type d’adresse électronique',{exact:true}).fill('0225');
 await page.getByLabel('Conditions de paiement',{exact:true}).fill('Règlement de démonstration à 30 jours');
 await page.getByLabel('IBAN',{exact:true}).fill('FR7630006000011234567890189');await page.getByLabel('BIC',{exact:true}).fill('AGRIFRPP');
 await settingsPanel().locator('summary').filter({hasText:'Mentions de paiement'}).click();
 await page.getByLabel('Indemnité de recouvrement',{exact:true}).fill('Mention de recouvrement de démonstration');
 await page.getByLabel('Pénalités de retard',{exact:true}).fill('Mention de pénalités de démonstration');
 await page.getByLabel('Escompte',{exact:true}).fill('Mention d’escompte de démonstration');
 await saveDefaults();const settingsV1=await fetchSettings();assert.equal(settingsV1.version,1);assert.equal(settingsV1.data.seller.electronicScheme,'0225');
 await ui.equal(async()=>(await records()).find(r=>r.id===firstId).data_json,existingBeforeSettings);
 await page.reload();await page.locator('[data-react-billing]').waitFor();await settingsButton().click();
 await ui.equal(()=>page.getByLabel('Émetteur — Raison sociale',{exact:true}).inputValue(),'Entreprise des paramètres');
 await ui.equal(()=>page.getByLabel('Conditions de paiement',{exact:true}).inputValue(),'Règlement de démonstration à 30 jours');await ui.equal(()=>page.getByLabel('IBAN',{exact:true}).inputValue(),'FR7630006000011234567890189');
 await settingsPanel().locator('summary').filter({hasText:'Adresse de facturation électronique'}).click();
 await ui.equal(()=>page.getByLabel('Émetteur — Adresse de facturation électronique',{exact:true}).inputValue(),'123456789');
 await settingsPanel().locator('summary').filter({hasText:'Mentions de paiement'}).click();
 await ui.equal(()=>page.getByLabel('Escompte',{exact:true}).inputValue(),'Mention d’escompte de démonstration');
 await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:join(out,'billing-settings-desktop.png'),fullPage:true});
 for(const theme of ['dark','light']){
  await page.evaluate(theme=>CDITheme.set(theme),theme);
  for(const width of [390,320]){
   await page.setViewportSize({width,height:844});
   await ui.ok(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Settings overflow '+theme+' '+width);
   if(width===390){await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:join(out,'billing-settings-mobile-'+theme+'.png'),fullPage:true});}
  }
 }
 await page.setViewportSize({width:1550,height:1100});
 await page.getByLabel('Émetteur — Raison sociale',{exact:true}).fill('Paramètres non enregistrés');
 page.once('dialog',dialog=>dialog.dismiss());await page.locator('.bill-nav').getByRole('button',{name:/^Factures/}).click();
 await ui.equal(()=>page.getByLabel('Émetteur — Raison sociale',{exact:true}).inputValue(),'Paramètres non enregistrés');
 page.once('dialog',dialog=>dialog.dismiss());await page.locator('#userChip .uc-logout').click();
 await ui.equal(()=>page.evaluate(()=>document.body.classList.contains('authed')),true);
 await ui.equal(()=>page.getByLabel('Émetteur — Raison sociale',{exact:true}).inputValue(),'Paramètres non enregistrés');
 await ui.equal(()=>page.evaluate(()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),false);
 const settingsExternal={...settingsV1.data,seller:{...settingsV1.data.seller,name:'Paramètres autre onglet'}};
 const settingsUpdated=await preview.ctx.worker.dispatchFetch('https://preview.example/api/v1/billing/settings',{method:'PUT',headers:{Origin:'https://app.cdinnov.eu',Cookie:preview.sessions[0].cookie,'X-CDInnov-Request':'1','Content-Type':'application/json','If-Match':String(settingsV1.version)},body:JSON.stringify({data:settingsExternal})});assert.equal(settingsUpdated.status,200);
 await page.getByRole('button',{name:'Enregistrer les paramètres',exact:true}).click();await page.getByRole('alert').filter({hasText:'Les paramètres ont été modifiés'}).waitFor();
 await ui.equal(()=>page.getByLabel('Émetteur — Raison sociale',{exact:true}).inputValue(),'Paramètres non enregistrés');
 page.once('dialog',dialog=>dialog.dismiss());await page.getByRole('button',{name:'Recharger les paramètres enregistrés',exact:true}).click();
 await ui.equal(()=>page.getByLabel('Émetteur — Raison sociale',{exact:true}).inputValue(),'Paramètres non enregistrés');
 page.once('dialog',dialog=>dialog.accept());await page.getByRole('button',{name:'Recharger les paramètres enregistrés',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('input[aria-label="Émetteur — Raison sociale"]')?.value==='Paramètres autre onglet');
 await page.locator('.bill-nav').getByRole('button',{name:/^Factures/}).click();await page.getByRole('button',{name:'Nouvelle facture',exact:true}).first().click();
 await page.getByLabel('Objet du document',{exact:true}).fill('Facture avec paramètres copiés');
 await ui.match(()=>page.locator('.bill-paper').innerText(),/Mention de recouvrement de démonstration/);
 await save();const documentWithSettings=(await records()).find(r=>JSON.parse(r.data_json).title==='Facture avec paramètres copiés');assert.ok(documentWithSettings);
 const copied=JSON.parse(documentWithSettings.data_json);assert.equal(copied.seller.name,'Paramètres autre onglet');assert.equal(copied.seller.electronicScheme,'0225');assert.equal(copied.iban,'FR7630006000011234567890189');assert.equal(copied.legalNotes.discount,'Mention d’escompte de démonstration');
 await settingsButton().click();await page.getByLabel('Émetteur — Raison sociale',{exact:true}).fill('Paramètres futurs uniquement');await saveDefaults();
 await ui.equal(async()=>(await records()).find(r=>r.id===documentWithSettings.id).data_json,documentWithSettings.data_json);
 await ui.equal(async()=>(await records()).find(r=>r.id===firstId).data_json,existingBeforeSettings);
 await page.locator('.bill-nav').getByRole('button',{name:/^Factures/}).click();await page.getByRole('button',{name:'Ouvrir Facture avec paramètres copiés',exact:true}).click();
 await expectTitle('Facture avec paramètres copiés');await ui.match(()=>page.locator('.bill-paper').innerText(),/Mention de recouvrement de démonstration/);
 step('Paramètres persistants, garde navigation/déconnexion, conflit réel, copie indépendante et mobile clair/sombre');

 await page.locator('.bill-nav').getByRole('button',{name:/^Devis/}).click();await page.getByRole('button',{name:'Nouveau devis',exact:true}).first().click();
 await page.getByLabel('Objet du document',{exact:true}).fill('Devis de démonstration');
 await page.getByLabel('Date du document',{exact:true}).fill('2026-10-20');await page.getByLabel('Validité du devis (mois)',{exact:true}).fill('3');
 await reveal('buyer');await page.getByRole('button',{name:'Choisir dans le carnet clients',exact:true}).click();await page.getByRole('dialog',{name:'Choisir un client',exact:true}).getByRole('button',{name:'Choisir Client fictif',exact:true}).click();
 await reveal('lines');await page.getByLabel('Description',{exact:true}).fill('Étude préalable');
 await page.getByLabel('Quantité',{exact:true}).fill('2');await page.getByLabel('Prix unitaire HT (€)',{exact:true}).fill('100');await save();
 rows=await records();const draftQuote=rows.find(r=>r.kind==='quote');assert.ok(draftQuote);assert.equal(JSON.parse(draftQuote.data_json).validUntil,'2027-01-20');assert.equal(JSON.parse(draftQuote.totals_json).grossMinor,'24000');
 // An unissued quote cannot be invoiced; an issued one also needs its acceptance and commitment (ef11a8b).
 await ui.equal(()=>page.getByRole('button',{name:/^Créer (la|une) facture$/}).count(),0);
 const issued=await quoteFixtureTools(preview.ctx,preview.sessions[0].cookie),quote=await issued.commit(await issued.create(quoteFixture('Devis accepté de démonstration')));
 await page.locator('.bill-back').click();await page.getByRole('button',{name:'Actualiser les données',exact:true}).click();await page.getByRole('button',{name:'Ouvrir Devis accepté de démonstration',exact:true}).click();
 // Let the server complete once, then lose the response: the retry must recover that same invoice.
 let lost=false;
 await page.route('**/api/v1/billing/documents/*/convert',async route=>{if(!lost){lost=true;const response=await route.fetch();assert.equal(response.status(),201);await route.abort('failed');}else await route.continue();});
 await page.getByRole('button',{name:'Créer la facture',exact:true}).click();const invoicing=page.getByRole('dialog',{name:'Facturer le devis',exact:true}),confirmInvoice=()=>invoicing.getByRole('button',{name:'Créer la facture',exact:true}).click();
 await confirmInvoice();await page.getByRole('alert').first().waitFor();assert.equal(lost,true);await ui.equal(()=>invoicing.isVisible(),true,'the selection stays open for the retry');
 await confirmInvoice();await invoicing.waitFor({state:'detached'});await page.locator('.bill-document-number').filter({hasText:'Brouillon'}).waitFor();
 rows=await records();assert.equal(rows.filter(r=>r.source_document_id===quote.id).length,1);assert.equal(JSON.parse(rows.find(r=>r.id===quote.id).data_json).kind,'quote');
 await page.unroute('**/api/v1/billing/documents/*/convert');
 assert.equal(JSON.parse(rows.find(r=>r.source_document_id===quote.id).totals_json).grossMinor,String(quote.totals.grossMinor));
 step('Conversion devis → facture et reprise après réponse perdue sans doublon');

 for(const width of [390,320]){
  await page.setViewportSize({width,height:844});await page.getByRole('button',{name:'Aperçu',exact:true}).click();
  await ui.ok(()=>page.locator('.bill-preview').isVisible());await ui.ok(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No viewport overflow at '+width);
  if(width===390)await page.screenshot({path:join(out,'billing-editor-mobile.png'),fullPage:true});
  await page.getByRole('button',{name:'Saisie',exact:true}).click();await expectTitle('Devis accepté de démonstration');
 }
 await page.setViewportSize({width:1550,height:1100});
 await page.evaluate(()=>setView('facturier','factures'));
 await page.locator('[data-react-finance="facturier"]').waitFor();await ui.equal(()=>page.locator('#billingRoot').count(),0);
 await page.getByRole('button',{name:'Créer un Factur-X à partir du PDF',exact:true}).click();await ui.deepEqual(()=>page.evaluate(()=>qaFacturx),['invoice-1']);
 // A payment-only edit must preserve a historical Factur-X snapshot and its download action.
 const oldSnapshot=await page.evaluate(()=>{const f=factures()[0];f.facturx={snapshot:JSON.stringify([f.id,f.number,f.dateFacture,f.client,f.code,String(f.ht),String(f.ttc),f.datePaiement,f.pdfSource.sha256]),pdfUrl:'data:application/pdf;base64,JVBERi0xLjc=',filename:'fixture.pdf'};renderFacturier();return f.facturx.snapshot;});
 await page.locator('tbody tr').filter({hasText:'F-2026-001'}).getByRole('button',{name:'Modifier',exact:true}).click();
 await page.locator('#fvPay').fill('2026-10-20');await page.getByRole('button',{name:'Enregistrer',exact:true}).click();await page.locator('#overlay').waitFor({state:'hidden'});
 await ui.equal(()=>page.evaluate(()=>factures()[0].facturx?.snapshot),oldSnapshot);await ui.equal(()=>page.getByRole('button',{name:'Télécharger le Factur-X validé',exact:true}).count(),1);
 await page.evaluate(()=>setView('facturier'));await page.locator('[data-react-billing]').waitFor();await navigate('Factures');
 step('Mobile 390/320 px et accès conservé au Factur-X des factures importées');

 // A pending PDF response belongs to the page that asked for it.
 for(const destination of ['dashboard','logout']){
  // Signing out revokes the shared session: keep the other pages alive with a separate browser session and a stubbed revocation.
  const exportContext=await browser.newContext({viewport:{width:1550,height:1100},locale:'fr-FR'});await exportContext.route('**/*',route=>!route.request().url().startsWith(preview.base+'/')?route.abort():route.request().method()==='DELETE'?route.fulfill({json:{ok:true}}):route.continue());
  const exportPage=await exportContext.newPage();exportPage.setDefaultTimeout(15000);const lateDownloads=[];exportPage.on('download',d=>lateDownloads.push(d));exportPage.on('pageerror',e=>errors.push(e.message));
  await exportPage.goto(preview.base);await exportPage.locator('[data-react-billing]').waitFor();
  await exportPage.getByRole('button',{name:'Ouvrir Devis accepté de démonstration',exact:true}).click();await exportPage.getByRole('img',{name:'Page 1 du document PDF'}).waitFor();
  let releasePDF,startedPDF,settledPDF;const heldPDF=new Promise(r=>releasePDF=r),started=new Promise(r=>startedPDF=r),settled=new Promise(r=>settledPDF=r);
  await exportPage.route('**/api/v1/billing/documents/*/files/pdf',async route=>{startedPDF();await heldPDF;try{await route.fulfill({status:200,contentType:'application/pdf',body:samplePDF()});}catch{}finally{settledPDF();}});
  await exportPage.getByRole('button',{name:'Télécharger le PDF',exact:true}).click();await started;
  await ui.equal(()=>exportPage.locator('.bill-nav').getByRole('button',{name:/^Devis/}).isDisabled(),true);
  const leave=()=>destination==='dashboard'?exportPage.evaluate(()=>setView('dashboard')):exportPage.locator('#userChip .uc-logout').click();
  // Since 87b7531 a running operation keeps the user on the page: neither navigation nor logout interrupts it.
  await leave();await ui.deepEqual(()=>exportPage.evaluate(()=>[currentView,document.body.classList.contains('authed'),billingLogoutPending]),['facturier',true,false]);assert.equal(lateDownloads.length,0);
  const downloaded=exportPage.waitForEvent('download');releasePDF();await settled;await downloaded;await exportPage.waitForFunction(()=>![...document.querySelectorAll('.bill-nav button')].some(button=>button.disabled));
  await leave();await exportPage.waitForFunction(destination=>destination==='dashboard'?currentView==='dashboard':!document.body.classList.contains('authed'),destination);
  await ui.equal(()=>exportPage.locator('[data-react-billing]').count(),0);assert.equal(lateDownloads.length,1,'one click, one file');await exportContext.close();
 }
 step('PDF définitif : départ refusé pendant le téléchargement, un seul fichier, puis navigation/déconnexion');

 // A slow logout cannot accept new edits after its unsaved-changes check.
 await page.getByRole('button',{name:'Ouvrir Modification dans un autre onglet',exact:true}).click();await expectTitle('Modification dans un autre onglet');
 await page.evaluate(()=>{cloudEnabled=()=>true;portalClean='pending-sync';cloudPush=()=>new Promise(resolve=>window.qaSyncComplete=resolve);});
 await page.locator('#userChip .uc-logout').click();await page.waitForFunction(()=>billingLogoutPending&&document.getElementById('content').inert);
 await page.evaluate(()=>{document.querySelector('.bill-editor input').focus();setView('dashboard');});
 await ui.equal(()=>page.evaluate(()=>currentView),'facturier');await ui.equal(()=>page.evaluate(()=>!!document.activeElement.closest('#content')),false);
 await page.evaluate(()=>qaSyncComplete(false));await page.waitForFunction(()=>!billingLogoutPending);await ui.equal(()=>page.locator('#content').evaluate(el=>el.inert),false);await expectTitle('Modification dans un autre onglet');
 await page.evaluate(()=>{cloudEnabled=()=>false;portalClean='';});await page.locator('.bill-back').click();
 step('Déconnexion lente : saisie gelée, navigation bloquée et brouillon conservé en cas d’échec');

 // Logout while a list response is in flight must dispose the UI and ignore that response.
 let finish;const held=new Promise(r=>finish=r);let started;
 const starting=new Promise(r=>started=r);
 await page.route(url=>url.pathname==='/api/v1/billing/documents'&&url.search.includes('quote'),async route=>{const response=await route.fetch();started();await held;await route.fulfill({response}).catch(()=>{});});
 const ended=ui.ended(page,url=>url.pathname==='/api/v1/billing/documents'&&url.search.includes('quote'));
 await navigate('Devis');await starting;
 await page.locator('#userChip .uc-logout').click();finish();await ended;
 await page.waitForFunction(()=>!document.body.classList.contains('authed'));
 await ui.equal(()=>page.locator('[data-react-billing]').count(),0);await ui.equal(()=>page.evaluate(()=>AUTH_USER),null);
 await ui.equal(()=>page.locator('#content').innerText(),'');await ui.deepEqual(()=>page.evaluate(()=>qaNotifications),[]);
 assert.deepEqual(errors,[]);assert.deepEqual(warnings,[]);
 step('Déconnexion et réponse tardive : aucune donnée réaffichée, aucun envoi');
 console.log(JSON.stringify({requests:preview.requests.length,javascriptErrors:errors,reactWarnings:warnings,screenshots:out}));
}catch(error){console.error(JSON.stringify({errors,warnings}));if(activePage)await activePage.screenshot({path:join(out,'failure.png'),fullPage:true}).catch(()=>{});throw error;}
finally{await browser.close();await preview.close();}
