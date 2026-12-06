/** Source-only React/CSS browser fixture; no shared build, service or real data. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';

const root=resolve(import.meta.dirname,'..');
const {chromium,expect}=createRequire(process.env.PLAYWRIGHT_PACKAGE||resolve(root,'package.json'))('playwright/test');

test('compact CA precedes invoice numbers for native, historical and mixed lists, never quotes',{timeout:120000},async()=>{
 const source=`import {mountBilling} from './platform/client/billing';import {blankDraft,blankSettings} from './platform/billing-domain';import {mountFinanceEditor} from './platform/client/finance-editor';
 function record(id,kind,code,number){const data=blankDraft(kind);data.buyer.name='Client entièrement fictif';data.title='Prestation de démonstration';data.issueDate='2026-12-01';data.references.businessCode=code;return{id,version:1,data,status:kind==='invoice'?'issued':'draft',issuance:kind==='invoice'?{state:'ready',number}:null,reservedNumber:kind==='quote'?{number}:null,sourceDocumentId:null,createdAt:'2026-12-01',updatedAt:'2026-12-02T00:00:00Z',createdBy:'',updatedBy:'',totals:null,issues:[],quote:null,settlement:null};}
 const native=[record('native-code','invoice','','2026-FICTIF-010'),record('native-empty','invoice','','2026-FICTIF-011')];native[0].businessCodeAssociation={codeId:'code-native',code:'26 100',assignedAt:'2026-12-06T12:00:00Z'};native[1].issuance=null;native[1].status='draft';
 const quote=record('quote-code','quote','26-QUOTE','DEV-FICTIF-001');
 const legacy=[{id:'legacy-code',number:'2026-FICTIF-020',client:'Autre client fictif',code:'25-007',dateFacture:'2026-11-30',ttc:1200},{id:'legacy-long',number:'2026-FICTIF-021',client:'Client fictif',code:'CODE-FICTIF-TRES-LONG-123456789',dateFacture:'2026-11-29',ttc:800},{id:'legacy-empty',number:'2026-FICTIF-022',client:'Client fictif',dateFacture:'2026-11-28',ttc:500}];
 let app,editor;const importedAssociation={codeId:'code-import',code:'26 200',assignedAt:'2026-12-06T12:00:00Z'};window.qa={calls:[],native,legacy};window.qa.openImported=(action,id,association)=>{window.qa.calls.push([action,id,association]);if(action!=='edit')return;editor?.();const target=legacy.find(row=>row.id===id);editor=mountFinanceEditor(document.getElementById('legacyEditor'),{kind:'invoice',record:{...target,businessCodeAssociation:association},existing:true,today:'2026-12-06',codes:[],employees:[],mapsDrafts:[],categories:[],statuses:[],vehicles:{},lockedMat:null,paymentLocked:false,formula:()=>'',loadProjects:async()=>({projects:[]}),init:()=>{},act:()=>{},save:async value=>{window.qa.calls.push(['saveImport',value]);}});document.getElementById('legacyDialog').showModal();};window.qa.render=(mode='mixed',kind='invoice')=>{app?.dispose();const transport={attention:async()=>({overdue:0,finalized:0,prepared:0}),context:async()=>({settings:{version:0,data:blankSettings(),updatedAt:''},clients:[],markets:[],businessCodes:[],clientLogos:[],documentService:{configured:false}}),list:async q=>{const rows=q.kind==='quote'?[quote]:mode==='imported'?[]:native;return{documents:structuredClone(rows.slice(q.offset,q.offset+q.limit)),total:rows.length,limit:q.limit,offset:q.offset,filters:{clients:[],projects:[],importedBusinessCodes:{'legacy-code':importedAssociation}}};},get:async id=>{window.qa.calls.push(['get',id]);return structuredClone(native.find(row=>row.id===id));}};app=mountBilling(document.getElementById('app'),{initialKind:kind,transport,onLegacy:()=>{},...(mode!=='native'?{imported:{invoices:structuredClone(legacy),act:window.qa.openImported}}:{})});};window.qa.render();`;
 const bundle=await build({stdin:{contents:source,resolveDir:root,loader:'tsx'},bundle:true,format:'esm',platform:'browser',jsx:'automatic',outfile:'billing-ca-fixture.js',write:false,external:['/platform/*'],loader:{'.woff2':'dataurl','.png':'dataurl','.svg':'dataurl'}});
 const assets=new Map(bundle.outputFiles.map(file=>['/'+file.path.split('/').at(-1),file.contents]));
 const out=resolve(root,'.private/billing-list-business-code-ui');await mkdir(out,{recursive:true});
 const server=createServer((req,res)=>{
  if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/billing-ca-fixture.css"><style>body{margin:0;padding:16px;background:#fff}#app{min-width:0}</style><div id="app"></div><dialog id="legacyDialog"><div id="legacyEditor"></div></dialog><script type="module" src="/billing-ca-fixture.js"></script></html>');return;}
  const asset=assets.get(req.url);res.writeHead(asset?200:404,{'Content-Type':req.url.endsWith('.css')?'text/css':'application/javascript'});res.end(asset);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 let browser;const errors=[],external=[];
 try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true});const page=await browser.newPage({viewport:{width:1440,height:1100},locale:'fr-FR'});page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():(external.push(route.request().url()),route.abort()));
  await page.goto(base);
  const table=()=>page.locator('.bill-list-table'),rows=()=>table().locator('tbody>tr');
  const render=async(mode,kind='invoice')=>{await page.evaluate(({mode,kind})=>window.qa.render(mode,kind),{mode,kind});await expect(table()).toHaveAttribute('data-kind',kind);await expect(rows()).toHaveCount(kind==='quote'?1:mode==='native'?2:mode==='imported'?3:5);};
  const check=async(mode)=>{
   await render(mode);await expect(table().getByRole('columnheader',{name:'Code affaire (CA)',exact:true})).toHaveCount(1);
   assert.deepEqual(await table().locator('thead th').allTextContents(),['CA','Document','Libellé','Client','Date','Statut','Montant TTC','Action']);
   const cells=await rows().evaluateAll(rows=>rows.map(row=>({columns:[...row.cells].map(cell=>cell.dataset.column),code:row.cells[0].textContent,label:row.cells[0].getAttribute('aria-label')})));
   for(const row of cells){assert.deepEqual(row.columns,['business-code','document','label','client','date','status','amount','action']);assert.match(row.label,/^Code affaire : /);}
   const expected=mode==='native'?['26 100','—']:mode==='imported'?['26 200','CODE-FICTIF-TRES-LONG-123456789','—']:['26 100','—','26 200','CODE-FICTIF-TRES-LONG-123456789','—'];assert.deepEqual(cells.map(row=>row.code),expected);
   assert.equal(await table().locator('td[data-column=reference]').count(),0,'The old invoice reference column is moved rather than duplicated');
   for(const row of await rows().all()){
    const code=await row.locator('[data-column=business-code]').boundingBox(),number=await row.locator('[data-column=document]').boundingBox();assert.ok(code&&number&&code.width<=100,'CA remains narrow');assert.ok(number.x>=code.x+code.width-1&&number.x-code.x-code.width<=30,'The number immediately follows CA '+JSON.stringify({mode,viewport:page.viewportSize(),code,number}));assert.ok(Math.abs(number.y-code.y)<2,'CA and number share the same row');
   }
  };
  for(const mode of ['native','imported','mixed'])await check(mode);
  await expect(table().locator('[title="CODE-FICTIF-TRES-LONG-123456789"]')).toHaveCount(1);
  await page.screenshot({path:out+'/desktop.png',fullPage:true});
  for(const width of [390,320]){
   await page.setViewportSize({width,height:1000});
   for(const theme of ['light','dark']){
    await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
    for(const mode of ['native','imported','mixed'])await check(mode);
    const long=table().locator('[title="CODE-FICTIF-TRES-LONG-123456789"]');await expect(long).toHaveCSS('overflow','visible');assert.ok(await long.evaluate(element=>element.scrollWidth<=element.clientWidth+1&&element.getBoundingClientRect().height>30),'Long codes wrap completely on touch screens');
    assert.ok(await table().evaluate(element=>element.scrollWidth<=element.clientWidth+1),'Invoice cards do not overflow horizontally');
    await page.screenshot({path:out+'/mobile-'+width+'-'+theme+'.png',fullPage:true});
   }
  }
  await render('mixed','quote');assert.equal(await table().locator('[data-column=business-code]').count(),0);assert.deepEqual(await table().locator('thead th').allTextContents(),['Document','Libellé','Client','Date','Référence affaire','Statut','Montant TTC','Action']);await expect(table().locator('td[data-column=reference]')).toHaveText('26-QUOTE');
  await render('mixed');await table().locator('tbody>tr').filter({hasText:'Brouillon'}).getByRole('button',{name:/Brouillon/}).click();await expect(page.locator('.bill-editor')).toBeVisible();await expect(page.locator('input[list="bill-business-codes"]')).toHaveValue('');await page.locator('.bill-back').click();await expect(rows()).toHaveCount(5);
  const legacy=table().locator('tr[data-imported-invoice="legacy-code"]');await legacy.focus();await page.keyboard.press('Enter');const editor=page.locator('#legacyDialog');await expect(editor).toBeVisible();await expect(editor).toContainText('Code affaire de rattachement');await expect(editor).toContainText('26 200');await expect(editor.getByLabel("Code affaire d’origine",{exact:true})).toHaveValue('25-007');await expect(editor.getByLabel("Code affaire d’origine",{exact:true})).toHaveAttribute('readonly','');await editor.getByRole('button',{name:'Enregistrer',exact:true}).click();
  const calls=await page.evaluate(()=>window.qa.calls);assert.deepEqual(calls[0],['get','native-empty']);assert.deepEqual(calls[1],['edit','legacy-code',{codeId:'code-import',code:'26 200',assignedAt:'2026-12-06T12:00:00Z'}]);assert.equal(calls[2][0],'saveImport');assert.equal(calls[2][1].code,'25-007','Saving another field never copies the administrative attachment into history');assert.equal(await page.evaluate(()=>window.qa.native[0].data.references.businessCode),'');assert.equal(await page.evaluate(()=>window.qa.legacy[0].code),'25-007');
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
