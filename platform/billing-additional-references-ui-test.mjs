/** Custom invoice references in the real editor + local Worker/D1, synthetic data only. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {build} from 'esbuild';
import {testEnvironment,users} from '../marches/test.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {blankSettings,blankDocumentDetails} from './billing-domain.ts';
import {quoteFixture} from './billing-quote-fixture.mjs';

const root=resolve(import.meta.dirname,'..');
const {chromium,expect}=createRequire(process.env.PLAYWRIGHT_PACKAGE||resolve(root,'package.json'))('playwright/test');

test('invoice custom references support presets, free labels, deletion and save/reload without changing quotes or other draft fields', {timeout:120000},async()=>{
 const out=resolve(process.env.PORTAL_QA||resolve(root,'.private/billing-additional-references-ui'));await mkdir(out,{recursive:true});
 const requests=[],external=[],outbound=[],errors=[];
 const ctx=await testEnvironment({outboundService:request=>{outbound.push({method:request.method,url:request.url});return new Response('External services disabled in this local test',{status:503});}});
 let server,browser,page;
 try{
  await migrateBilling(ctx.db);const session=await ctx.login(users[0]);
  const headers={Cookie:session.cookie,Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1','Content-Type':'application/json'};
  const call=(path,method='GET',body,version)=>ctx.worker.dispatchFetch('https://preview.test/api/v1/billing'+path,{method,headers:{...headers,...(version===undefined?{}:{'If-Match':String(version)})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const json=async(response,status=200)=>{assert.equal(response.status,status,await response.clone().text());return response.json();};
  const company=quoteFixture('Émetteur synthétique');await json(await call('/settings','PUT',{data:{...blankSettings(),seller:company.seller}},0));
  const invoiceData=quoteFixture('Facture références ORBITE — test local');invoiceData.kind='invoice';invoiceData.validUntil='';invoiceData.issueDate='2026-12-06';invoiceData.dueDate='2027-01-20';invoiceData.notes='Note de facture synthétique à conserver.';invoiceData.references={...invoiceData.references,businessCode:'CA-ORBITE-QA',marketReference:'CONTRAT-ORBITE-QA',orderReference:'BC-ORBITE-QA',project:'Projet de démonstration ORBITE',serviceCode:'SVC-ORBITE',engagement:'ENG-ORBITE',otherReference:'AUTRE-RÉFÉRENCE-CONSERVÉE',quoteNumber:'DEV-EXTERNE-QA-01'};invoiceData.details={...blankDocumentDetails(),periods:['S2'],interventions:[{id:'bbbbbbbb-4444-4444-8444-444444444444',priceId:'',label:'Assistance synthétique',description:'Texte manuel préexistant.',days:'1,5'}]};
  const invoiceId='eeeeeeee-2222-4222-8222-222222222222',invoiceBefore=await json(await call('/documents','POST',{id:invoiceId,data:invoiceData}),201);
  const quoteData=quoteFixture('Devis témoin références — test local');quoteData.references={...invoiceData.references};quoteData.seller.siren='';quoteData.seller.siret='';const quoteId='ffffffff-3333-4333-8333-333333333333',quoteBefore=await json(await call('/documents','POST',{id:quoteId,data:quoteData}),201);
  const source=`import {mountBilling} from './platform/client/billing';import {createBillingTransport} from './platform/client/billing-api';const transport=createBillingTransport({baseUrl:location.origin,getSession:async()=>${JSON.stringify(session.sessionId)},isActive:()=>true});mountBilling(document.getElementById('root'),{transport,initialKind:'invoice',onLegacy:()=>{}});`;
  const compiled=await build({stdin:{contents:source,resolveDir:root,loader:'tsx'},outfile:resolve(out,'bundle.js'),bundle:true,format:'esm',platform:'browser',target:'es2022',write:false,jsx:'automatic',external:['/platform/pdf-editor-font.ttf'],define:{'process.env.NODE_ENV':'"production"'}});
  const assets=new Map(compiled.outputFiles.map(file=>['/'+file.path.split(/[\\/]/).at(-1),file.contents]));
  server=createServer(async(request,response)=>{try{
   const url=new URL(request.url,'http://127.0.0.1');
   if(url.pathname.startsWith('/api/')){
    const chunks=[];for await(const chunk of request)chunks.push(chunk);const bytes=Buffer.concat(chunks),forwarded={Origin:'https://app.cdinnov.eu'};for(const key of ['cookie','content-type','if-match','if-none-match','x-cdinnov-request'])if(request.headers[key])forwarded[key]=request.headers[key];
    const reply=await ctx.worker.dispatchFetch('https://preview.test'+url.pathname+url.search,{method:request.method,headers:forwarded,...(bytes.length?{body:bytes}:{})});requests.push({path:url.pathname,method:request.method,status:reply.status,...(bytes.length&&request.headers['content-type']?.includes('application/json')?{body:JSON.parse(bytes.toString())}:{})});response.writeHead(reply.status,Object.fromEntries(reply.headers));response.end(Buffer.from(await reply.arrayBuffer()));return;
   }
   if(url.pathname==='/'){response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Set-Cookie':session.cookie+'; Path=/; HttpOnly; Secure; SameSite=Strict'});response.end('<!doctype html><html lang="fr" data-theme="light"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/bundle.css"><style>body{margin:0;padding:20px;background:#f6f8fa}@media(max-width:500px){body{padding:8px}}</style><div id="root"></div><script type="module" src="/bundle.js"></script></html>');return;}
   if(assets.has(url.pathname)){response.setHeader('Content-Type',url.pathname.endsWith('.css')?'text/css':'application/javascript');response.end(assets.get(url.pathname));return;}
   const file=resolve(root,'.'+decodeURIComponent(url.pathname));if(!file.startsWith(root+sep)||!['.svg','.png','.webp','.woff2','.ttf'].includes(extname(file))||/[/\\](?:\.private|node_modules|\.build|\.git)[/\\]/.test(file))throw Error('Outside public assets');response.setHeader('Content-Type',({'.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.ttf':'font/ttf'})[extname(file)]);response.end(await readFile(file));
  }catch{response.writeHead(404);response.end('Local asset not found');}});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});const base='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true});const context=await browser.newContext({viewport:{width:1440,height:1050},locale:'fr-FR',timezoneId:'Europe/Paris'});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===base||url.protocol==='data:'||url.protocol==='blob:')return route.continue();external.push(url.href);return route.abort();});
  page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  const add=()=>page.getByRole('button',{name:'Ajouter une référence',exact:true});
  const labels=()=>page.getByLabel('Intitulé de la référence',{exact:true}),values=()=>page.getByLabel('Valeur de la référence',{exact:true});
  const preview=()=>page.getByRole('region',{name:'Aperçu du document',exact:true});
  const writes=()=>requests.filter(request=>!['GET','HEAD'].includes(request.method)).length;
  const openCustom=async()=>{const hidden=page.getByRole('button',{name:'Ajouter une référence',exact:true,includeHidden:true});await expect(hidden).toHaveCount(1);for(const detail of await hidden.locator('xpath=ancestor::details').all())if(!await detail.evaluate(element=>element.open))await detail.locator(':scope > summary').click();await expect(add()).toBeVisible();};
  const save=async()=>{const pending=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/billing/documents/'+invoiceId&&response.request().method()==='PUT');await page.getByRole('button',{name:'Enregistrer',exact:true}).click();const response=await pending;assert.equal(response.status(),200,await response.text());await expect(page.locator('.bill-save-state')).toContainText('Enregistré');return response.json();};
  await page.goto(base);await page.getByRole('button',{name:'Ouvrir '+invoiceBefore.data.title,exact:true}).click();await openCustom();const placement=await add().evaluate(button=>{const step=button.closest('[data-step]'),interventions=step?.querySelector('.bill-interventions'),custom=button.closest('.bill-custom-references');return{step:step?.getAttribute('data-step'),afterInterventions:!!(interventions&&custom&&interventions.compareDocumentPosition(custom)&Node.DOCUMENT_POSITION_FOLLOWING)};});assert.deepEqual(placement,{step:'references',afterInterventions:true});await expect(labels()).toHaveCount(0);await expect(page.getByRole('button',{name:'Enregistrer',exact:true})).toBeDisabled();const beforeTyping=writes();
  const custom=[{label:'N° de Chrono',value:'CHRONO-QA-031'},{label:'N° OTP',value:'OTP-QA-842'},{label:'Référence de session',value:'ORBITE-SESSION-QA-07'}];
  for(let index=0;index<custom.length;index++){
   await add().focus();await page.keyboard.press('Enter');await expect(labels()).toHaveCount(index+1);await expect(labels().nth(index)).toBeFocused();
   const list=await labels().nth(index).getAttribute('list');assert.ok(list,'Each editable title must expose the native preset datalist');const presets=await page.locator('datalist[id='+JSON.stringify(list)+'] option').evaluateAll(options=>options.map(option=>option.value));assert.ok(presets.includes('N° de Chrono'));assert.ok(presets.includes('N° OTP'));
   await labels().nth(index).fill(custom[index].label);await values().nth(index).fill(custom[index].value);
  }
  assert.equal(writes(),beforeTyping,'Adding references and typing must not save automatically');assert.deepEqual((await json(await call('/documents/'+invoiceId))).data,invoiceBefore.data);
  for(const reference of custom){await expect(preview()).toContainText(reference.label);await expect(preview()).toContainText(reference.value);}await expect(preview()).toContainText(invoiceBefore.data.references.otherReference);await expect(preview()).toContainText(invoiceBefore.data.references.quoteNumber);
  await page.screenshot({path:resolve(out,'custom-references-desktop.png'),fullPage:true,animations:'disabled'});
  const saved=await save();assert.deepEqual(saved.data.references.additionalReferences,custom);assert.deepEqual(saved.data,{...invoiceBefore.data,references:{...invoiceBefore.data.references,additionalReferences:custom}});assert.equal(saved.issuance,null);
  await page.reload();await page.getByRole('button',{name:'Ouvrir '+invoiceBefore.data.title,exact:true}).click();await openCustom();for(let index=0;index<custom.length;index++){await expect(labels().nth(index)).toHaveValue(custom[index].label);await expect(values().nth(index)).toHaveValue(custom[index].value);}await expect(page.getByRole('button',{name:'Enregistrer',exact:true})).toBeDisabled();
  for(const [width,theme]of [[390,'light'],[320,'dark']]){await page.setViewportSize({width,height:844});await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);await add().scrollIntoViewIfNeeded();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Additional references must not overflow a small viewport');for(let index=0;index<3;index++){const box=await values().nth(index).boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=width+1);}await page.screenshot({path:resolve(out,'custom-references-'+width+'-'+theme+'.png'),fullPage:true,animations:'disabled'});}
  await page.setViewportSize({width:1440,height:1050});await page.evaluate(()=>document.documentElement.dataset.theme='light');
  // Deleting the middle item must preserve its neighbours' values and order.
  const beforeDeletion=writes();await page.getByRole('button',{name:'Supprimer la référence 2',exact:true}).focus();await page.keyboard.press('Enter');await expect(labels()).toHaveCount(2);await expect(labels().nth(0)).toHaveValue(custom[0].label);await expect(values().nth(0)).toHaveValue(custom[0].value);await expect(labels().nth(1)).toHaveValue(custom[2].label);await expect(values().nth(1)).toHaveValue(custom[2].value);await expect(preview()).not.toContainText(custom[1].value);assert.equal(writes(),beforeDeletion);
  const updated=[{...custom[0],value:'CHRONO-QA-032'},{...custom[2],label:'Référence de lot libre'}];await values().nth(0).fill(updated[0].value);await labels().nth(1).fill(updated[1].label);const edited=await save();assert.deepEqual(edited.data.references.additionalReferences,updated);assert.deepEqual(edited.data,{...invoiceBefore.data,references:{...invoiceBefore.data.references,additionalReferences:updated}});
  await page.reload();await page.getByRole('button',{name:'Ouvrir '+invoiceBefore.data.title,exact:true}).click();await openCustom();await expect(labels()).toHaveCount(2);for(let index=0;index<updated.length;index++){await expect(labels().nth(index)).toHaveValue(updated[index].label);await expect(values().nth(index)).toHaveValue(updated[index].value);await expect(preview()).toContainText(updated[index].label);await expect(preview()).toContainText(updated[index].value);}await expect(preview()).not.toContainText(custom[1].value);await expect(page.getByRole('button',{name:'Enregistrer',exact:true})).toBeDisabled();
  // Quotes retain their original reference controls and stored shape.
  await page.getByRole('navigation',{name:'Documents commerciaux'}).getByRole('button',{name:'Devis',exact:true}).click();await page.getByRole('button',{name:'Ouvrir '+quoteBefore.data.title,exact:true}).click();await expect(page.getByRole('button',{name:'Ajouter une référence',exact:true,includeHidden:true})).toHaveCount(0);await expect(labels()).toHaveCount(0);assert.deepEqual((await json(await call('/documents/'+quoteId))).data,quoteBefore.data);
  assert.equal(requests.filter(request=>/\/(?:issue|finalize|email|sent|clients)(?:\/|$)/.test(request.path)&&!['GET','HEAD'].includes(request.method)).length,0);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(outbound,[]);
  await writeFile(resolve(out,'checks.json'),JSON.stringify({completed:true,syntheticOnly:true,realInvoiceEditorWorkerD1:true,placedAfterInterventionsInReferences:true,addButtonKeyboardFocus:true,nativeChronoAndOTPPresets:true,freeEditableLabelsAndValues:true,threeReferencesPreviewSaveReload:true,deleteMiddlePreservesNeighbourValues:true,editDeleteSaveReload:true,manualDraftDataAndLegacyReferencesPreserved:true,noAutomaticSaveOrFinalization:true,mobile320And390LightDark:true,quoteEditorUnchanged:true,noExternalTraffic:true,invoiceBefore,saved,edited,quoteBefore,requests,errors,external,outbound},null,2));
 }catch(error){if(page){await page.screenshot({path:resolve(out,'failure.png'),fullPage:true,animations:'disabled'}).catch(()=>{});await writeFile(resolve(out,'failure.txt'),String(error.stack||error)+'\n'+JSON.stringify({errors,external,outbound,requests})+'\n'+await page.locator('body').innerText()).catch(()=>{});}throw error;}
 finally{await browser?.close();if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}await ctx.worker.dispose();}
});
