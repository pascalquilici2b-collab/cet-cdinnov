/** Local Chromium + real Worker/D1, synthetic client directory and contracts. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {build} from 'esbuild';
import vm from 'node:vm';
import {testEnvironment,users,fixture} from '../marches/test.mjs';
import {dashboardFixture} from './dashboard-fixture.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {blankClient} from './billing-directory-domain.ts';
import {quoteFixture} from './billing-quote-fixture.mjs';

const root=resolve(import.meta.dirname,'..');
const {chromium,expect}=createRequire(process.env.PLAYWRIGHT_PACKAGE||resolve(root,'package.json'))('playwright/test');

test('market creation and editing preserve directory identity, UGAP choice, four fixed-fee milestones and legacy rates', {timeout:120000},async()=>{
 const out=resolve(process.env.PORTAL_QA||resolve(root,'.private/markets-contract-setup-ui'));
 await mkdir(out,{recursive:true});
 // Build source modules privately: the test never changes the shipped bundles.
 const react=await build({entryPoints:[resolve(root,'platform/client/markets.tsx'),resolve(root,'platform/client/billing.tsx')],outdir:out,bundle:true,format:'esm',platform:'browser',target:'es2022',write:false,jsx:'automatic',external:['/platform/pdf-editor-font.ttf'],define:{'process.env.NODE_ENV':'"production"'}});
 const assets=new Map(react.outputFiles.map(file=>['/platform/'+file.path.split(/[\\/]/).at(-1),file.contents]));
 const controller=await build({entryPoints:[resolve(root,'marches/ui.js')],bundle:true,format:'iife',platform:'browser',write:false,external:['./marches/vendor/pdf.mjs','./marches/reader.mjs?v=stamping-allocation-20261025','./platform/markets.js?v=security-contrast-20261030']});
 const outbound=[],errors=[],external=[],requests=[];
 const ctx=await testEnvironment({outboundService:request=>{outbound.push({method:request.method,url:request.url});return new Response('External services disabled in this synthetic test',{status:503});}});
 let server,browser,page;
 try{
  await migrateBilling(ctx.db);
  const portal=dashboardFixture(ctx.accounts,'2026-12-06');
  portal.salaries.forEach(employee=>{delete employee.photo;delete employee.payslip;});
  portal.factures.forEach(invoice=>{delete invoice.pdfSource;});
  await ctx.setPortal(JSON.stringify(portal));
  const session=await ctx.login(users[0]);
  const headers={Cookie:session.cookie,'X-CDInnov-Request':'1',Origin:'https://app.cdinnov.eu','Content-Type':'application/json'};
  const api=(path,method='GET',body,extra={})=>ctx.worker.dispatchFetch('https://preview.test'+path,{method,headers:{...headers,...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const clients=[{id:'aaaaaaaa-1111-4111-8111-111111111111',name:'Syndicat de démonstration LUMEN'},{id:'bbbbbbbb-2222-4222-8222-222222222222',name:'Office de démonstration ASTRA'}];
  for(const client of clients){
   const data=blankClient();data.party.name=client.name;data.party.email=client.id+'@example.test';
   const result=await api('/api/v1/billing/clients','POST',{id:client.id,data});
   assert.equal(result.status,201,await result.clone().text());assert.equal((await result.json()).id,client.id);
  }
  const old=fixture();old.title='Assistance synthétique historique ASTRA';old.reference='ASTRA-LEGACY-QA';old.clientId=clients[1].id;old.clientName=clients[1].name;old.notes='Conditions historiques à conserver.';old.periodBasis='calendar';old.renewalMode='tacit';old.renewalCount=2;
  old.prices=[{...old.prices[0],amountMinor:51234,startDate:'2026-01-01',endDate:'2027-12-31',notes:'Ancien tarif journalier conservé.'},...['Frais de mission','Frais de déplacement'].map((label,index)=>({id:'expense-legacy-'+index,label,profile:'',location:'',unit:'unit',amountMinor:[2710,1650][index],startDate:'',endDate:'',notes:'Frais historiques conservés.',status:'proposed',source:{documentId:'',locator:'',note:''}}))];
  let result=await api('/budgets/markets','POST',{id:'market-legacy-ui-test',market:old});
  assert.equal(result.status,201,await result.clone().text());const legacyBefore=(await result.json()).market;
  const listing=await(await api('/budgets/markets')).json();
  for(const client of clients)assert.ok(listing.clients.some(row=>row.id===client.id&&row.name===client.name),'The UI must receive the real synthetic directory record');
  const publicSession={...session};delete publicSession.cookie;
  const boot=`state={...freshState(),...${JSON.stringify(portal)}};cloudEnabled=()=>false;agendaPortrait=()=>'';budgetsObserveClients=()=>{};budgetsSyncClients=async()=>[];budgetsApi=()=>location.origin+'/budgets';budgetsEnsureSession=async()=>(${JSON.stringify(publicSession)});notify=()=>{throw Error('Notifications disabled in tests');};unlockApp(${JSON.stringify(users[0])});setView('marches');`;
  const marker=/\/\* CDI_MARKETS_START \*\/[\s\S]*?\/\* CDI_MARKETS_END \*\//;
  let html=await readFile(resolve(root,'index.html'),'utf8');assert.ok(marker.test(html));assert.ok(html.includes('\nbootAuth();'));
  html=html.replace(marker,()=> '/* CDI_MARKETS_START */\n'+controller.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'\n/* CDI_MARKETS_END */').replace('\nbootAuth();',()=> '\n'+boot);
  await writeFile(resolve(out,'fixture.html'),html);for(const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))new vm.Script(script[1]);
  const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.ttf':'font/ttf'};
  server=createServer(async(request,response)=>{try{
   const url=new URL(request.url,'http://127.0.0.1');
   if(url.pathname.startsWith('/api/')||url.pathname.startsWith('/budgets/')){
    const chunks=[];for await(const chunk of request)chunks.push(chunk);
    const forwarded={Origin:'https://app.cdinnov.eu'};for(const key of ['cookie','content-type','if-match','if-none-match','x-cdinnov-request'])if(request.headers[key])forwarded[key]=request.headers[key];
    const reply=await ctx.worker.dispatchFetch('https://preview.test'+url.pathname+url.search,{method:request.method,headers:forwarded,...(chunks.length?{body:Buffer.concat(chunks)}:{})});
    requests.push({method:request.method,path:url.pathname,status:reply.status,...(chunks.length&&request.headers['content-type']?.includes('application/json')?{body:JSON.parse(Buffer.concat(chunks).toString())}:{})});
    response.writeHead(reply.status,Object.fromEntries(reply.headers));response.end(Buffer.from(await reply.arrayBuffer()));return;
   }
   const name=url.pathname==='/'?'/index.html':url.pathname;
   const file=resolve(root,'.'+decodeURIComponent(name));
   if(!file.startsWith(root+sep)||!mime[extname(file)]||/[/\\](?:\.git|node_modules|\.build|\.private)[/\\]/.test(file))throw Error('Outside public tree');
   response.setHeader('Content-Type',mime[extname(file)]);
   if(name==='/index.html')response.setHeader('Set-Cookie',session.cookie+'; Path=/; HttpOnly; Secure; SameSite=Strict');
   response.end(name==='/index.html'?html:assets.get(name)||await readFile(file));
  }catch{response.writeHead(404);response.end('Local asset not found');}});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const base='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:1050},locale:'fr-FR',timezoneId:'Europe/Paris'});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===base||url.protocol==='data:'||url.protocol==='blob:')return route.continue();external.push(url.origin);return route.abort();});
  page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());
  await page.goto(base);const market=()=>page.locator('#marketRoot');
  const action=name=>market().getByRole('button',{name,exact:true});
  const field=path=>market().locator('[data-path="'+path+'"]');
  const saveMarket=async(method,path,version)=>{const completed=page.waitForResponse(response=>new URL(response.url()).pathname===path&&response.request().method()===method);await action('Enregistrer').click();const response=await completed;assert.equal(response.status(),method==='POST'?201:200,await response.text());const payload=await response.json();assert.equal(payload.market.version,version);await expect(market().locator('#mkSaveState')).toHaveText('Enregistré');return payload.market;};
  const openContract=async(clientId,reference)=>{await market().locator('[data-client-filter="id:'+clientId+'"]').click();await action('Ouvrir le marché '+reference).click();await action('Fiche marché').click();};
  await expect(action('Nouveau marché')).toBeVisible();await action('Nouveau marché').click();await action('Fiche marché').click();
  await market().getByLabel('Objet du marché').fill('Accompagnement forfaitaire LUMEN — démonstration');await market().getByLabel('Référence du marché').fill('LUMEN-JALONS-QA');
  const client=market().getByRole('combobox',{name:/^Client contractant/});
  await client.selectOption(clients[0].id);await expect(client).toHaveValue(clients[0].id);
  const circuit=market().getByRole('combobox',{name:'Circuit du marché',exact:true});
  assert.deepEqual(await circuit.locator('option').allTextContents(),['À renseigner','UGAP','Non-UGAP']);await circuit.selectOption({label:'Non-UGAP'});
  await market().getByRole('combobox',{name:'Type de contrat',exact:true}).selectOption('fixed');await market().getByRole('combobox',{name:'Mode de facturation',exact:true}).selectOption({label:'Forfait par jalons'});
  const calendar=market().getByRole('combobox',{name:'Calendrier du marché',exact:true});await expect(calendar).toHaveValue('milestones');await expect(field('renewalMode')).not.toBeVisible();await expect(field('renewalCount')).not.toBeVisible();await expect(field('startBasis')).not.toBeVisible();
  await action('Tarifs').click();await market().getByLabel('Montant du forfait HT (€)',{exact:true}).fill('11740.00');
  const milestones=[{label:'Diagnostic initial synthétique',amountMinor:127500,date:'2027-01-15'},{label:'Ateliers de démonstration',amountMinor:246000,date:'2027-03-20'},{label:'Livrable intermédiaire fictif',amountMinor:318500,date:'2027-06-15'},{label:'Clôture du dossier de test',amountMinor:472000,date:'2027-09-30'}];
  for(let index=0;index<milestones.length;index++){
   await action('Ajouter un jalon').click();await field('prices.'+index+'.label').fill(milestones[index].label);await field('prices.'+index+'.amountMinor').fill((milestones[index].amountMinor/100).toFixed(2));await field('prices.'+index+'.milestoneDate').fill(milestones[index].date);
  }
  await expect(market().getByLabel(/^Intitulé du jalon/)).toHaveCount(4);await expect(market().getByLabel('Montant du jalon HT (€)',{exact:true})).toHaveCount(4);await expect(market().getByLabel('Échéance de facturation',{exact:true})).toHaveCount(4);
  for(let index=0;index<4;index++)await expect(field('prices.'+index+'.label')).toBeVisible();await expect(market().getByText('Source et validation',{exact:false})).toHaveCount(0);await expect(market().getByLabel('Taux TVA (%)',{exact:true})).toHaveCount(4);await expect(market().getByLabel('Livrable ou condition de facturation',{exact:true})).toHaveCount(4);await expect(market().getByText('Validation du paramétrage',{exact:false})).toHaveCount(0);await expect(market().getByLabel('État de la fiche',{exact:true})).toHaveCount(0);
  const schedule=()=>market().getByRole('region',{name:'Échéancier de facturation',exact:true});await expect(market().getByText('Sur échéancier',{exact:true})).toBeVisible();await expect(schedule().getByRole('status')).toContainText(/Total des jalons HT.*11\s*640,00/);await expect(schedule().getByRole('status')).toContainText(/Écart avec le forfait contractuel.*100,00.*en moins/);await field('fixedFeeMinor').fill('11640.00');await expect(schedule().getByRole('status')).not.toContainText('Écart avec le forfait contractuel');
  await action('Informations diverses').click();await expect(calendar).toHaveValue('milestones');await expect(market().getByRole('heading',{name:'Échéances de facturation',exact:true})).toBeVisible();for(let index=0;index<4;index++){await expect(field('prices.'+index+'.milestoneDate')).toHaveValue(milestones[index].date);await expect(field('prices.'+index+'.milestoneDate')).toBeVisible();}await expect(market().getByRole('button',{name:'+ Ajouter une période',exact:true})).not.toBeVisible();await action('Modifier les jalons').click();await expect(schedule()).toBeVisible();
  assert.equal((await(await api('/budgets/markets')).json()).markets.length,1,'Typing a contract must not create it automatically');
  await market().screenshot({path:resolve(out,'four-milestones-desktop.png'),animations:'disabled'});
  await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'The milestone editor must fit a phone viewport');await expect(action('Enregistrer')).toBeVisible();await page.screenshot({path:resolve(out,'four-milestones-mobile.png'),fullPage:true,animations:'disabled'});await page.setViewportSize({width:1440,height:1050});
  await saveMarket('POST','/budgets/markets',1);
  const created=(await(await api('/budgets/markets')).json()).markets.find(row=>row.reference==='LUMEN-JALONS-QA');assert.ok(created);
  assert.equal(created.clientId,clients[0].id);assert.equal(created.clientName,clients[0].name);assert.equal(created.ugap,false);assert.equal(created.billingMode,'milestone');assert.equal(created.fixedFeeMinor,1164000);assert.equal(created.periodBasis,'milestones');assert.deepEqual(created.periods,[]);assert.equal(created.renewalMode,'unknown');assert.equal(created.renewalCount,null);
  assert.deepEqual(created.prices.map(row=>({label:row.label,amountMinor:row.amountMinor,date:row.milestoneDate,unit:row.unit,startDate:row.startDate,endDate:row.endDate})),milestones.map(row=>({...row,unit:'flat',startDate:'',endDate:''})));
  assert.equal(requests.filter(request=>request.path==='/budgets/markets'&&request.method==='POST').length,1);
  await page.reload();await openContract(clients[0].id,'LUMEN-JALONS-QA');await expect(client).toHaveValue(clients[0].id);await expect(circuit.locator('option:checked')).toHaveText('Non-UGAP');
  await action('Tarifs').click();await expect(field('fixedFeeMinor')).toHaveValue('11640.00');for(let index=0;index<4;index++){await expect(field('prices.'+index+'.label')).toHaveValue(milestones[index].label);await expect(field('prices.'+index+'.amountMinor')).toHaveValue((milestones[index].amountMinor/100).toFixed(2));await expect(field('prices.'+index+'.milestoneDate')).toHaveValue(milestones[index].date);}
  await field('prices.2.amountMinor').fill('3185.50');await field('prices.2.milestoneDate').fill('2027-06-16');await field('fixedFeeMinor').fill('11640.50');await action('Fiche marché').click();await circuit.selectOption({label:'UGAP'});await saveMarket('PUT','/budgets/markets/'+created.id,2);
  const edited=(await(await api('/budgets/markets/'+created.id)).json()).market;assert.equal(edited.ugap,true);assert.equal(edited.fixedFeeMinor,1164050);assert.equal(edited.clientId,clients[0].id);assert.equal(edited.prices[2].amountMinor,318550);assert.equal(edited.prices[2].milestoneDate,'2027-06-16');for(const index of [0,1,3])assert.deepEqual(edited.prices[index],created.prices[index]);
  await page.reload();await openContract(clients[0].id,'LUMEN-JALONS-QA');await expect(circuit.locator('option:checked')).toHaveText('UGAP');await action('Tarifs').click();await expect(field('prices.2.amountMinor')).toHaveValue('3185.50');await expect(field('prices.2.milestoneDate')).toHaveValue('2027-06-16');
  // Merely opening and saving an older contract cannot turn its daily rates
  // and mission/travel fees into milestones or change existing linked rules.
  await page.reload();await openContract(clients[1].id,'ASTRA-LEGACY-QA');await expect(market().getByRole('combobox',{name:'Mode de facturation',exact:true})).toHaveValue('actual');await expect(circuit.locator('option:checked')).toHaveText('À renseigner');await expect(calendar).toHaveValue('calendar');await expect(field('renewalMode')).toBeVisible();await expect(field('renewalMode')).toHaveValue('tacit');await expect(field('renewalCount')).toHaveValue('2');await market().getByRole('combobox',{name:'Mode de facturation',exact:true}).selectOption('milestone');await expect(calendar).toHaveValue('calendar');await market().getByRole('combobox',{name:'Mode de facturation',exact:true}).selectOption('actual');await action('Informations diverses').click();await expect(market().getByRole('button',{name:'+ Ajouter une période',exact:true})).toBeVisible();await expect(field('periods.0.label')).toHaveValue(legacyBefore.periods[0].label);await action('Fiche marché').click();await field('notes').fill(legacyBefore.notes+'\nNote ajoutée depuis le navigateur fictif.');await action('Tarifs').click();
  const tariff=market().getByRole('combobox',{name:'Tarif du BPU',exact:true});for(let index=0;index<legacyBefore.prices.length;index++){const price=legacyBefore.prices[index];await tariff.selectOption(price.id);await expect(field('prices.'+index+'.amountMinor')).toHaveValue((price.amountMinor/100).toFixed(2));await expect(field('prices.'+index+'.unit')).toHaveValue(price.unit);}
  await expect(action('Ajouter un jalon')).toHaveCount(0);await expect(market().getByText('Source et validation',{exact:false})).toHaveCount(0);await saveMarket('PUT','/budgets/markets/market-legacy-ui-test',2);
  const legacyAfter=(await(await api('/budgets/markets/market-legacy-ui-test')).json()).market;assert.deepEqual(legacyAfter.prices,legacyBefore.prices);assert.deepEqual(legacyAfter.ceilings,legacyBefore.ceilings);assert.deepEqual(legacyAfter.periods,legacyBefore.periods);assert.deepEqual(legacyAfter.projects,legacyBefore.projects);assert.equal(legacyAfter.clientId,legacyBefore.clientId);assert.equal(legacyAfter.billingMode,'actual');assert.equal(legacyAfter.periodBasis,'calendar');assert.equal(legacyAfter.renewalMode,'tacit');assert.equal(legacyAfter.renewalCount,2);assert.equal(legacyAfter.ugap??null,null);assert.equal(legacyAfter.notes,legacyBefore.notes+'\nNote ajoutée depuis le navigateur fictif.');
  // A manually entered milestone with no document/source remains selectable
  // for an invoice draft; this neither finalizes nor sends any document.
  assert.ok(edited.prices.every(price=>price.status==='proposed'&&!price.source.documentId&&!price.source.locator));
  const invoiceDraft=quoteFixture('Facture de vérification LUMEN entièrement synthétique');invoiceDraft.kind='invoice';invoiceDraft.validUntil='';invoiceDraft.clientId=clients[0].id;invoiceDraft.buyer.name=clients[0].name;invoiceDraft.buyer.email=clients[0].id+'@example.test';invoiceDraft.lines=[];invoiceDraft.references.marketId=created.id;invoiceDraft.references.marketReference=created.reference;
  const invoiceId='cccccccc-3333-4333-8333-333333333333';result=await api('/api/v1/billing/documents','POST',{id:invoiceId,data:invoiceDraft});assert.equal(result.status,201,await result.clone().text());
  await page.evaluate(()=>setView('facturier'));await page.getByRole('navigation',{name:'Documents commerciaux'}).getByRole('button',{name:'Factures',exact:true}).click();await page.getByRole('button',{name:'Ouvrir '+invoiceDraft.title,exact:true}).click();await page.locator('[data-step=lines]>summary').click();await page.getByRole('button',{name:/Ajouter depuis le catalogue/}).click();
  const picker=page.getByRole('dialog',{name:'Choisir une prestation'}),rates=picker.getByRole('region',{name:'Tarifs du marché'});await expect(rates.getByRole('button',{name:/^Choisir le tarif /})).toHaveCount(4);await rates.getByRole('button',{name:'Choisir le tarif '+milestones[0].label,exact:true}).click();const invoiceLines=page.locator('[data-step=lines]');await expect(invoiceLines.getByLabel('Description',{exact:true})).toHaveValue(milestones[0].label);await expect(invoiceLines.getByLabel('Prix unitaire HT (€)',{exact:true})).toHaveValue('1275.00');await expect(invoiceLines.getByLabel('Unité',{exact:true})).toHaveValue('LS');await expect(invoiceLines.getByLabel('Taux TVA (%)',{exact:true})).toHaveValue('20');await page.getByRole('button',{name:'Enregistrer',exact:true}).click();await expect(page.locator('.bill-save-state')).toContainText('Enregistré');
  const invoice=(await(await api('/api/v1/billing/documents/'+invoiceId)).json());assert.equal(invoice.data.clientId,clients[0].id);assert.equal(invoice.data.references.marketId,created.id);assert.equal(invoice.data.references.marketReference,created.reference);assert.equal(invoice.data.lines.length,1);assert.equal(invoice.data.lines[0].description,milestones[0].label);assert.equal(invoice.data.lines[0].unitPrice,'1275.00');assert.equal(invoice.data.lines[0].unitCode,'LS');assert.equal(invoice.issuance,null);await page.screenshot({path:resolve(out,'manual-milestone-invoice-draft.png'),fullPage:true,animations:'disabled'});
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(outbound,[]);
  await writeFile(resolve(out,'checks.json'),JSON.stringify({completed:true,syntheticOnly:true,realWorkerD1:true,directorySelectedById:true,ugapAndNonUgapPersisted:true,fourMilestonesEachAmountAndDate:true,milestoneOnlyCalendarPersists:true,informationShowsBillingDates:true,noExecutionPeriodOrRenewalRequired:true,preexistingCalendarPreserved:true,noSourceValidationInRates:true,noConfigurationValidationOrStateControl:true,milestoneBadgeDoesNotDemandExecutionDates:true,manualSourcelessMilestoneSavedInInvoiceDraft:true,createEditReload:true,legacyDailyAndExpenseRatesUnchanged:true,noAutomaticCreation:true,noExternalTraffic:true,created,edited,legacyBefore,legacyAfter,invoice,requests,errors,external,outbound},null,2));
 }catch(error){if(page){await page.screenshot({path:resolve(out,'failure.png'),fullPage:true,animations:'disabled'}).catch(()=>{});await writeFile(resolve(out,'failure.txt'),String(error.stack||error)+'\n'+JSON.stringify({errors,external,outbound,requests})+'\n'+await page.locator('body').innerText()).catch(()=>{});}throw error;}
 finally{await browser?.close();if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}await ctx.worker.dispose();}
});
