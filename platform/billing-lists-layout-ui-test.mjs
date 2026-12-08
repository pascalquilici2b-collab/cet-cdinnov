/** Real portal + Worker/D1/R2 layout regression, using synthetic business documents only.
 * Source: node --test platform/billing-lists-layout-ui-test.mjs
 * Packaged: FRONTEND_ARTIFACT=/absolute/frontend MARCHES_TEST_WORKER=/absolute/entry.mjs
 * MARCHES_TEST_COMPATIBILITY_DATE=2026-06-09 node --test platform/billing-lists-layout-ui-test.mjs
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {build} from 'esbuild';
import vm from 'node:vm';
import {testEnvironment,users} from '../marches/test.mjs';
import {dashboardFixture} from './dashboard-fixture.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {samplePDF} from './billing-quote-fixture.mjs';
import {createHash} from 'node:crypto';
import {invoiceFixture,paymentFixtureTools} from './billing-payments-fixture.mjs';

const root=resolve(import.meta.dirname,'..');
const {chromium,expect}=createRequire(process.env.PLAYWRIGHT_PACKAGE||resolve(root,'package.json'))('playwright/test');

test('real quote and invoice lists retain every field and control inside the portal at desktop, intermediate and phone widths', {timeout:180000},async()=>{
 const compiledAssets=!!process.env.FRONTEND_ARTIFACT,publicRoot=resolve(process.env.FRONTEND_ARTIFACT||root);
 const out=resolve(process.env.PORTAL_QA||resolve(root,'.private/billing-lists-layout-ui'+(compiledAssets?'-compiled':'')));
 await mkdir(out,{recursive:true});
 // Build source modules privately: the test never changes the shipped bundles.
 const react=compiledAssets?null:await build({entryPoints:[resolve(root,'platform/client/finance.tsx'),resolve(root,'platform/client/billing.tsx')],outdir:out,bundle:true,format:'esm',platform:'browser',target:'es2022',write:false,jsx:'automatic',external:['/platform/pdf-editor-font.ttf'],loader:{'.component.css':'text'},define:{'process.env.NODE_ENV':'"production"'}});
 const assets=new Map((react?.outputFiles||[]).map(file=>['/platform/'+file.path.split(/[\\/]/).at(-1),file.contents]));
 const outbound=[],errors=[],external=[],requests=[];
 const ctx=await testEnvironment({outboundService:request=>{outbound.push({method:request.method,url:request.url});return new Response('External services disabled in this synthetic test',{status:503});}});
 let server,browser,page;
 try{
  await migrateBilling(ctx.db);
  const portal=dashboardFixture(ctx.accounts,'2026-12-08');Object.assign(portal,{types:[{code:'ALIM_TRANSFO_CP',libelle:'Alimentation – Transformation CP en CET',categorie:'Alimentation',signe:1,compteCP:'Non',epargne:'Oui',monetisation:'Oui'}],mouvements:[],params:{entreprise:'Société de démonstration',unite:'Jours',plafondGlobal:150,plafondCPan:10,anneeSuivi:2026,dispositifs:'Dispositif synthétique'}});portal.salaries.forEach(employee=>{delete employee.photo;delete employee.payslip;});
  const longClient='Office de démonstration des études territoriales et de la coordination internationale — Service de programmation et d’évaluation des projets européens';
  const unbrokenClient='LaboratoireDeDemonstrationDesSystemesDInformationEtDesContratsTerritoriauxSansSeparateur';
  const longTitle='Accompagnement synthétique de la programmation territoriale, coordination des partenaires et préparation des pièces justificatives — RéférenceTechniqueSansSeparateurABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const longCode='AFFAIRE-DEMONSTRATION-2026-REFERENCE-ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const pdf=samplePDF(),pdfSource={name:'archive-synthetique.pdf',url:'data:application/pdf;base64,'+pdf.toString('base64'),sha256:createHash('sha256').update(pdf).digest('hex')};
  portal.codesAffaires=[{id:'77777777-3333-4333-8333-333333333333',code1:26,code2:800,pilote:'QA',label:'Marché synthétique pour vérification responsive',client:longClient,montantHT:4321.25,progress:0}];
  portal.factures=[
   {id:'import-layout-pdf',number:'IMP-DEMONSTRATION-2026-001234',client:longClient,description:'Archive PDF — '+longTitle,label:'Archive PDF — '+longTitle,code:longCode,dateFacture:'2026-11-06',ht:9876543.21,ttc:11851851.85,pdfSource},
   {id:'import-layout-no-pdf',number:'IMP-DEMONSTRATION-2021-987654',client:unbrokenClient,description:'Archive sans PDF — '+longTitle,label:'Archive sans PDF — '+longTitle,code:'25 715',dateFacture:'2021-03-16',ht:-12345.67,ttc:-14814.8}
  ];
  await ctx.setPortal(JSON.stringify(portal));const session=await ctx.login(users[0]);
  const headers={Cookie:session.cookie,'X-CDInnov-Request':'1',Origin:'https://app.cdinnov.eu','Content-Type':'application/json'};
  const api=(path,method='GET',body,extra={})=>ctx.worker.dispatchFetch('https://preview.test'+path,{method,headers:{...headers,...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const json=async(response,status=200)=>{assert.equal(response.status,status,await response.clone().text());return response.json();};
  const tools=await paymentFixtureTools(ctx,session.cookie);
  const input=(title,buyer=longClient)=>{const data=invoiceFixture(title);data.issueDate='2026-11-02';data.dueDate='2026-11-30';data.buyer.name=buyer;data.lines[0].unitPrice='123456.78';data.references.businessCode='26 800';return data;};
  const draft=await tools.create(input('Brouillon — '+longTitle),false);
  const issued=await tools.create(input('Facture émise — '+longTitle,unbrokenClient));
  const quoteInput=input('Devis brouillon — '+longTitle);quoteInput.kind='quote';quoteInput.validUntil='2027-01-31';quoteInput.seller.siren='';quoteInput.seller.siret='';quoteInput.references.businessCode=longCode;
  const quoteDraft=await tools.quoteCreate(quoteInput,false);
  const issuedQuoteInput=input('Devis finalisé — '+longTitle,unbrokenClient);issuedQuoteInput.kind='quote';issuedQuoteInput.validUntil='2027-01-31';
  const quoteIssued=await tools.quoteCreate(issuedQuoteInput);
  const documentBefore=(await ctx.db.prepare('SELECT * FROM billing_documents ORDER BY id').all()).results;
  const issuancesBefore=(await ctx.db.prepare('SELECT * FROM billing_issuances ORDER BY id').all()).results;
  const importedBefore=(await ctx.db.prepare('SELECT * FROM portal_invoices ORDER BY record_key').all()).results;
  const portalBefore=await json(await api('/api/v1/portal')),publicSession={...session};delete publicSession.cookie;
  const boot=`state={...freshState(),...${JSON.stringify(portalBefore.workspace)}};AUTH_USER=${JSON.stringify(users[0])};budgetsSession=${JSON.stringify(publicSession)};setSession(AUTH_USER);window.CDISession.accept(budgetsSession);portalVersion=${portalBefore.version};portalClean=JSON.stringify(state);cloudEnabled=()=>true;agendaPortrait=()=>'';budgetsObserveClients=()=>{};budgetsClients=[];budgetsSyncClients=async()=>budgetsClients;notify=()=>{throw Error('Notifications disabled in tests');};unlockApp(${JSON.stringify(users[0])});setView('facturier','codes');`;
  let html=await readFile(resolve(publicRoot,'index.html'),'utf8');assert.ok(html.includes('\nbootAuth();'));html=html.replace('\nbootAuth();',()=> '\n'+boot);
  await writeFile(resolve(out,'fixture.html'),html);for(const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))new vm.Script(script[1]);
  const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.ttf':'font/ttf','.json':'application/json','.wasm':'application/wasm','.pfb':'application/octet-stream','.bcmap':'application/octet-stream','.gz':'application/gzip'};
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
   const file=resolve(publicRoot,'.'+decodeURIComponent(name));
   if(!file.startsWith(publicRoot+sep)||!mime[extname(file)]||/[/\\](?:\.git|node_modules|\.build|\.private)[/\\]/.test(name))throw Error('Outside public tree');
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
  await page.goto(base);
  const codes=page.locator('[data-react-finance="facturier"]');
  await codes.getByRole('button',{name:'Retour vers factures et devis',exact:true}).click();
  const table=()=>page.locator('.bill-list-table'),rows=()=>table().locator('tbody>tr'),card=()=>page.locator('.bill-list');
  const navigate=async kind=>{await page.getByRole('navigation',{name:'Documents commerciaux'}).getByRole('button',{name:kind==='quote'?'Devis':'Factures',exact:true}).click();await expect(table()).toHaveAttribute('data-kind',kind);await expect(rows()).toHaveCount(kind==='quote'?2:4);await page.evaluate(()=>document.fonts.ready);};
  const results=[],baselines=new Map();
  const setContainerWidth=async target=>{
   let width=target+350;
   for(let pass=0;pass<5;pass++){await page.setViewportSize({width:Math.round(width),height:1100});const box=await card().boundingBox();assert.ok(box);if(Math.abs(box.width-target)<=2)return;width+=target-box.width;}
   assert.ok(Math.abs((await card().boundingBox()).width-target)<=3,'Requested real portal card width '+target);
  };
  // Inspect the actual boxes and their parents; hiding horizontal overflow is not a pass.
  const geometry=async caseName=>{
   const snapshot=await card().evaluate(element=>{
    const rect=node=>{const r=node.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
    const visible=node=>{const s=getComputedStyle(node),r=node.getBoundingClientRect();return s.display!=='none'&&s.visibility!=='hidden'&&r.width>0&&r.height>0;};
    const label=node=>node.getAttribute('aria-label')||node.getAttribute('title')||node.textContent.trim().replace(/\s+/g,' ');
    const box=rect(element),violations=[],near=(a,b)=>a>=b-2;
    const contained=(node,parent,what)=>{const r=rect(node),p=rect(parent);if(!near(r.x,p.x)||!near(p.right,r.right))violations.push({type:what,label:label(node),node:r,parent:p});};
    const ancestors=[];for(let node=element;node;node=node.parentElement){const r=rect(node);ancestors.push({tag:node.tagName,id:node.id,className:node.className,width:r.width,clientWidth:node.clientWidth,scrollWidth:node.scrollWidth});if(node.clientWidth&&node.scrollWidth>node.clientWidth+2)violations.push({type:'ancestor overflow',tag:node.tagName,id:node.id,className:node.className,client:node.clientWidth,scroll:node.scrollWidth});}
    for(const node of element.querySelectorAll('.bill-document-rows,.bill-list-table,.bill-list-table tbody,.bill-list-table tbody>tr')){if(node.scrollWidth>node.clientWidth+2)violations.push({type:'row/table overflow',node:node.className||node.tagName,client:node.clientWidth,scroll:node.scrollWidth});contained(node,element,'list box outside card');}
    const contents=[...element.querySelectorAll('tbody>tr')].map(row=>{
     const cells=[...row.querySelectorAll(':scope>td[data-column]')];
     for(const cell of cells){contained(cell,element,'cell outside card');contained(cell,row,'cell outside row');if(!visible(cell))violations.push({type:'hidden information',column:cell.dataset.column});if(cell.scrollWidth>cell.clientWidth+2)violations.push({type:'cell content clipped',column:cell.dataset.column,client:cell.clientWidth,scroll:cell.scrollWidth});}
     for(const node of row.querySelectorAll('[data-column="label"],.bill-list-client>span:last-child')){const style=getComputedStyle(node);if(style.textOverflow==='ellipsis'||(style.webkitLineClamp&&style.webkitLineClamp!=='none'))violations.push({type:'long content truncated',label:label(node)});if(node.scrollHeight>node.clientHeight+2)violations.push({type:'vertical text clipping',label:label(node),client:node.clientHeight,scroll:node.scrollHeight});}
     const controls=[...row.querySelectorAll('button,a,input,select,[role="combobox"]')].filter(visible);
     for(const node of controls){contained(node,element,'control outside card');contained(node,node.closest('td'),'control outside cell');if(node.closest('[data-column="action"]')){contained(node,row.querySelector('[data-column="action"]'),'action outside its box');if(rect(node).width<24||rect(node).height<24)violations.push({type:'action too small',label:label(node),box:rect(node)});}}
     const actions=controls.filter(node=>node.closest('[data-column="action"]'));
     for(let i=0;i<actions.length;i++)for(let j=i+1;j<actions.length;j++){const a=rect(actions[i]),b=rect(actions[j]);if(Math.min(a.right,b.right)-Math.max(a.x,b.x)>2&&Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)>2)violations.push({type:'actions overlap',a:label(actions[i]),b:label(actions[j])});}
     return{columns:cells.map(cell=>cell.dataset.column),text:cells.map(cell=>cell.textContent.trim().replace(/\s+/g,' ')),controls:controls.map(node=>({label:label(node),disabled:node.disabled,box:rect(node)}))};
    });
    const toolbarControls=[...element.querySelectorAll('.bill-list-heading button,.bill-list-toolbar button,.bill-list-toolbar input,.bill-list-toolbar select,.bill-list-toolbar [role="combobox"],.bill-pagination button,.bill-pagination select')].filter(visible);
    for(const node of toolbarControls)contained(node,element,'toolbar/pagination outside card');
    return{viewport:innerWidth,card:box,container:rect(element.querySelector('.bill-document-rows')),tableDisplay:getComputedStyle(element.querySelector('table')).display,ancestors,rows:contents,toolbarControls:toolbarControls.map(node=>label(node)),violations};
   });
   const kind=await table().getAttribute('data-kind'),columns=kind==='invoice'?['business-code','document','label','client','date','status','amount','action']:['document','label','client','date','reference','status','amount','action'];
   for(const row of snapshot.rows)assert.deepEqual(row.columns,columns,'All information columns remain rendered at '+caseName);
   const comparable=snapshot.rows.map(row=>({columns:row.columns,text:row.text,controls:row.controls.map(({label,disabled})=>({label,disabled}))}));
   if(!baselines.has(kind))baselines.set(kind,comparable);else assert.deepEqual(comparable,baselines.get(kind),'No field or control disappears or changes at '+caseName);
   results.push({case:caseName,kind,...snapshot});
   if(snapshot.violations.length)await page.screenshot({path:resolve(out,caseName+'-overflow.png'),fullPage:true,animations:'disabled'});
  };
  for(const kind of ['invoice','quote']){
   await navigate(kind);
   for(const theme of ['light','dark']){
    await page.evaluate(theme=>CDITheme.set(theme),theme);
    for(const width of [1190,1060,1050,950,850]){await setContainerWidth(width);await geometry(kind+'-card-'+width+'-'+theme);if([1190,950].includes(width))await page.screenshot({path:resolve(out,kind+'-card-'+width+'-'+theme+'.png'),fullPage:true,animations:'disabled'});}
    for(const width of [390,320]){await page.setViewportSize({width,height:1000});await geometry(kind+'-mobile-'+width+'-'+theme);await page.screenshot({path:resolve(out,kind+'-mobile-'+width+'-'+theme+'.png'),fullPage:true,animations:'disabled'});}
    await page.setViewportSize({width:1920,height:1100});await geometry(kind+'-wide-'+theme);
   }
  }
  await writeFile(resolve(out,'layout-measurements.json'),JSON.stringify(results,null,2));
  const violations=results.flatMap(result=>result.violations.map(problem=>({case:result.case,...problem})));
  assert.deepEqual(violations,[],'Every list, parent, cell and action must fit without horizontal scrolling');
  assert.ok(results.some(result=>result.container.width>=1060&&result.tableDisplay==='table'),'Wide presentation remains a native table');
  assert.ok(results.some(result=>result.container.width<1060&&result.tableDisplay==='block'),'Intermediate presentation adapts to its own container');
  // Actual controls, search/filter navigation and keyboard row activation work.
  await page.setViewportSize({width:1290,height:1050});await page.evaluate(()=>CDITheme.set('light'));await navigate('invoice');
  const search=page.getByLabel('Rechercher un document',{exact:true});await search.fill('Brouillon —');await expect(rows()).toHaveCount(1);const draftRow=rows().first();await draftRow.focus();await expect(draftRow).toBeFocused();await page.keyboard.press('Enter');await expect(page.locator('.bill-editor')).toBeVisible();await page.locator('.bill-back').click();await expect(table()).toBeVisible();await search.fill('');await expect(rows()).toHaveCount(4);
  await page.getByLabel('Filtrer par statut',{exact:true}).selectOption('draft');await expect(rows()).toHaveCount(1);await expect(rows().first()).toContainText(draft.data.title);await page.getByRole('button',{name:'Réinitialiser les filtres',exact:true}).click();await expect(rows()).toHaveCount(4);
  await page.getByLabel('Documents par page',{exact:true}).selectOption('25');await expect(rows()).toHaveCount(4);
  const issuedRow=rows().filter({hasText:issued.data.title});
  const pdfButton=issuedRow.getByRole('button',{name:'Télécharger le PDF '+issued.issuance.number,exact:true});await pdfButton.focus();await expect(pdfButton).toBeFocused();const downloadPromise=page.waitForEvent('download');await page.keyboard.press('Enter');const download=await downloadPromise;const path=await download.path();assert.deepEqual(await readFile(path),pdf,'The PDF action downloads the archived synthetic file unchanged');
  await page.setViewportSize({width:320,height:1000});const importRow=rows().filter({hasText:'IMP-DEMONSTRATION-2021-987654'});await importRow.focus();await page.keyboard.press('Enter');const editor=page.locator('#financeEditorRoot');await expect(editor).toBeVisible();await expect(editor.getByLabel('N° de facture',{exact:true})).toHaveValue('IMP-DEMONSTRATION-2021-987654');await editor.getByRole('button',{name:'Annuler',exact:true}).click();await expect(editor).toHaveCount(0);await expect(rows()).toHaveCount(4);
  await navigate('quote');const quoteRow=rows().filter({hasText:quoteDraft.data.title});await quoteRow.getByRole('button',{name:'Ouvrir '+quoteDraft.data.title,exact:true}).focus();await page.keyboard.press('Enter');await expect(page.locator('.bill-editor')).toBeVisible();await page.locator('.bill-back').click();await expect(rows()).toHaveCount(2);
  assert.deepEqual((await ctx.db.prepare('SELECT * FROM billing_documents ORDER BY id').all()).results,documentBefore,'Layout, reading and keyboard actions never alter native drafts or issued documents');
  assert.deepEqual((await ctx.db.prepare('SELECT * FROM billing_issuances ORDER BY id').all()).results,issuancesBefore);
  assert.deepEqual((await ctx.db.prepare('SELECT * FROM portal_invoices ORDER BY record_key').all()).results,importedBefore,'Imported historical rows remain unchanged');
  assert.equal(requests.filter(request=>!['GET','HEAD'].includes(request.method)).length,0,'No document creation, save, email or conversion is performed by this layout flow');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(outbound,[]);
  await writeFile(resolve(out,'checks.json'),JSON.stringify({completed:true,compiledAssets,frontendArtifact:process.env.FRONTEND_ARTIFACT||null,workerArtifact:process.env.MARCHES_TEST_WORKER||null,syntheticOnly:true,realPortalWorkerD1R2:true,cases:results.map(({case:caseName,kind,viewport,card,container,tableDisplay})=>({case:caseName,kind,viewport,cardWidth:card.width,containerWidth:container.width,tableDisplay})),allColumnsAndControlsPreserved:true,noListCellControlOrParentOverflow:true,noOverlappingActions:true,keyboardDraftAndImportedEditors:true,searchAndStatusAndPaginationControls:true,archivedPDFDownload:true,noBusinessMutation:true,requests,errors,external,outbound},null,2));
 }catch(error){if(page){await page.screenshot({path:resolve(out,'failure.png'),fullPage:true,animations:'disabled'}).catch(()=>{});await writeFile(resolve(out,'failure.txt'),String(error.stack||error)+'\n'+JSON.stringify({errors,external,outbound,requests})+'\n'+await page.locator('body').innerText()).catch(()=>{});}throw error;}
 finally{await browser?.close();if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}await ctx.worker.dispose();}
});
