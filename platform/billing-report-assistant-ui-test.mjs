/**
 * Focused integrated report-assistant browser regression, synthetic fixtures only.
 * The report editor and assistant are real. Outlook/MSAL, Graph, AI and PDF
 * rendering are local test doubles; every external browser request is rejected.
 * Run: node --test platform/billing-report-assistant-ui-test.mjs
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {quoteFixture,samplePDF} from './billing-quote-fixture.mjs';
import {blankDocumentDetails} from './billing-domain.ts';

const root=resolve(import.meta.dirname,'..');
const {chromium,expect}=createRequire(process.env.PLAYWRIGHT_PACKAGE||resolve(root,'package.json'))('playwright/test');

test('semester work is researched once, remains attributable by the consultant, and uses an optional OneDrive folder progressively', {timeout:120000},async()=>{
 const out=resolve(process.env.PORTAL_QA||resolve(root,'.private/billing-report-assistant-ui'));await mkdir(out,{recursive:true});
 const manual='Texte manuel à conserver.\nPrécision saisie sans assistance.';
 const otherManual='Deuxième prestation déjà documentée manuellement.';
 const unlabelled='Note manuelle sans intitulé à conserver.';
 const liveManual=manual+'\nAjout manuel pendant l’analyse.';
 const initial={version:0,date:'2026-12-05',title:'Compte rendu entièrement fictif',periods:['S2'],rows:[{id:'row-alpha',priceId:'',label:'Coordination du projet fictif',description:manual,days:'2,5'},{id:'row-other',priceId:'',label:'Contrôle documentaire fictif',description:otherManual,days:'1'},{id:'row-unlabelled',priceId:'',label:'',description:unlabelled,days:'0,5'}]};
 const sources=[{id:'mail-alpha',kind:'mail',title:'Projet Alpha fictif - Validation du suivi',text:'Projet Alpha fictif. Coordination du projet fictif : nous avons animé la réunion de suivi avec les partenaires fictifs.',date:'2026-12-03',direction:'sent',sender:'Claire Test <consultant.a@example.test>',sentAt:'2026-12-03T08:14:00Z'},{id:'file-alpha',kind:'file',title:'Projet Alpha fictif - Planning de démonstration',text:'Projet Alpha fictif. Contrôle documentaire fictif : CDInnov a contrôlé les pièces et préparé le planning des jalons.',date:'2026-12-04'}];
 const betaSources=sources.map(source=>({...source,id:source.id.replace('alpha','beta'),title:source.title.replace('Alpha','Beta'),text:source.text.replace('Alpha','Beta')}));
 const firstSuggestions=[{text:'Animation d’une réunion de suivi avec les partenaires fictifs.',sourceIds:['mail-alpha'],confirmed:true},{text:'Préparation du planning fictif et contrôle des jalons.',sourceIds:['file-alpha'],confirmed:true}];
 const secondSuggestions=[{text:'Coordination des actions du projet Beta fictif.',sourceIds:['mail-beta'],confirmed:true},{text:'Mise à jour des jalons du dossier Beta fictif.',sourceIds:['mail-beta'],confirmed:true}];
 const plans={Alpha:{[initial.rows[0].label]:firstSuggestions,[initial.rows[1].label]:[{text:'Contrôle des pièces du projet Alpha fictif.',sourceIds:['file-alpha'],confirmed:true},{text:'Vérification complémentaire du dossier Alpha fictif.',sourceIds:['mail-alpha'],confirmed:true}]},Beta:{[initial.rows[0].label]:secondSuggestions,[initial.rows[1].label]:[{text:'Contrôle des pièces du projet Beta fictif.',sourceIds:['mail-beta'],confirmed:true},{text:'Vérification complémentaire du dossier Beta fictif.',sourceIds:['mail-beta'],confirmed:true}]}};
 const folder=resolve(out,'synthetic-folder');await mkdir(folder,{recursive:true});await writeFile(resolve(folder,'01-projet-alpha.txt'),'Projet Alpha fictif — 04/12/2026 — planning fictif.');await writeFile(resolve(folder,'02-incomplet.txt'),'Pièce fictive dont la lecture sera signalée incomplète.');
 const draft=quoteFixture('Facture fictive pour le test de l’assistant');draft.kind='invoice';draft.validUntil='';draft.references={...draft.references,marketId:'market-demo',marketReference:'M-DEMO',projectId:'project-alpha',project:'Projet Alpha fictif'};draft.details={...blankDocumentDetails(),periods:['S2'],interventions:initial.rows};
 const emails=['consultant.a@example.test','consultant.b@example.test'];
 const source=`import React,{useMemo,useState} from 'react';import{createRoot}from'react-dom/client';import{InterventionReport}from'./platform/client/billing-report';import './platform/client/billing.css';import './platform/client/billing-apple.css';
 window.qa={emails:${JSON.stringify(emails)},initial:${JSON.stringify(initial)},sources:${JSON.stringify(sources)},plans:${JSON.stringify(plans)},delayGraph:true,delayAI:true,delayFolder:true,prices:[],gates:{},timeoutControllers:[],calls:{timeout:[],popup:[],connection:[],disconnect:[],search:[],graphAbort:[],ai:[],save:[],preview:[],folderLoad:[],folderAbort:[],folderFilter:[],driveConnect:[],driveLists:[],driveLinks:[],driveSearch:[],driveReads:[]}};
 window.qa.hold=(key,signal)=>new Promise((resolve,reject)=>{const abort=()=>{delete window.qa.gates[key];reject(signal.reason||new DOMException('Interrompu','AbortError'));};signal?.throwIfAborted();window.qa.gates[key]=()=>{delete window.qa.gates[key];signal?.removeEventListener('abort',abort);resolve();};signal?.addEventListener('abort',abort,{once:true});});window.qa.release=key=>{if(!window.qa.gates[key])throw Error('Missing fixture gate '+key);window.qa.gates[key]();};
 function App(){const[actor,setActor]=useState(0),[reportEpoch,setReportEpoch]=useState(0);window.qa.changeActor=setActor;window.qa.replaceReport=(report,prices,id,number)=>{window.qa.initial=structuredClone(report);window.qa.prices=structuredClone(prices);window.qa.reportId=id;window.qa.reportNumber=number;setReportEpoch(value=>value+1);};const transport=useMemo(()=>({
 session:async()=>({email:window.qa.emails[actor],name:'Consultant fictif '+actor,permissions:{facturier:true}}),
 report:async()=>structuredClone(window.qa.initial),
 saveReport:async(id,version,data)=>{window.qa.calls.save.push({id,version,data:structuredClone(data)});window.qa.initial={...structuredClone(data),version:version+1};return structuredClone(window.qa.initial);},
 previewReport:async(id,data)=>{window.qa.calls.preview.push({id,data});return new Blob([Uint8Array.from(${JSON.stringify([...samplePDF()])})],{type:'application/pdf'});},
 reportPDF:async()=>new Blob([Uint8Array.from(${JSON.stringify([...samplePDF()])})],{type:'application/pdf'}),
 suggestReportWork:async(input)=>{const ordinal=window.qa.calls.ai.push({email:window.qa.emails[actor],input:structuredClone(input)});if(window.qa.delayAI)await window.qa.hold('ai:'+ordinal);if(window.qa.failAI)throw Object.assign(new Error(window.qa.failAI),{status:503});if(window.qa.timeoutHTTP){const controller=new AbortController();window.qa.timeoutControllers.push(controller);try{await fetch('/api/report-assistant-timeout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal:controller.signal});throw Error('The local timeout endpoint must not answer');}catch(error){window.qa.calls.timeout.push({name:error.name,message:error.message});throw error;}}if(window.qa.bulkMode==='evidence'){const response=await fetch('/api/report-assistant-fixture',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});const result=await response.json();if(!response.ok)throw Object.assign(new Error(result.error||'Local handler failed'),{status:response.status});return result;}if(window.qa.bulkMode==='empty')return{suggestions:[],diagnostics:{mode:'empty',reason:'model_empty',sources:input.sources.length,modelAccepted:0,evidenceAccepted:0}};return{suggestions:window.qa.emptyAI?[]:structuredClone(Object.values(window.qa.indirectPlans||window.qa.plans[input.scope.project.includes('Beta')?'Beta':'Alpha']).flat().filter(item=>item.sourceIds.every(id=>input.sources.some(source=>source.id===id))))};}
 }),[actor]);return <main className="bill-app"><InterventionReport key={reportEpoch} id={window.qa.reportId||'invoice-fictitious'} number={window.qa.reportNumber||'FACT-FICTIVE-001'} draft={${JSON.stringify(draft)}} context={{interventionReports:{},markets:[{id:'market-demo',reference:'M-DEMO',title:'Marché fictif',projects:[{id:'project-alpha',name:'Projet Alpha fictif',code:'ALPHA-FICTIF',startDate:'2026-01-01',endDate:'2027-12-31',notes:'',archived:false,orders:[]}],prices:window.qa.prices}]}} transport={transport}/></main>;}
 createRoot(document.getElementById('root')).render(<App/>);`;
 const outlookMock=`const connected=new Map();
 export async function reportOutlookConnection(transport){const{email}=await transport.session();window.qa.calls.connection.push({email});return connected.has(email)?{email}:null;}
 export async function connectReportOutlook(transport){const{email}=await transport.session();window.qa.calls.popup.push({email,prompt:'select_account',purpose:'report'});connected.set(email,true);return{email};}
 export async function disconnectReportOutlook(transport){const{email}=await transport.session();window.qa.calls.disconnect.push({email});connected.delete(email);}
 export async function searchReportOutlook(transport,scope,signal,onProgress,onWarning){signal?.throwIfAborted();const{email}=await transport.session();if(!connected.has(email))throw Error('Connectez le compte Microsoft du consultant actif.');const ordinal=window.qa.calls.search.push({email,scope:structuredClone(scope)});const sources=structuredClone(window.qa.sources.filter(source=>source.kind==='mail'||source.kind==='file'&&source.projectEvidence?.kind==='attachment')),total=sources.length;try{onProgress?.({phase:'identity',pages:0,candidates:0,read:0,sources:0});onProgress?.({phase:'folders',pages:0,candidates:0,read:0,sources:0});onProgress?.({phase:'search',pages:0,candidates:0,read:0,sources:0});if(window.qa.delayGraph)await window.qa.hold('graph:'+ordinal+':search',signal);onProgress?.({phase:'reading',pages:1,candidates:total,read:0,sources:0,total});if(window.qa.delayGraph)await window.qa.hold('graph:'+ordinal+':reading',signal);signal?.throwIfAborted();onProgress?.({phase:'complete',pages:1,candidates:total,read:total,sources:total,total});for(const warning of window.qa.outlookWarnings||[])onWarning?.(warning);return sources;}catch(error){if(signal?.aborted)window.qa.calls.graphAbort.push(ordinal);throw error;}}`;
 const driveMock=`const sessions=new Map(),folders=new Map();
 export async function reportDriveStatus(transport,projectKey){const{email}=await transport.session();return sessions.has(email)?{email,folder:folders.get(email+'|'+projectKey)||null}:null;}
 export async function connectReportDrive(transport){const{email}=await transport.session();window.qa.calls.driveConnect.push(email);sessions.set(email,true);return{email};}
 export async function listReportDriveFolders(transport,parentId,cursor,signal){signal?.throwIfAborted();window.qa.calls.driveLists.push(parentId);return{folders:parentId?[]:[{id:'folder-a',name:'Dossier projet de démonstration'}]};}
 export async function setReportDriveFolder(transport,projectKey,folder){const {email}=await transport.session();window.qa.calls.driveLinks.push({email,projectKey,folder});if(folder)folders.set(email+'|'+projectKey,folder);else folders.delete(email+'|'+projectKey);}
 export async function disconnectReportDrive(transport){const{email}=await transport.session();sessions.delete(email);for(const key of folders.keys())if(key.startsWith(email+'|'))folders.delete(key);}
 export async function searchReportDrive(transport,projectKey,scope,signal,onProgress,onWarning,fileHints){const {email}=await transport.session();if(!folders.get(email+'|'+projectKey))throw Error('Missing fixture folder');const ordinal=window.qa.calls.driveSearch.push({email,projectKey,fileHints});onProgress?.({phase:'metadata',files:1300,read:0});await window.qa.hold('drive:'+ordinal,signal);if(window.qa.driveFailure)throw Error('Dossier OneDrive temporairement inaccessible.');onProgress?.({phase:'reading',files:1300,read:1,total:1});window.qa.calls.driveReads.push('compte-rendu-synthetique.txt');return structuredClone(window.qa.driveSources||[]);}`;
 const localMock=`export async function loadReportFolder(files,{signal,onProgress,onWarning}){const ordinal=window.qa.calls.folderLoad.push({names:files.map(file=>file.name)});try{onProgress?.(0,files.length);if(window.qa.delayFolder)await window.qa.hold('folder:'+ordinal+':first',signal);onProgress?.(1,files.length);if(window.qa.delayFolder)await window.qa.hold('folder:'+ordinal+':second',signal);onWarning?.('Lecture locale incomplète pour « 02-incomplet.txt ». Fichier exclu des sources.');onProgress?.(2,files.length);return[{name:files.find(file=>file.name.startsWith('01-')).name,text:'Projet Alpha fictif — 04/12/2026 — planning de démonstration complet.'}];}catch(error){if(signal?.aborted)window.qa.calls.folderAbort.push(ordinal);throw error;}}
 export async function reportFolderSources(documents,scope,signal){signal?.throwIfAborted();window.qa.calls.folderFilter.push({names:documents.map(document=>document.name),scope:structuredClone(scope)});return scope.project.includes('Alpha')?structuredClone(window.qa.sources.filter(source=>source.kind==='file')):[];}`;
 const bundle=await build({stdin:{contents:source,resolveDir:root,loader:'tsx'},bundle:true,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',write:false,outfile:out+'/bundle.js',external:['/platform/pdf-editor-font.ttf'],define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'synthetic-report-services-only',setup(b){b.onResolve({filter:/(?:^|\/)billing-report-drive(?:\.ts)?$/},()=>({path:'drive',namespace:'report-fixture'}));b.onResolve({filter:/(?:^|\/)billing-report-outlook(?:\.ts)?$/},()=>({path:'outlook',namespace:'report-fixture'}));b.onResolve({filter:/(?:^|\/)billing-report-local(?:\.ts)?$/},()=>({path:'local',namespace:'report-fixture'}));b.onResolve({filter:/^\.\/billing-pdf-preview$/},()=>({path:'pdf',namespace:'report-fixture'}));b.onLoad({filter:/.*/,namespace:'report-fixture'},args=>({contents:args.path==='drive'?driveMock:args.path==='outlook'?outlookMock:args.path==='local'?localMock:'export function PDFPreview(){return <div data-testid="pdf-preview">Aperçu local du relevé</div>}',loader:args.path==='pdf'?'tsx':'ts',resolveDir:root}));}}]});
 const assets=new Map(bundle.outputFiles.map(file=>['/'+file.path.split(/[\\/]/).at(-1),file.contents]));
 const backendBundle=await build({entryPoints:[resolve(root,'platform/billing-report-assist-ai.ts')],bundle:true,format:'esm',platform:'node',write:false});
 const {interventionSuggestions}=await import('data:text/javascript;base64,'+Buffer.from(backendBundle.outputFiles[0].text).toString('base64'));
 const actualBackend=[],providerCalls=[],quotaRecords=[],serverErrors=[],timeoutHTTPRequests=[];
 const quotaDB={prepare(sql){const entry={sql};quotaRecords.push(entry);return{bind(...values){entry.values=values;return{async first(){return{reserved:1};},async run(){return{};}};}};}};
 // All existing fallbacks exercise an empty model. The sparse-answer case
 // returns exactly one real, quoted activity despite many available sources.
 const fixtureProvider={MARKETS_AI:{async run(model,input){
  providerCalls.push({model,input});
  const first=JSON.parse(input.messages.at(-1).content).sources.find(source=>source.id==='mail:rich-0');
  const suggestions=first?[{text:'Régularisation du dossier CRF',sourceIds:[first.id],confirmed:false,evidence:[{sourceId:first.id,quote:first.text}]}]:[];
  return{response:JSON.stringify({suggestions})};
 }}};
 const outlookBrand=await readFile(resolve(root,'icons/outlook-brand.png'));
 const server=createServer(async(request,response)=>{try{
  if(request.url==='/api/report-assistant-timeout'){
   assert.equal(request.method,'POST');const chunks=[];for await(const chunk of request)chunks.push(chunk);const entry={input:JSON.parse(Buffer.concat(chunks).toString()),closed:false};timeoutHTTPRequests.push(entry);response.on('close',()=>{entry.closed=true;});
   // Remain pending until Chromium aborts this real loopback fetch. No sleep,
   // external endpoint or mocked timeout/fallback implementation is involved.
   return;
  }
  if(request.url==='/api/report-assistant-fixture'){
   assert.equal(request.method,'POST');const chunks=[];for await(const chunk of request)chunks.push(chunk);const raw=Buffer.concat(chunks).toString();
   const endpointRequest=new Request('http://127.0.0.1/api/v1/billing/intervention-suggestions',{method:'POST',headers:{'Content-Type':request.headers['content-type']||''},body:raw});
   const result=await interventionSuggestions(endpointRequest,quotaDB,fixtureProvider,(status,body)=>Response.json(body,{status}));const body=await result.text();actualBackend.push({input:JSON.parse(raw),status:result.status,result:JSON.parse(body)});response.writeHead(result.status,Object.fromEntries(result.headers));response.end(body);return;
  }
  if(request.url==='/'){response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});response.end('<!doctype html><html lang="fr"><meta charset="utf-8"><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script type="module" src="/bundle.js"></script></html>');return;}
  if(request.url==='/icons/outlook-brand.png'){response.writeHead(200,{'Content-Type':'image/png'});response.end(outlookBrand);return;}
  const asset=assets.get(request.url);response.writeHead(asset?200:404,{'Content-Type':request.url?.endsWith('.css')?'text/css':'application/javascript'});response.end(asset);
 }catch(error){serverErrors.push(error.stack||String(error));response.writeHead(500,{'Content-Type':'application/json'});response.end(JSON.stringify({error:'Synthetic local handler failed'}));}});

 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 let browser,page;const errors=[],external=[];
 try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true});const context=await browser.newContext({viewport:{width:1440,height:1050},hasTouch:true,locale:'fr-FR',timezoneId:'Europe/Paris'});page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===base||url.protocol==='blob:'||url.protocol==='data:')return route.continue();external.push(url.origin);return route.abort();});
  await page.goto(base);await page.getByRole('button',{name:'Générer le relevé FACT-FICTIVE-001',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Relevé d’intervention',exact:true});await expect(dialog).toBeVisible();
  const row=index=>dialog.locator('.bill-line').nth(index);
  const work=index=>dialog.getByLabel('Travail effectué '+(index+1),{exact:true});
  const days=index=>dialog.getByLabel('Nombre de jours '+(index+1),{exact:true});
  const assist=()=>dialog.getByRole('region',{name:'Assistance du relevé',exact:true});
  const button=name=>dialog.getByRole('button',{name,exact:true});
  const proposalCard=()=>dialog.getByRole('region',{name:'Propositions de travaux',exact:true});
  const proposal=text=>proposalCard().getByRole('listitem').filter({has:page.getByText(text,{exact:true})});
  const assign=async(item,index)=>{
   await item.getByRole('button',{name:'Valider',exact:true}).click();
   const select=item.getByLabel('Intervention à renseigner',{exact:true});
   if(await select.isVisible()){
    await expect(select).toHaveValue('');
    await expect(item.getByRole('button',{name:'Ajouter à l’intervention',exact:true})).toBeDisabled();
    await select.selectOption(initial.rows[index].id);
    await item.getByRole('button',{name:'Ajouter à l’intervention',exact:true}).click();
   }
   await expect(item).toHaveCount(0);
  };
  const sourceInfo=item=>item.getByRole('button',{name:/^Source de la proposition /});
  const focusInfo=async item=>{const info=sourceInfo(item);await info.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');await expect(info).toBeFocused();return info;};

  const calls=key=>page.evaluate(key=>window.qa.calls[key].length,key);
  const gate=key=>page.waitForFunction(key=>!!window.qa.gates[key],key);
  const release=key=>page.evaluate(key=>window.qa.release(key),key);
  const showPerimeter=async()=>{const toggle=button('Périmètre de la recherche');if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();};
  const chooseFolder=async()=>{await showPerimeter();const chooser=page.waitForEvent('filechooser');await button('Ajouter un dossier').click();await(await chooser).setFiles(folder);};
  const progress=()=>dialog.getByRole('progressbar',{name:'Progression de l’analyse',exact:true});
  const folderProgress=()=>dialog.getByRole('progressbar',{name:'Chargement du dossier',exact:true});
  const assertSingleControls=async connected=>{const outlook=button(connected?'Outlook connecté':'Connecter Outlook');await expect(outlook).toHaveCount(1);const brand=outlook.locator('img.bill-outlook-icon');await expect(brand).toHaveCount(1);await expect(brand).toHaveAttribute('src','/icons/outlook-brand.png');await expect(brand).toHaveJSProperty('complete',true);assert.ok(await brand.evaluate(image=>image.naturalWidth>0),'The real local Outlook brand image must load');await expect(button('Lier un dossier OneDrive')).toHaveCount(1);await expect(button('Faire remplir par l’IA')).toHaveCount(1);for(let index=0;index<3;index++){await expect(row(index).getByRole('button',{name:'Faire remplir par l’IA',exact:true})).toHaveCount(0);}};
  await expect(dialog.locator('.bill-line')).toHaveCount(3);await assertSingleControls(false);await expect(work(0)).toHaveValue(manual);await expect(days(0)).toHaveValue('2,5');
  await expect(button('Connecter Outlook')).toBeEnabled();await expect(button('Faire remplir par l’IA')).toHaveCSS('background-color','rgb(112, 67, 182)');await expect(button('Faire remplir par l’IA')).toHaveCSS('color','rgb(255, 255, 255)');await page.evaluate(()=>{document.documentElement.dataset.theme='dark';});await expect(button('Faire remplir par l’IA')).toHaveCSS('background-color','rgb(174, 134, 240)');await assist().screenshot({path:out+'/global-controls-dark.png',animations:'disabled'});await page.evaluate(()=>{document.documentElement.dataset.theme='light';});


  // Native directory selection starts one explicit read. Held promises make
  // observed file counts testable without sleeps or artificial percentages.
  await chooseFolder();await gate('folder:1:first');await expect(folderProgress()).toHaveJSProperty('value',0);await expect(folderProgress()).toHaveJSProperty('max',2);await expect(button('Faire remplir par l’IA')).toBeDisabled();
  await release('folder:1:first');await gate('folder:1:second');await expect(folderProgress()).toHaveJSProperty('value',1);await button('Annuler le chargement').click();await expect(folderProgress()).toHaveCount(0);await expect(assist()).toContainText('Chargement du dossier annulé');await expect.poll(()=>calls('folderAbort')).toBe(1);assert.equal(await calls('search'),0);assert.equal(await calls('ai'),0);await expect(work(0)).toHaveValue(manual);
  await chooseFolder();await gate('folder:2:first');await expect(folderProgress()).toHaveJSProperty('value',0);await release('folder:2:first');await gate('folder:2:second');await expect(folderProgress()).toHaveJSProperty('value',1);await release('folder:2:second');await expect(folderProgress()).toHaveCount(0);await expect(assist()).toContainText('1 fichier lu');await expect(assist()).toContainText('02-incomplet.txt');await expect(assist()).toContainText('Fichier exclu des sources');
  await button('Connecter Outlook').click();await expect(button('Outlook connecté')).toBeVisible();await assertSingleControls(true);await expect(assist()).toContainText(emails[0]);assert.deepEqual(await page.evaluate(()=>window.qa.calls.popup),[{email:emails[0],prompt:'select_account',purpose:'report'}]);
  await showPerimeter();const project=()=>dialog.getByLabel('Projet à rechercher',{exact:true}),start=()=>dialog.getByLabel('Début de recherche',{exact:true}),end=()=>dialog.getByLabel('Fin de recherche',{exact:true});
  await project().fill('Projet Alpha fictif');await start().fill('2026-12-01');await end().fill('2026-12-04');

  // Outlook and optional local documents supply one semester-wide request.
  await button('Faire remplir par l’IA').click();await gate('graph:1:search');await expect(progress()).toBeVisible();await expect(assist()).toContainText('Recherche dans Outlook');await expect(progress()).not.toHaveAttribute('value',/.+/);assert.equal(await calls('ai'),0);
  await release('graph:1:search');await gate('graph:1:reading');await expect(assist()).toContainText('Lecture des e-mails Outlook');await expect(assist()).toContainText('0 sur 1');assert.equal(await calls('ai'),0);await assist().scrollIntoViewIfNeeded();await dialog.screenshot({path:out+'/global-progress-desktop.png',animations:'disabled'});
  await release('graph:1:reading');await gate('ai:1');await expect(progress()).toBeVisible();assert.equal(await calls('search'),1);assert.equal(await calls('folderFilter'),1);assert.equal(await calls('folderLoad'),2);
  await work(0).fill(liveManual);await days(0).fill('3,25');await release('ai:1');
  for(const item of Object.values(plans.Alpha).flat())await expect(proposal(item.text)).toBeVisible();
  await expect(proposal(firstSuggestions[0].text)).toContainText('Intervention 1 · '+initial.rows[0].label);
  await expect(button('Faire remplir par l’IA')).toBeEnabled();await expect(assist()).toContainText('1 intervention sans intitulé ignorée');await expect(proposalCard()).toHaveCount(1);
  await expect(proposalCard().getByRole('listitem')).toHaveCount(4);await expect(proposalCard().getByRole('checkbox')).toHaveCount(0);
  for(let index=0;index<3;index++)await expect(row(index).getByRole('region',{name:'Propositions',exact:true})).toHaveCount(0);
  const firstSearch=await page.evaluate(()=>window.qa.calls.search[0]);assert.equal(firstSearch.email,emails[0]);assert.deepEqual({project:firstSearch.scope.project,start:firstSearch.scope.start,end:firstSearch.scope.end,intervention:firstSearch.scope.intervention},{project:'Projet Alpha fictif',start:'2026-12-01',end:'2026-12-04',intervention:''});
  const firstInputs=await page.evaluate(()=>window.qa.calls.ai.map(call=>call.input));assert.equal(firstInputs.length,1,'One request for both rows');for(const input of firstInputs){assert.deepEqual(input.sources.map(source=>source.id).sort(),['file-alpha','mail-alpha']);for(const source of input.sources){assert.equal('sender' in source,false);assert.equal('sentAt' in source,false);assert.ok(!source.title.includes('incomplet'));}}
  await expect(proposalCard().locator('hr')).toHaveCount(0);const firstItem=proposal(firstSuggestions[0].text),accept=firstItem.getByRole('button',{name:'Valider',exact:true}),refuse=firstItem.getByRole('button',{name:'Refuser',exact:true});await expect(accept).toBeEnabled();await expect(refuse).toBeEnabled();
  const colors=await firstItem.evaluate(item=>{const color=label=>{const button=item.querySelector('button[aria-label="'+label+'"]'),style=getComputedStyle(button);return[style.color,style.backgroundColor];};return{accept:color('Valider'),refuse:color('Refuser')};});const green=value=>{const c=value.match(/[0-9.]+/g)?.map(Number)||[];return c[1]>c[0]+5&&c[1]>c[2]+5;},red=value=>{const c=value.match(/[0-9.]+/g)?.map(Number)||[];return c[0]>c[1]+20&&c[0]>c[2]+20;};assert.ok(colors.accept.some(green),'Valider must be green');assert.ok(colors.refuse.some(red),'Refuser must be red');const itemBox=await firstItem.boundingBox(),refuseBox=await refuse.boundingBox();assert.ok(itemBox&&refuseBox&&refuseBox.x>itemBox.x+itemBox.width/2&&itemBox.x+itemBox.width-refuseBox.x-refuseBox.width<35,'Per-proposal actions must align on the right');
  const sourceButton=await focusInfo(firstItem);let tooltip=page.getByRole('tooltip');await expect(tooltip).toBeVisible();await expect(tooltip).toBeInViewport({ratio:1});await expect(tooltip).toContainText('Claire Test');await expect(tooltip).toContainText('3 décembre 2026');await expect(tooltip).toContainText('09:14');const tooltipId=await tooltip.getAttribute('id');assert.ok(tooltipId);await expect(sourceButton).toHaveAttribute('aria-describedby',tooltipId);
  await project().focus();await page.setViewportSize({width:390,height:844});await sourceButton.tap();tooltip=page.getByRole('tooltip');await expect(tooltip).toBeVisible();await expect(tooltip).toBeInViewport({ratio:1});await expect(tooltip).toContainText('Claire Test');await expect(tooltip).toContainText('09:14');assert.ok(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth+2));await page.screenshot({path:out+'/source-tooltip-mobile.png',animations:'disabled'});await page.setViewportSize({width:1440,height:1050});

  // Changing the global scope invalidates every row, while prepared local
  // documents are reused from memory rather than read again for each AI call.
  await project().fill('Projet Beta fictif');await expect(proposalCard().getByRole('listitem')).toHaveCount(0);await expect(button('Insérer la sélection')).toHaveCount(0);await expect(work(0)).toHaveValue(liveManual);
  await page.evaluate(sources=>{window.qa.sources=sources;window.qa.delayGraph=false;window.qa.delayAI=false;},betaSources);await start().fill('2026-12-02');await button('Faire remplir par l’IA').click();for(let index=0;index<2;index++)for(const suggestion of plans.Beta[initial.rows[index].label])await expect(proposal(suggestion.text)).toBeVisible();
  assert.equal(await calls('search'),2);assert.equal(await calls('ai'),2);assert.equal(await calls('folderLoad'),2);assert.equal(await calls('folderFilter'),2);const allInputs=await page.evaluate(()=>window.qa.calls.ai.map(call=>call.input));assert.equal(allInputs.length,2,'One request per semester across different projects');for(const input of allInputs.slice(1)){assert.equal(input.scope.project,'Projet Beta fictif');assert.equal(input.scope.start,'2026-12-02');assert.deepEqual(input.sources.map(source=>source.id),['mail-beta']);}
  const selected=initial.rows.slice(0,2).map(row=>plans.Beta[row.label][0].text);for(let index=0;index<2;index++){const discarded=proposal(plans.Beta[initial.rows[index].label][1].text);await discarded.getByRole('button',{name:'Refuser',exact:true}).focus();await page.keyboard.press('Enter');await expect(discarded).toHaveCount(0);assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Refuser');await expect(assist()).toContainText('Proposition refusée.');await expect(work(0)).toHaveValue(liveManual);await expect(work(1)).toHaveValue(otherManual);}await expect(proposalCard()).toHaveCount(1);await expect(proposalCard().getByRole('listitem')).toHaveCount(2);await expect(button('Insérer la sélection')).toHaveCount(0);await dialog.screenshot({path:out+'/global-proposals-desktop.png',animations:'disabled'});
  await assign(proposal(selected[0]),0);await expect(proposal(selected[0])).toHaveCount(0);await expect(work(1)).toHaveValue(otherManual);await assign(proposal(selected[1]),1);await expect(proposal(selected[1])).toHaveCount(0);
  const inserted=[await work(0).inputValue(),await work(1).inputValue()];for(let index=0;index<2;index++){assert.ok(inserted[index].startsWith(index===0?liveManual:otherManual));assert.ok(inserted[index].includes('• '+selected[index]));assert.ok(!inserted[index].includes(plans.Beta[initial.rows[index].label][1].text));assert.ok(!inserted[index].includes(selected[1-index]));assert.ok(!/---|___|━━/.test(inserted[index]));}
  await expect(days(0)).toHaveValue('3,25');await expect(days(1)).toHaveValue('1');await expect(work(2)).toHaveValue(unlabelled);await expect(days(2)).toHaveValue('0,5');assert.equal(await calls('save'),0);await dialog.screenshot({path:out+'/inserted-work-desktop.png',animations:'disabled'});

  // An explicit cancellation stops the search before any further analysis.
  await page.evaluate(()=>{window.qa.delayGraph=true;window.qa.delayAI=true;});await button('Faire remplir par l’IA').click();await gate('graph:3:search');await button('Arrêter l’analyse').click();await expect(progress()).toHaveCount(0);await expect(assist()).toContainText('Analyse arrêtée');await expect.poll(()=>calls('graphAbort')).toBe(1);assert.equal(await calls('ai'),2);await expect(work(0)).toHaveValue(inserted[0]);await expect(work(1)).toHaveValue(inserted[1]);assert.equal(await calls('save'),0);

  // The only write is an explicit user save, after deleting the unlabelled
  // row. The persisted payload must include both selected descriptions and days.
  await button('Retirer intervention 3').click();await expect(dialog.locator('.bill-line')).toHaveCount(2);assert.equal(await calls('save'),0);
  await button('Enregistrer et voir le relevé').click();await expect(button('Modifier le relevé')).toBeVisible();await expect(button('Faire remplir par l’IA')).toHaveCount(0);assert.equal(await calls('save'),1);const written=await page.evaluate(()=>window.qa.calls.save[0]);assert.equal(written.id,'invoice-fictitious');assert.equal(written.version,0);assert.deepEqual(written.data.rows.map(row=>({id:row.id,description:row.description,days:row.days})),[{id:initial.rows[0].id,description:inserted[0],days:'3,25'},{id:initial.rows[1].id,description:inserted[1],days:'1'}]);assert.equal(written.data.date,initial.date);assert.equal(written.data.title,initial.title);assert.deepEqual(written.data.periods,initial.periods);
  await button('Modifier le relevé').click();await expect(button('Outlook connecté')).toBeVisible();await expect(work(0)).toHaveValue(inserted[0]);await expect(work(1)).toHaveValue(inserted[1]);await expect(days(0)).toHaveValue('3,25');assert.equal(await calls('popup'),1);
  // A new local selection exists before changing consultant, making the privacy
  // assertion independent of closing the assistant when switching to saved view.
  await page.evaluate(()=>{window.qa.delayFolder=false;});await chooseFolder();await expect(assist()).toContainText('1 fichier lu');await expect(button('Retirer le dossier')).toBeVisible();assert.equal(await calls('folderLoad'),3);
  await page.evaluate(()=>window.qa.changeActor(1));await expect(button('Modifier le relevé')).toBeVisible();await button('Modifier le relevé').click();await assertSingleControls(false);await expect(assist()).not.toContainText(emails[0]);await expect(button('Retirer le dossier')).toHaveCount(0);await expect(assist()).not.toContainText('1 fichier lu');await button('Connecter Outlook').click();await expect(assist()).toContainText(emails[1]);assert.deepEqual(await page.evaluate(()=>window.qa.calls.popup.map(call=>call.email)),emails);assert.equal(await calls('search'),3);assert.equal(await calls('folderLoad'),3);assert.equal(await calls('save'),1);
  await button('Fermer le relevé').click();await page.getByRole('button',{name:'Voir le relevé FACT-FICTIVE-001',exact:true}).click();await expect(button('Modifier le relevé')).toBeVisible();await expect(button('Faire remplir par l’IA')).toHaveCount(0);await expect(button('Connecter Outlook')).toHaveCount(0);await button('Modifier le relevé').click();await expect(button('Outlook connecté')).toBeVisible();await expect(button('Faire remplir par l’IA')).toHaveCount(1);await expect(work(0)).toHaveValue(inserted[0]);await expect(work(1)).toHaveValue(inserted[1]);assert.equal(await calls('popup'),2);assert.equal(await calls('save'),1);
  // UNIT-MAB diagnostics must distinguish no evidence, evidence that did not
  // produce suggestions, and a service failure. All mailbox data remains fictitious.
  await showPerimeter();await project().fill('UNIT-MAB');await start().fill('2026-03-01');await end().fill('2026-06-30');await page.evaluate(()=>{window.qa.sources=[];window.qa.delayGraph=false;window.qa.delayAI=false;window.qa.emptyAI=true;window.qa.failAI='';});
  const absent='Aucune source trouvée pour UNIT-MAB sur cette période.',noProposal='Aucune proposition retenue pour UNIT-MAB.';
  await button('Faire remplir par l’IA').click();await expect(assist()).toContainText(absent);await expect(assist()).not.toContainText(noProposal);await expect(assist().getByRole('alert')).toHaveCount(0);assert.equal(await calls('ai'),2,'No source means no model request');await dialog.screenshot({path:out+'/unit-mab-no-source.png',animations:'disabled'});
  const unitSource={id:'mail-unit-mab-fictitious',kind:'mail',title:'UNIT-MAB - Réunion entièrement fictive',text:'UNIT-MAB : un échange fictif évoque une prochaine réunion sans décrire de travail réalisé.',date:'2026-04-15',sender:'Camille Test <camille@example.test>',sentAt:'2026-04-15T08:30:00Z'};await page.evaluate(source=>{window.qa.sources=[source];},unitSource);
  await button('Faire remplir par l’IA').click();await expect(assist()).toContainText('1 e-mail trouvé');await expect(assist()).toContainText(noProposal);await expect(assist()).not.toContainText(absent);await expect(assist().getByRole('alert')).toHaveCount(0);assert.equal(await calls('ai'),3,'One global model request returns the empty result');await expect(dialog.getByRole('checkbox')).toHaveCount(0);await expect(button('Insérer la sélection')).toHaveCount(0);await dialog.screenshot({path:out+'/unit-mab-no-proposals.png',animations:'disabled'});
  const serviceError='Le service de suggestions fictif est indisponible.';await page.evaluate(message=>{window.qa.emptyAI=false;window.qa.failAI=message;},serviceError);await button('Faire remplir par l’IA').click();await expect(assist().getByRole('alert')).toHaveText(serviceError);await expect(assist()).not.toContainText(absent);await expect(assist()).not.toContainText(noProposal);await expect(button('Insérer la sélection')).toHaveCount(0);assert.equal(await calls('ai'),4);await expect(work(0)).toHaveValue(inserted[0]);await expect(work(1)).toHaveValue(inserted[1]);await expect(days(0)).toHaveValue('3,25');await expect(days(1)).toHaveValue('1');assert.equal(await calls('save'),1);await dialog.screenshot({path:out+'/unit-mab-service-error.png',animations:'disabled'});
  // Linked mailbox context can establish project membership without adding
  // a project name to the original message. Such suggestions require a choice.
  const linkKinds=['folder','attachment','conversation','correspondents'];
  const linkLabels=['Dossier Outlook associé','Pièce jointe associée','Conversation liée au projet','Correspondants habituels du projet'];
  const indirectSources=linkKinds.map((kind,index)=>({id:'mail:opaque-'+kind,kind:'mail',title:['Réunion de coordination fictive','Documents transmis pour vérification','Retour sur nos échanges fictifs','Points convenus avec les partenaires'][index],text:['La réunion fictive a permis de coordonner les pièces du dossier.','Les documents fictifs ont été préparés et vérifiés avant transmission.','La conversation fictive a permis de suivre les retours sur le planning.','Les partenaires fictifs ont organisé la collecte des justificatifs.'][index],date:'2026-04-15',sender:'Contact Test <private.'+kind+'@example.test>',sentAt:'2026-04-15T08:30:00Z',projectEvidence:{kind,reference:'UNIT-MAB'},outlookMessageId:'OUTLOOK-RAW-PRIVATE-'+kind,conversationId:'THREAD-RAW-PRIVATE-'+kind,correspondents:['CORRESPONDENT-PRIVATE-'+kind+'@example.test']}));
  const attachmentSource={id:'file:opaque-attachment',kind:'file',title:'Compte-rendu-fictif.pdf',text:'Les pièces fictives ont été contrôlées et les points de suivi consolidés.',date:'2026-04-15',projectEvidence:{kind:'attachment',reference:'UNIT-MAB'},outlookAttachmentId:'ATTACHMENT-RAW-PRIVATE'};
  const directSource={id:'mail:opaque-direct',kind:'mail',title:'UNIT-MAB - Validation fictive explicite',text:'UNIT-MAB : validation explicite du compte rendu de coordination fictif.',date:'2026-04-15',sender:'Direct Test <private.direct@example.test>',sentAt:'2026-04-15T09:00:00Z'};
  const linkedSuggestions=[{text:'Coordination des pièces du dossier fictif.',sourceIds:[indirectSources[0].id],confirmed:true},{text:'Préparation des documents fictifs transmis en pièce jointe.',sourceIds:[indirectSources[1].id,attachmentSource.id],confirmed:true},{text:'Suivi des retours de la conversation fictive.',sourceIds:[indirectSources[2].id],confirmed:true},{text:'Collecte des justificatifs auprès des partenaires fictifs.',sourceIds:[indirectSources[3].id],confirmed:true},{text:'Validation explicite du compte rendu UNIT-MAB.',sourceIds:[directSource.id],confirmed:true},{text:'Coordination croisée du compte rendu et du dossier fictifs.',sourceIds:[directSource.id,indirectSources[0].id],confirmed:true}];
  const linkedRowTwo={text:'Contrôle des éléments de la pièce jointe fictive.',sourceIds:[attachmentSource.id],confirmed:true};
  const sourceFixtures=[...indirectSources,attachmentSource,directSource];for(const source of sourceFixtures.slice(0,-1)){assert.ok(!source.title.includes('UNIT-MAB'));assert.ok(!source.text.includes('UNIT-MAB'));}
  await page.evaluate(({sources,plans})=>{window.qa.sources=sources;window.qa.indirectPlans=plans;window.qa.failAI='';window.qa.emptyAI=false;},{sources:sourceFixtures,plans:{[initial.rows[0].label]:linkedSuggestions,[initial.rows[1].label]:[linkedRowTwo]}});
  await button('Faire remplir par l’IA').click();const linkedItem=index=>proposal(linkedSuggestions[index].text);
  for(let index=0;index<linkedSuggestions.length;index++){await expect(linkedItem(index)).toBeVisible();if(index!==4)await expect(linkedItem(index)).toContainText(/À confirmer|à affecter/i);}await expect(proposalCard()).toHaveCount(1);await expect(proposalCard().getByRole('checkbox')).toHaveCount(0);await expect(work(0)).toHaveValue(inserted[0]);await expect(work(1)).toHaveValue(inserted[1]);
  const linkedSecond=proposal(linkedRowTwo.text);await expect(linkedSecond).toContainText(/À confirmer|à affecter/i);await expect(assist()).toContainText('1 extrait de pièce jointe');
  const linkedInputs=await page.evaluate(()=>window.qa.calls.ai.slice(-1).map(call=>call.input));assert.equal(await calls('ai'),5);assert.equal(await calls('search'),7);
  for(const input of linkedInputs){assert.equal(input.scope.project,'UNIT-MAB');assert.equal(input.scope.start,'2026-03-01');assert.equal(input.scope.end,'2026-06-30');assert.deepEqual(input.sources.map(source=>source.id).sort(),sourceFixtures.map(source=>source.id).sort());const wire=JSON.stringify(input);assert.ok(!wire.includes('@example.test'));assert.ok(!/OUTLOOK-RAW-PRIVATE|THREAD-RAW-PRIVATE|CORRESPONDENT-PRIVATE|ATTACHMENT-RAW-PRIVATE/.test(wire));for(const original of sourceFixtures){const sent=input.sources.find(source=>source.id===original.id);assert.equal(sent.title,original.title);assert.equal(sent.text,original.text);assert.equal('sender' in sent,false);assert.equal('sentAt' in sent,false);if(original.projectEvidence)assert.deepEqual(sent.projectEvidence,original.projectEvidence);}}
  for(let index=0;index<4;index++){await focusInfo(linkedItem(index));const reason=page.getByRole('tooltip');await expect(reason).toBeVisible();await expect(reason).toContainText(linkLabels[index]);}
  const folderTip=sourceInfo(linkedItem(0));await project().focus();await page.setViewportSize({width:390,height:844});await folderTip.tap();const mobileReason=page.getByRole('tooltip');await expect(mobileReason).toBeVisible();await expect(mobileReason).toBeInViewport({ratio:1});await expect(mobileReason).toContainText(linkLabels[0]);await page.screenshot({path:out+'/indirect-folder-tooltip-mobile.png',animations:'disabled'});await page.setViewportSize({width:1440,height:1050});
  await linkedItem(4).getByRole('button',{name:'Refuser',exact:true}).click();await expect(linkedItem(4)).toHaveCount(0);await expect(work(0)).toHaveValue(inserted[0]);await expect(work(1)).toHaveValue(inserted[1]);await dialog.screenshot({path:out+'/indirect-proposals-desktop.png',animations:'disabled'});await assign(linkedItem(0),0);await expect(linkedItem(0)).toHaveCount(0);await expect(work(1)).toHaveValue(inserted[1]);await assign(linkedSecond,1);await expect(linkedSecond).toHaveCount(0);
  const linkedText=[await work(0).inputValue(),await work(1).inputValue()];assert.ok(linkedText[0].startsWith(inserted[0]));assert.ok(linkedText[0].includes('• '+linkedSuggestions[0].text));for(const suggestion of linkedSuggestions.slice(1))assert.ok(!linkedText[0].includes(suggestion.text));assert.ok(linkedText[1].startsWith(inserted[1]));assert.ok(linkedText[1].includes('• '+linkedRowTwo.text));await expect(days(0)).toHaveValue('3,25');await expect(days(1)).toHaveValue('1');assert.equal(await calls('save'),1,'Accepting a proposal never saves automatically');
  // The reported 31-message partial search is reproduced with distinct bodies.
  // Source 31 has clear work evidence and should rank into the first bounded batch.
  const readingWarnings=['Une pièce jointe invalide a été ignorée.','La recherche des dossiers Outlook a atteint sa limite ; certains dossiers n’ont pas été parcourus.','La lecture des dossiers du projet est partielle ; les autres éléments restent disponibles.','Le complément Outlook a atteint sa limite ; certains échanges de la période n’ont pas été lus.','Limite de lecture des pièces jointes atteinte pour cette recherche.','Certaines pièces jointes n’ont pas été lues : limite de cette recherche atteinte.'];
  const bulkSources=Array.from({length:31},(_,index)=>({id:'mail:bulk-'+(index+1),kind:'mail',title:'UNIT-MAB — Échange fictif '+String(index+1).padStart(2,'0'),text:'UNIT-MAB : message fictif distinct '+(index+1)+' concernant un prochain échange, sans description de travail accompli.',date:'2026-04-15',direction:'received',sender:'Contact fictif '+(index+1)+' <bulk.'+(index+1)+'@example.test>',sentAt:'2026-04-15T08:30:00Z'}));
  const useful=bulkSources[30];useful.direction='sent';useful.title='UNIT-MAB — Compte rendu financier';useful.text='UNIT-MAB. Nous avons transmis le compte rendu financier à l’équipe.';
  const recovered={text:'Transmission du compte rendu financier',sourceIds:[useful.id],confirmed:false};
  await page.evaluate(({sources,warnings,label,id,suggestion})=>{window.qa.sources=sources;window.qa.outlookWarnings=[...warnings,warnings[0]];window.qa.bulkMode='empty';window.qa.bulkLabel=label;window.qa.bulkGoodId=id;window.qa.bulkSuggestion=suggestion;},{sources:bulkSources,warnings:readingWarnings,label:initial.rows[0].label,id:useful.id,suggestion:recovered});
  const bulkStart=await calls('ai');await button('Faire remplir par l’IA').click();await expect(assist()).toContainText('31 e-mails trouvés');await expect(assist()).toContainText(/\d+ extraits transmis à l’analyse/);await expect(assist()).toContainText(noProposal);await expect(assist()).toContainText('Lecture Outlook partielle.');await expect(button('Insérer la sélection')).toHaveCount(0);await expect(work(0)).toHaveValue(linkedText[0]);await expect(work(1)).toHaveValue(linkedText[1]);
  const bulkInputs=await page.evaluate(start=>window.qa.calls.ai.slice(start).map(call=>call.input),bulkStart);const bulkIds=bulkInputs.flatMap(input=>input.sources.map(source=>source.id));assert.equal(new Set(bulkIds).size,bulkIds.length,'Distinct input sources across all calls');assert.ok(bulkInputs.every(input=>input.sources.length<=30));assert.ok(bulkInputs[0].sources.some(source=>source.id===useful.id),'Clear evidence in message 31 reaches the first batch');
  const warningDetails=assist().locator('details').filter({hasText:'Détails de la recherche Outlook'});await expect(warningDetails).toHaveCount(1);await expect(warningDetails).toHaveJSProperty('open',false);for(const warning of readingWarnings)await expect(warningDetails.getByText(warning,{exact:true})).not.toBeVisible();const compact=await assist().innerText();for(const warning of readingWarnings)assert.ok(!compact.includes(warning),'Full warning phrases must not precede the report');await assist().scrollIntoViewIfNeeded();await dialog.screenshot({path:out+'/partial-outlook-empty.png',animations:'disabled'});
  await warningDetails.locator('summary').click();for(const warning of readingWarnings){await expect(warningDetails.getByText(warning,{exact:true})).toBeVisible();await expect(warningDetails.getByText(warning,{exact:true})).toHaveCount(1);}await warningDetails.locator('summary').click();
  const review=assist().locator('details').filter({hasText:'Voir les sources repérées'});await expect(review).toHaveCount(1);await expect(review).toHaveJSProperty('open',false);await review.locator('summary').first().click();await expect(review).toContainText(bulkSources[0].title);await expect(review).toContainText(useful.title);assert.match(await review.innerText(),/15 avril 2026|15\/04\/2026|2026-04-15/);for(const source of bulkSources)await expect(review.getByText(source.text,{exact:true})).not.toBeVisible();const reviewText=await review.innerText();assert.ok(!reviewText.includes('message fictif distinct'));assert.ok(!reviewText.includes('Nous avons transmis le compte rendu financier à l’équipe.'));await dialog.screenshot({path:out+'/partial-outlook-source-review.png',animations:'disabled'});await review.locator('summary').first().click();
  await page.evaluate(()=>{window.qa.bulkMode='evidence';});await button('Faire remplir par l’IA').click();const recoveredItem=proposal(recovered.text);await expect(recoveredItem).toBeVisible();await expect(work(0)).toHaveValue(linkedText[0]);await expect(work(1)).toHaveValue(linkedText[1]);await expect(assist()).toContainText('Travaux repérés directement dans les extraits');await expect(assist()).toContainText('Lecture Outlook partielle.');await expect(proposalCard().getByRole('checkbox')).toHaveCount(0);await expect(button('Insérer la sélection')).toHaveCount(0);assert.equal(actualBackend.length,bulkInputs.length);assert.equal(providerCalls.length,actualBackend.filter(call=>call.result.diagnostics.sources>0).length,'Batches without usable evidence do not invoke the provider');assert.equal(quotaRecords.length,providerCalls.length);for(const call of actualBackend.filter(call=>call.input.sources.some(item=>item.id===useful.id))){assert.equal(call.status,200);assert.equal(call.result.diagnostics.mode,'evidence');assert.equal(call.result.diagnostics.reason,'model_empty');assert.ok(call.result.suggestions.some(item=>item.text===recovered.text&&item.sourceIds.includes(useful.id)&&item.confirmed===false));assert.ok(call.input.sources.some(item=>item.id===useful.id));}await dialog.screenshot({path:out+'/partial-outlook-recovered-work.png',animations:'disabled'});await assign(recoveredItem,0);await expect(recoveredItem).toHaveCount(0);const finalWork=await work(0).inputValue();assert.ok(finalWork.startsWith(linkedText[0]));assert.ok(finalWork.includes('• '+recovered.text));await expect(work(1)).toHaveValue(linkedText[1]);await expect(days(0)).toHaveValue('3,25');await expect(days(1)).toHaveValue('1');assert.equal(await calls('save'),1);
  // Four BPU rows must not turn thematic correspondence into a guessed
  // completed activity or an automatic allocation to a profile/location.
  const bpuLabels=['Consultant Junior Corse','Consultant Sénior Corse','Consultant Junior Continental','Consultant Sénior Continental'];
  const bpuRows=bpuLabels.map((label,index)=>({id:'lead-row-'+(index+1),priceId:'lead-price-'+(index+1),label,description:'Note manuelle conservée pour '+label+'.',days:['1','1,5','2','0,5'][index]}));
  const bpuPrices=bpuLabels.map((label,index)=>({id:bpuRows[index].priceId,label,profile:label.includes('Junior')?'Junior':'Sénior',location:label.includes('Continental')?'Continental':'Corse',unit:'day',amountMinor:50000+index*10000,startDate:'',endDate:'',status:'proposed',notes:'',source:{documentId:'',locator:'',note:''}}));
  const thematicReport={version:0,date:'2026-12-05',title:'Relevé de contrôle UNIT-MAB',periods:['S2'],rows:bpuRows};
  const themes=['UNIT-MAB. Pouvez-vous préciser les pièces justificatives nécessaires au compte rendu financier ?','Si prega di chiarire la rendicontazione e i giustificativi per il progetto UNIT-MAB.','UNIT-MAB. Richieste del certificatore di primo livello; prossima riunione del comitato e verbale su Jems.'];
  const thematicMails=Array.from({length:29},(_,index)=>({id:'mail:lead-'+(index+1),kind:'mail',title:'UNIT-MAB — Correspondance thématique '+String(index+1).padStart(2,'0'),text:themes[index%themes.length]+' Référence de correspondance '+(index+1)+'.',date:'2026-11-23',direction:'received',sender:'Contact de test <lead.'+(index+1)+'@example.test>',sentAt:'2026-11-23T09:30:00Z'}));
  const invitation=thematicMails[0];invitation.title='UNIT-MAB — COPIL et COTECH du 23/11/2026';invitation.text='UNIT-MAB. Invitation au COPIL et au COTECH du 23/11/2026.\nLieu : Bonifacio, Rondinara.';
  const thematicAttachments=Array.from({length:4},(_,index)=>({id:'file:lead-attachment-'+(index+1),kind:'file',title:'UNIT-MAB — Document thématique '+(index+1)+'.pdf',text:[themes[0],themes[1],themes[2],'UNIT-MAB. Quels éléments prévoir pour le procès-verbal de la prochaine réunion du comité de pilotage sur Jems ?'][index],date:'2026-11-23',projectEvidence:{kind:'attachment',reference:'UNIT-MAB'}}));
  const thematicSources=[...thematicMails,...thematicAttachments];const previousBackendCount=actualBackend.length,previousProviderCount=providerCalls.length;
  await page.evaluate(({report,prices,sources})=>{window.qa.sources=sources;window.qa.outlookWarnings=[];window.qa.bulkMode='evidence';window.qa.replaceReport(report,prices,'invoice-leads-fictitious','FACT-PISTES-002');},{report:thematicReport,prices:bpuPrices,sources:thematicSources});
  await page.getByRole('button',{name:'Générer le relevé FACT-PISTES-002',exact:true}).click();await expect(dialog.locator('.bill-line')).toHaveCount(4);await expect(button('Outlook connecté')).toBeVisible();await showPerimeter();await project().fill('UNIT-MAB');await start().fill('2026-11-01');await end().fill('2026-11-30');
  await button('Faire remplir par l’IA').click();const leadsRegion=proposalCard();await expect(leadsRegion).toHaveCount(1);await expect(leadsRegion).toBeVisible();await expect(assist()).toContainText('29 e-mails trouvés');await expect(assist()).toContainText('4 extraits de pièces jointes');await expect(assist()).toContainText(/\d+ propositions? à valider\./);await expect(button('Insérer la sélection')).toHaveCount(0);await expect(leadsRegion.getByRole('checkbox')).toHaveCount(0);
  const leadResponses=actualBackend.slice(previousBackendCount);assert.ok(leadResponses.length>0&&leadResponses.length<4);assert.equal(providerCalls.length,previousProviderCount+leadResponses.length);for(const call of leadResponses){assert.equal(call.status,200);assert.deepEqual(call.result.suggestions,[]);assert.ok(call.result.leads.length>0);assert.equal(call.result.diagnostics.mode,'leads');assert.equal(call.result.diagnostics.modelAccepted,0);assert.equal(call.result.diagnostics.evidenceAccepted,0);for(const lead of call.result.leads){assert.ok(lead.sourceIds.length>0);assert.ok(lead.sourceIds.every(id=>call.input.sources.some(source=>source.id===id)));assert.equal('confirmed' in lead,false);}}
  const invitationLead=leadResponses.flatMap(call=>call.result.leads).find(lead=>/\bCOPIL\b/.test(lead.text)&&/\bCOTECH\b/.test(lead.text)&&/23\/11\/2026/.test(lead.text));assert.ok(invitationLead,'An invitation establishes a dated COPIL/COTECH topic, not an animation or attendance claim');assert.ok(invitationLead.sourceIds.includes(invitation.id));assert.doesNotMatch(invitationLead.text,/\b(?:animation|participation|animé|participé)\b/i);
  for(let index=0;index<4;index++){await expect(work(index)).toHaveValue(bpuRows[index].description);await expect(days(index)).toHaveValue(bpuRows[index].days);await expect(dialog.getByLabel('Prestation du relevé '+(index+1),{exact:true})).toHaveValue(bpuRows[index].priceId);await expect(row(index).getByRole('region',{name:'Propositions',exact:true})).toHaveCount(0);}assert.equal(await calls('save'),1);await expect(leadsRegion.getByLabel('Intervention à renseigner',{exact:true})).toHaveCount(0);
  const eventCard=proposal(invitationLead.text);await expect(eventCard).toContainText('Piste à affecter');await expect(dialog.getByText('Voir l’extrait source',{exact:true})).toHaveCount(0);await expect(button('Modifier et affecter')).toHaveCount(0);
  const invitationInfo=await focusInfo(eventCard),leadTooltip=page.getByRole('tooltip');await expect(leadTooltip).toBeVisible();await expect(leadTooltip).toContainText('23 novembre 2026');await expect(leadTooltip).not.toContainText(invitation.text);await invitationInfo.scrollIntoViewIfNeeded();await dialog.screenshot({path:out+'/lead-source-tooltip.png',animations:'disabled'});
  const refusedLead=leadResponses.flatMap(call=>call.result.leads).find(lead=>lead.text!==invitationLead.text);assert.ok(refusedLead);const refusedItem=proposal(refusedLead.text);await refusedItem.getByRole('button',{name:'Refuser',exact:true}).click();await expect(refusedItem).toHaveCount(0);for(let index=0;index<4;index++)await expect(work(index)).toHaveValue(bpuRows[index].description);
  await eventCard.getByRole('button',{name:'Valider',exact:true}).click();const target=eventCard.getByLabel('Intervention à renseigner',{exact:true}),leadText=eventCard.getByLabel('Texte à ajouter',{exact:true});await expect(target).toHaveValue('');await expect(target).toBeFocused();await expect(leadText).toHaveValue(invitationLead.text);await expect(eventCard.getByRole('button',{name:'Ajouter à l’intervention',exact:true})).toBeDisabled();await target.selectOption({label:'Intervention 2 · '+bpuLabels[1]});await leadText.fill('Texte annulé sans insertion.');await eventCard.getByRole('button',{name:'Annuler',exact:true}).click();for(let index=0;index<4;index++)await expect(work(index)).toHaveValue(bpuRows[index].description);
  await eventCard.getByRole('button',{name:'Valider',exact:true}).click();await expect(target).toHaveValue('');await target.selectOption({label:'Intervention 2 · '+bpuLabels[1]});const manualLead='Vérification manuelle du rôle au COPIL/COTECH du 23/11/2026 à Bonifacio, Rondinara, à compléter après consultation des sources.';await leadText.fill(manualLead);await dialog.screenshot({path:out+'/leads-bpu-four-lines.png',animations:'disabled'});await eventCard.getByRole('button',{name:'Ajouter à l’intervention',exact:true}).click();await expect(eventCard).toHaveCount(0);await expect(assist()).toContainText('Proposition ajoutée à l’intervention 2.');
  for(let index=0;index<4;index++){const description=await work(index).inputValue();if(index===1){assert.ok(description.startsWith(bpuRows[index].description));assert.ok(description.includes(manualLead));assert.ok(!description.includes(invitationLead.text));}else assert.equal(description,bpuRows[index].description);await expect(days(index)).toHaveValue(bpuRows[index].days);await expect(dialog.getByLabel('Prestation du relevé '+(index+1),{exact:true})).toHaveValue(bpuRows[index].priceId);}assert.equal(await calls('save'),1,'A sourced lead is never saved or allocated without the explicit user action');await dialog.screenshot({path:out+'/lead-single-row-assigned.png',animations:'disabled'});
  // A partial Outlook search has already acquired usable sources when its
  // deadline expires. One real HTTP timeout must not strand four BPU rows or
  // leak technical exceptions: the real batch derives unassigned local leads.
  const deadlineWarning='La durée maximale de recherche Outlook est atteinte ; seuls les éléments déjà lus sont proposés.';
  const timeoutValid=[{id:'mail:timeout-financial',kind:'mail',title:'UNIT-MAB — Compte rendu financier',text:'UNIT-MAB. Pouvez-vous préciser les pièces nécessaires au compte rendu financier ?',date:'2026-11-23',sender:'Contact Timeout <timeout.contact@example.test>',sentAt:'2026-11-23T09:30:00Z'},{...invitation,id:'mail:timeout-committee'}];
  const timeoutInvalid=[{id:'mail:timeout-foreign',kind:'mail',title:'Projet BOREAL — Plateforme Synergie',text:'Projet BOREAL. Questions relatives à la plateforme Synergie.',date:'2026-11-23'},{id:'mail:timeout-old',kind:'mail',title:'UNIT-MAB — Pièces justificatives',text:'UNIT-MAB. Quels sont les justificatifs à prévoir ?',date:'2026-10-23'}];
  const timeoutAIStart=await calls('ai'),timeoutSearchStart=await calls('search'),timeoutProviderStart=providerCalls.length,timeoutBackendStart=actualBackend.length;
  await page.evaluate(({report,prices,sources,warning})=>{window.qa.sources=sources;window.qa.outlookWarnings=[warning];window.qa.timeoutHTTP=true;window.qa.replaceReport(report,prices,'invoice-timeout-fictitious','FACT-DELAI-003');},{report:thematicReport,prices:bpuPrices,sources:[...timeoutValid,...timeoutInvalid],warning:deadlineWarning});
  await page.getByRole('button',{name:'Générer le relevé FACT-DELAI-003',exact:true}).click();await expect(dialog.locator('.bill-line')).toHaveCount(4);await expect(button('Outlook connecté')).toBeVisible();await showPerimeter();await project().fill('UNIT-MAB');await start().fill('2026-11-01');await end().fill('2026-11-30');await button('Faire remplir par l’IA').click();
  await expect.poll(()=>timeoutHTTPRequests.length).toBe(1);await expect(progress()).toHaveJSProperty('value',0);await expect(progress()).toHaveJSProperty('max',1);await expect(proposalCard()).toHaveCount(0);assert.equal(await calls('ai'),timeoutAIStart+1);for(let index=0;index<4;index++)await expect(work(index)).toHaveValue(bpuRows[index].description);
  const timeoutInput=timeoutHTTPRequests[0].input;assert.deepEqual(timeoutInput.sources.map(source=>source.id).sort(),timeoutValid.map(source=>source.id).sort());assert.ok(!JSON.stringify(timeoutInput).includes('@example.test'));await page.evaluate(()=>window.qa.timeoutControllers.at(-1).abort(new DOMException('signal timed out','TimeoutError')));
  await expect(button('Faire remplir par l’IA')).toBeEnabled();await expect(proposalCard()).toHaveCount(1);await expect(proposalCard()).toBeVisible();await expect(assist()).toContainText('Lecture Outlook partielle.');await expect(assist()).toContainText('L’analyse IA a dépassé son délai. 2 extraits examinés localement.');await expect(assist()).not.toContainText('extraits transmis à l’analyse');await expect(assist()).not.toContainText('intervention en erreur');await expect(assist().getByRole('alert')).toHaveCount(0);await expect(dialog).not.toContainText('signal timed out');await expect(dialog).not.toContainText('TimeoutError');assert.equal(await calls('ai'),timeoutAIStart+1,'A timeout must switch all remaining rows to local review without more network requests');assert.equal(await calls('search'),timeoutSearchStart+1);assert.equal(timeoutHTTPRequests.length,1);assert.equal(actualBackend.length,timeoutBackendStart);assert.equal(providerCalls.length,timeoutProviderStart);assert.deepEqual(await page.evaluate(()=>window.qa.calls.timeout),[{name:'TimeoutError',message:'signal timed out'}]);await expect.poll(()=>timeoutHTTPRequests[0].closed).toBe(true);
  const localFinancial=proposal('Échanges sur le compte rendu financier'),localCommittee=proposal(invitationLead.text);await expect(localFinancial).toHaveCount(1);await expect(localCommittee).toHaveCount(1);await expect(localFinancial).toContainText('Piste à affecter');await expect(proposalCard().getByRole('listitem')).toHaveCount(2);await expect(proposalCard().getByLabel('Intervention à renseigner',{exact:true})).toHaveCount(0);await expect(proposalCard().getByRole('checkbox')).toHaveCount(0);await expect(proposalCard()).not.toContainText('Synergie');await expect(proposalCard()).not.toContainText('justificatives');await expect(proposalCard()).not.toContainText('premier niveau');for(let index=0;index<4;index++){await expect(work(index)).toHaveValue(bpuRows[index].description);await expect(days(index)).toHaveValue(bpuRows[index].days);}assert.equal(await calls('save'),1);await dialog.screenshot({path:out+'/partial-outlook-analysis-timeout.png',animations:'disabled'});
  await focusInfo(localFinancial);await expect(page.getByRole('tooltip')).toContainText(timeoutValid[0].sender);await expect(page.getByRole('tooltip')).toContainText('23 novembre 2026');await localFinancial.getByRole('button',{name:'Valider',exact:true}).click();const timeoutTarget=localFinancial.getByLabel('Intervention à renseigner',{exact:true}),timeoutText=localFinancial.getByLabel('Texte à ajouter',{exact:true});await expect(timeoutTarget).toHaveValue('');await expect(localFinancial.getByRole('button',{name:'Ajouter à l’intervention',exact:true})).toBeDisabled();for(let index=0;index<4;index++)await expect(work(index)).toHaveValue(bpuRows[index].description);await timeoutTarget.selectOption({label:'Intervention 3 · '+bpuLabels[2]});const timeoutWording='Vérification manuelle des échanges relatifs au compte rendu financier UNIT-MAB.';await timeoutText.fill(timeoutWording);await localFinancial.getByRole('button',{name:'Ajouter à l’intervention',exact:true}).click();await expect(localFinancial).toHaveCount(0);for(let index=0;index<4;index++){await expect(work(index)).toHaveValue(bpuRows[index].description+(index===2?'\n• '+timeoutWording:''));await expect(days(index)).toHaveValue(bpuRows[index].days);await expect(dialog.getByLabel('Prestation du relevé '+(index+1),{exact:true})).toHaveValue(bpuRows[index].priceId);}assert.equal(await calls('save'),1);
  // Re-running with only invalid sources must not manufacture a local card or
  // issue another HTTP request; prior explicit edits remain untouched.
  await page.evaluate(sources=>{window.qa.sources=sources;},timeoutInvalid);await button('Faire remplir par l’IA').click();await expect(button('Faire remplir par l’IA')).toBeEnabled();await expect(proposalCard()).toHaveCount(0);await expect(assist()).toContainText('Aucun extrait exploitable n’a été sélectionné.');await expect(assist()).not.toContainText('L’analyse IA a dépassé son délai.');await expect(assist().getByRole('alert')).toHaveCount(0);assert.equal(await calls('ai'),timeoutAIStart+1);assert.equal(timeoutHTTPRequests.length,1);for(let index=0;index<4;index++)await expect(work(index)).toHaveValue(bpuRows[index].description+(index===2?'\n• '+timeoutWording:''));assert.equal(await calls('save'),1);
  // The folder picker and Graph are mocked at the Microsoft transport boundary.
  // Search and report insertion follow the real component and semester batch.
  const driveTitle='Dossier projet de démonstration';
  const emailWork='Transmission du rapport partenaire RP.1.';
  const invitationWork='Échanges sur la préparation du comité.';
  const driveWork='Contrôle et formalisation du dossier administratif.';
  const driveMail={id:'mail:drive-case',kind:'mail',fileHints:['Dossier administratif.txt'],title:'Projet Alpha fictif — rapport partenaire et comité',text:'Projet Alpha fictif. Nous avons transmis le rapport partenaire RP.1 et organisé le comité de suivi.',date:'2026-11-23',direction:'sent',sender:'Consultant de test <agent@example.test>',sentAt:'2026-11-23T09:30:00Z'};
  const driveDocument={id:'drive:admin-fixture',kind:'file',title:'Dossier administratif.txt',text:'Projet Alpha fictif. Le 23/11/2026, nous avons contrôlé et formalisé le dossier administratif. Nous avons transmis le rapport partenaire RP.1.',date:'2026-11-23',projectEvidence:{kind:'folder',reference:'Projet Alpha fictif'}};
  const drivePlan={
   mail:[{text:emailWork,sourceIds:[driveMail.id],confirmed:true},{text:invitationWork,sourceIds:[driveMail.id],confirmed:false}],
   drive:[{text:emailWork,sourceIds:[driveDocument.id],confirmed:true},{text:invitationWork,sourceIds:[driveDocument.id],confirmed:false},{text:driveWork,sourceIds:[driveDocument.id],confirmed:true}]
  };
  await page.evaluate(({report,prices,mail,document,plan})=>{
   Object.assign(window.qa,{sources:[mail],driveSources:[document],indirectPlans:plan,delayGraph:false,delayAI:false,timeoutHTTP:false,failAI:'',bulkMode:'',emptyAI:false,outlookWarnings:[]});
   window.qa.replaceReport(report,prices,'invoice-drive-fictitious','FACT-DRIVE-004');
  },{report:thematicReport,prices:bpuPrices,mail:driveMail,document:driveDocument,plan:drivePlan});
  await page.getByRole('button',{name:'Générer le relevé FACT-DRIVE-004',exact:true}).click();
  await expect(button('Outlook connecté')).toBeVisible();
  await button('Lier un dossier OneDrive').click();
  const picker=page.getByRole('dialog',{name:'Dossier OneDrive du projet',exact:true});
  await expect(picker).toBeVisible();
  await picker.getByRole('button',{name:driveTitle,exact:true}).click();
  await picker.getByRole('button',{name:'Lier ce dossier',exact:true}).click();
  await expect(picker).toHaveCount(0);
  await expect(button('OneDrive · '+driveTitle)).toBeVisible();
  assert.equal(await calls('driveConnect'),1);
  assert.equal(await calls('driveLinks'),1);
  assert.equal(await calls('driveReads'),0,'Linking a folder must not open a file');
  assert.equal(await calls('driveSearch'),0,'Linking a folder must not start a search');
  await button('Faire remplir par l’IA').click();
  await gate('drive:1');assert.deepEqual(await page.evaluate(()=>window.qa.calls.driveSearch[0].fileHints),['Dossier administratif.txt']);const partial=proposal(emailWork),discard=proposal(invitationWork);
  await expect(partial).toBeVisible();await expect(discard).toBeVisible();
  await expect(partial).toContainText(/à affecter/i);await expect(discard.getByRole('button',{name:'Refuser'})).toBeEnabled();
  await discard.getByRole('button',{name:'Refuser'}).click();await expect(discard).toHaveCount(0);
  await partial.getByRole('button',{name:'Valider'}).click();const driveTarget=partial.getByLabel('Intervention à renseigner',{exact:true});await expect(driveTarget).toHaveValue('');
  await driveTarget.selectOption(bpuRows[2].id);await partial.getByRole('button',{name:'Ajouter à l’intervention'}).click();
  await expect(work(2)).toHaveValue(bpuRows[2].description+'\n• '+emailWork);
  await expect(partial).toHaveCount(0);assert.equal(await calls('driveReads'),0);
  await release('drive:1');const additional=proposal(driveWork);await expect(additional).toBeVisible();
  await expect(button('Faire remplir par l’IA')).toBeEnabled();
  await expect(partial).toHaveCount(0);await expect(discard).toHaveCount(0);
  await expect(proposalCard()).toHaveCount(1);await expect(proposalCard().getByRole('listitem')).toHaveCount(1);
  await focusInfo(additional);await expect(page.getByRole('tooltip')).toContainText(driveDocument.title);
  assert.equal(await calls('driveReads'),1);
  for(let i=0;i<4;i++){await expect(work(i)).toHaveValue(bpuRows[i].description+(i===2?'\n• '+emailWork:''));await expect(days(i)).toHaveValue(bpuRows[i].days);}
  const extraWork='Mise à jour de la liste des partenaires du projet.';
  await page.evaluate(({mail,text})=>{
   window.qa.driveFailure=true;
   window.qa.sources.push({...mail,id:'mail:additional',title:'Projet Alpha fictif — partenaires',text:'Projet Alpha fictif. Nous avons mis à jour la liste des partenaires.'});
   window.qa.indirectPlans.mail.push({text,sourceIds:['mail:additional'],confirmed:true});
  },{mail:driveMail,text:extraWork});
  await button('Faire remplir par l’IA').click();await gate('drive:2');await release('drive:2');
  await expect(button('Faire remplir par l’IA')).toBeEnabled();
  await expect(assist()).toContainText(/OneDrive.*inaccessible/i);
  await expect(proposal(extraWork)).toBeVisible();await expect(proposal(invitationWork)).toHaveCount(0);
  await expect(proposal(driveWork)).toHaveCount(0);assert.equal(await calls('driveReads'),1);
  await expect(work(2)).toHaveValue(bpuRows[2].description+'\n• '+emailWork);assert.equal(await calls('save'),1);

  // OneDrive is independent of Mail.Read. A consultant with just a bound
  // document folder can start immediately, using the same scoped file budget.
  const mailboxSearches=await calls('search');
  await button('Déconnecter Outlook').click();await expect(button('Connecter Outlook')).toBeVisible();
  await page.evaluate(()=>{window.qa.driveFailure=false;});
  await button('Faire remplir par l’IA').click();await gate('drive:3');
  assert.equal(await calls('search'),mailboxSearches);
  assert.deepEqual(await page.evaluate(()=>window.qa.calls.driveSearch[2].fileHints),[]);
  await release('drive:3');await expect(proposal(driveWork)).toBeVisible();
  await expect(button('Faire remplir par l’IA')).toBeEnabled();

  // Several lines in one semester, including two distinct meetings of the
  // same committee. No consultant profile is stated in the messages.
  await button('OneDrive · '+driveTitle).click();
  await picker.getByRole('button',{name:'Déconnecter OneDrive',exact:true}).click();
  await expect(picker).toHaveCount(0);
  const richRows=bpuRows.map((row,i)=>({...row,days:['9','1,5','1','1'][i]}));
  const richReport={...thematicReport,title:'Relevé de démonstration multi-interventions',rows:richRows};
  const richMails=[
   'Nous avons régularisé le dossier CRF.',
   'Nous avons formalisé le dossier administratif.',
   'Nous avons traité les pièces administratives.',
   'Nous avons assuré le suivi administratif.',
   'Nous avons échangé sur le dossier C1N.',
   'Nous avons saisi le compte rendu financier.',
   'Nous avons échangé avec le certificateur de premier niveau.',
   'Nous avons animé le COPIL du 09/11/2026 à Bastia.',
   'Nous avons animé le COPIL du 08/10/2026 à Bastia.',
   'Nous avons participé au COTECH du 07/09/2026.',
   'Nous avons transmis le rapport partenaire RP.4.',
   'Nous avons transmis le rapport de projet R.4.',
   'Nous avons contrôlé les pièces justificatives.',
  ].map((text,index)=>({id:'mail:rich-'+index,kind:'mail',title:'Projet Alpha fictif — travaux '+index,text,date:'2026-11-15',direction:'sent',sentAt:'2026-11-15T10:15:00Z'}));
  const richStart=actualBackend.length,savesBefore=await calls('save'),searchesBefore=await calls('search');
  await page.evaluate(({report,prices,sources})=>{
   window.qa.sources=sources;window.qa.bulkMode='evidence';window.qa.outlookWarnings=[];
   window.qa.replaceReport(report,prices,'invoice-rich-fictitious','FACT-RICHE-004');
  },{report:richReport,prices:bpuPrices,sources:richMails});
  await page.getByRole('button',{name:'Générer le relevé FACT-RICHE-004',exact:true}).click();
  await button('Connecter Outlook').click();await expect(button('Outlook connecté')).toBeVisible();
  await showPerimeter();await start().fill('2026-07-01');await end().fill('2026-12-31');
  await button('Faire remplir par l’IA').click();
  await expect(proposalCard()).toBeVisible();
  await expect(button('Faire remplir par l’IA')).toBeEnabled();
  const richCalls=actualBackend.slice(richStart);
  assert.equal(await calls('search'),searchesBefore+1);
  assert.equal(richCalls.length,1,'One request for all four interventions');
  const {input:richInput,result:richResult}=richCalls[0];
  assert.equal(richResult.diagnostics.modelAccepted,1,'The model supplied only one valid item');
  assert.equal(richResult.suggestions.length,13,'Recover all supported activities instead of capping the entire report at six');
  assert.equal(richInput.activityLimit,13,'The requested activity budget incorporates the four durations');
  assert.equal(richResult.diagnostics.evidenceAccepted,12);
  assert.equal(new Set(richResult.suggestions.map(item=>item.text)).size,13);
  assert.deepEqual(new Set(richResult.suggestions.flatMap(item=>item.sourceIds)),new Set(richMails.map(source=>source.id)));
  const expectedRows=structuredClone(richRows);
  for(const [index,item] of richResult.suggestions.entries()){
   const card=proposal(item.text),targetIndex=index<6?0:index<9?1:index<11?2:3;
   await expect(card).toHaveCount(1);await expect(card).toContainText('Piste à affecter');
   await card.getByRole('button',{name:'Valider',exact:true}).click();
   const target=card.getByLabel('Intervention à renseigner',{exact:true});
   await expect(target).toHaveValue('');await target.selectOption(richRows[targetIndex].id);
   await expect(card.getByLabel('Texte à ajouter',{exact:true})).toHaveValue(item.text);
   await card.getByRole('button',{name:'Ajouter à l’intervention',exact:true}).click();
   await expect(card).toHaveCount(0);
   expectedRows[targetIndex].description+='\n• '+item.text;
   await expect(work(targetIndex)).toHaveValue(expectedRows[targetIndex].description);
  }
  assert.equal(await calls('save'),savesBefore);
  await expect.poll(()=>page.evaluate(()=>window.qa.calls.preview.at(-1)?.data.rows)).toEqual(expectedRows);
  await button('Enregistrer et voir le relevé').click();
  await expect(button('Modifier le relevé')).toBeVisible();
  assert.deepEqual(await page.evaluate(()=>window.qa.calls.save.at(-1).data.rows),expectedRows);
  const downloaded=page.waitForEvent('download');await button('Télécharger le relevé').click();
  const pdf=await downloaded;
  assert.equal(pdf.suggestedFilename(),'Releve-FACT-RICHE-004.pdf');
  assert.deepEqual(await readFile(await pdf.path()),Buffer.from(samplePDF()));
  await button('Fermer le relevé').click();
  await page.getByRole('button',{name:'Voir le relevé FACT-RICHE-004',exact:true}).click();
  await button('Modifier le relevé').click();
  for(const [index,expected] of expectedRows.entries()){
   await expect(work(index)).toHaveValue(expected.description);
   await expect(days(index)).toHaveValue(expected.days);
  }
  assert.equal(await calls('save'),savesBefore+1,'Viewing, downloading and reopening do not save again');

  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(serverErrors,[]);await writeFile(out+'/checks.json',JSON.stringify({completed:true,oneDriveBindingHasNoContentRead:true,slowDriveAllowsOutlookReview:true,decidedWorkDoesNotReappear:true,driveErrorRetainsOutlookWork:true,fixture:'synthetic consultant sessions, local Microsoft/AI/PDF doubles',singleGlobalControls:true,realLocalOutlookBrand:true,purpleAIButtonLightAndDark:true,distinctUNITMABDiagnostics:true,indirectMembershipWithoutChangingMessage:true,indirectSuggestionsRequireConfirmation:true,indirectReasonsKeyboardAndTouch:true,privateMailboxMetadataExcludedFromAI:true,attachmentExcerptCountSeparated:true,thirtyOneMailsPartialReadDetailed:true,recoveredEvidenceModeDisplayed:true,realLocalHandlerRecoversAfterEmptyProvider:true,realLocalHandlerSuppliesThematicLeads:true,twentyNineMailsAndFourAttachmentsFourBPURows:true,datedInvitationDoesNotInventRole:true,sourceMetadataOnlyNoExcerpt:true,singleProposalCard:true,acceptRejectPerProposal:true,rejectNeverChangesWork:true,leadRequiresChosenRowAndManualWording:true,leadOnlyChangesSelectedRow:true,transmittedExcerptCountIsDistinct:true,emptySourceReviewWithoutInventedWork:true,oneOutlookSearchPerBatch:true,semesterWideRequests:true,realHTTPTimeoutRecoversFourRowsLocally:true,oneTimedOutRequestPerBatch:true,timeoutNeverExposesRawError:true,timeoutRequiresValidSourceAndExplicitInsertion:true,folderProgressCancelPartial:true,folderLoadedOnceAndReused:true,observedOutlookAndAIProgress:true,analysisCancellation:true,dedicatedPopupPerConsultant:true,focusAndTouchSourceTooltip:true,scopeInvalidatesAllRows:true,assistantOnlyWhileEditing:true,editsDuringAnalysisPreserved:true,manualTextAndDaysPreserved:true,selectedRoundBulletsOnly:true,noAutomaticSave:true,oneExplicitSaveWithBothRows:true,savedReportReloaded:true,noExternalTraffic:true,calls:await page.evaluate(()=>window.qa.calls),actualBackend,providerCalls,quotaRecords,timeoutHTTPRequests,serverErrors,errors,external},null,2));
 }catch(error){if(page){await page.screenshot({path:out+'/failure.png',fullPage:true,animations:'disabled'}).catch(()=>{});await writeFile(out+'/failure.txt',(error.stack||String(error))+'\n'+JSON.stringify({errors,external,actualBackend,serverErrors})+'\n\n'+await page.locator('body').innerText()).catch(()=>{});}throw error;}finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
