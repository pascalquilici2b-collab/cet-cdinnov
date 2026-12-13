/** Real portal, synthetic records, temporary Worker / D1. Run after platform/build.mjs. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {billingPreview} from './billing-preview.mjs';
import {invoiceFixture,paymentFixtureTools} from './billing-payments-fixture.mjs';
import {quoteFixture} from './billing-quote-fixture.mjs';
import {emptyMarket} from '../marches/domain.mjs';

const {chromium,expect}=createRequire(process.env.PLAYWRIGHT_PACKAGE||import.meta.url)('playwright/test');
const labels=['Devis','Factures','Clients','Prestations','Projets','Bons de commande','Marchés et contrats','Codes affaires','Paramètres de facturation'];
const contracts=['Gestion des contrats','Marchés globaux'];

async function seed({ctx,sessions}){
 const marketId=randomUUID(),projectId=randomUUID(),orderId=randomUUID();
 const market={...emptyMarket(),title:'Mission de démonstration',reference:'M-NAV',clientName:'Atelier Horizon',
  projects:[{id:projectId,name:'Projet navigation',code:'NAV',orders:[]}],
  orders:[{id:orderId,reference:'BC-NAV',amountMinor:1000000,date:'2026-01-01',historyPending:true}]};
 await ctx.db.prepare('INSERT INTO markets(id,payload,version,updated_at,updated_by) VALUES(?,?,1,?,?)')
  .bind(marketId,JSON.stringify(market),new Date().toISOString(),'fixture').run();
 const tools=await paymentFixtureTools(ctx,sessions[0].cookie);
 const invoice=invoiceFixture('Facture de navigation');
 Object.assign(invoice.references,{marketId,projectId,project:'Projet navigation',orderId,orderReference:'BC-NAV',businessCode:'26 10'});
 await tools.create(invoice);
 await tools.quoteCreate(quoteFixture('Devis de navigation'),false);
}

async function snapshot(db){
 const rows=async sql=>(await db.prepare(sql).all()).results;
 return {
  associations:await rows('SELECT * FROM billing_business_code_associations ORDER BY source_kind,source_id'),
  documents:await rows('SELECT * FROM billing_documents ORDER BY id'),
  contracts:await rows('SELECT * FROM markets ORDER BY id'),
  imported:await rows('SELECT * FROM portal_invoices ORDER BY record_key')
 };
}

async function exercise(page){
 const navigation=page.getByRole('navigation',{name:'Documents commerciaux',exact:true});
 const primary=navigation.locator('.bill-primary-tabs');
 const secondary=navigation.getByRole('group',{name:'Marchés et contrats',exact:true});
 const button=(name,group=primary)=>group.getByRole('button',{name,exact:true});
 const screens={
  'Devis':page.locator('.bill-list-table[data-kind="quote"]').filter({hasText:'Devis de navigation'}),
  'Factures':page.locator('.bill-list-table[data-kind="invoice"]').filter({hasText:'Facture de navigation'}),
  'Clients':page.locator('.bill-directory[data-kind="clients"]'),
  'Prestations':page.locator('.bill-directory[data-kind="services"]'),
  'Projets':page.locator('.bill-project-directory'),
  'Bons de commande':page.locator('.bill-engagement-order').filter({hasText:'BC-NAV'}),
  'Marchés et contrats':page.locator('.mk-client-row').filter({hasText:'Atelier Horizon'}),
  'Marchés globaux':page.locator('.bill-engagement-market-card').filter({hasText:'M-NAV'}),
  'Codes affaires':page.locator('[data-react-finance] table').filter({hasText:'Accompagnement fictif'}),
  'Paramètres de facturation':page.getByRole('region',{name:'Paramètres de facturation',exact:true})
 };
 const captured=new Set();
 async function check(name){
  await expect(screens[name]).toBeVisible({timeout:15000});
  await expect(navigation).toHaveCount(1);
  if(name==='Codes affaires')await expect(page.locator('.cdi-clients-toolbar')).toContainText('répertoire partagé');
  const selected=name==='Marchés globaux'?'Marchés et contrats':name;
  await expect(primary.locator('[aria-current=page]')).toHaveAccessibleName(selected);
  await expect(primary.getByRole('button')).toHaveCount(labels.length);
  for(const [index,label] of labels.entries())await expect(primary.getByRole('button').nth(index)).toHaveAccessibleName(label);
  if(selected==='Marchés et contrats'){
   await expect(secondary.getByRole('button')).toHaveCount(2);
   for(const label of contracts)await expect(button(label,secondary)).toBeVisible();
   await expect(secondary.locator('[aria-current=page]')).toHaveAccessibleName(name==='Marchés globaux'?name:contracts[0]);
  }else await expect(secondary).toHaveCount(0);
  if(process.env.PORTAL_QA&&!captured.has(name)){
   captured.add(name);
   await mkdir(process.env.PORTAL_QA,{recursive:true});
   const file=name.toLowerCase().replaceAll(' ','-')+'-'+page.viewportSize().width+'.png';
   await page.screenshot({path:join(process.env.PORTAL_QA,file)});
  }
  const clipped=await navigation.evaluate(nav=>{
   const bounds=nav.getBoundingClientRect();
   return [...nav.querySelectorAll('button')].filter(item=>{
    const rect=item.getBoundingClientRect();
    return !item.querySelector('svg[aria-hidden=true]')||!rect.height||!rect.width||
     rect.left<Math.max(0,bounds.left)-1||rect.right>Math.min(innerWidth,bounds.right)+1||
     item.scrollWidth>item.clientWidth+1||item.scrollHeight>item.clientHeight+1;
   }).map(item=>item.textContent);
  });
  assert.deepEqual(clipped,[],name+' · all controls fit and include icons');
 }
 async function go(name){
  await button(name).click();
  await check(name);
 }
 await go('Factures');
 for(const name of labels){
  if(name==='Codes affaires')continue;
  await go('Codes affaires');
  await go(name);
 }
 await go('Marchés et contrats');
 await button('Marchés globaux',secondary).click();
 await check('Marchés globaux');
 await button('Gestion des contrats',secondary).click();
 await check('Marchés et contrats');
 await go('Bons de commande');
 await page.getByRole('button',{name:'Voir les factures et pièces du bon BC-NAV'}).click();
 await page.locator('.bill-engagement-detail-invoices button').click();
 const toolbar=page.locator('.bill-editor-toolbar');
 await expect(toolbar).toContainText('TEST-FACT-');
 await toolbar.getByRole('button',{name:'Bons de commande',exact:true}).click();
 await check('Bons de commande');
 await go('Codes affaires');
 await go('Factures');
}

test('billing navigation remains complete across codes, contracts, orders and documents',{timeout:180000},async()=>{
 const outbound=[],errors=[];
 const preview=await billingPreview({outboundService:async request=>{
  outbound.push(new URL(request.url).origin);
  return new Response('External services disabled',{status:503});
 }});
 let browser;
 try{
  await seed(preview);
  const before=await snapshot(preview.ctx.db);
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true});
  for(const width of [1440,1160,390]){
   const page=await browser.newPage({viewport:{width,height:950},locale:'fr-FR'});
   page.on('pageerror',error=>errors.push(error.message));
   await page.route('**/*',route=>new URL(route.request().url()).origin===preview.base?route.continue():route.abort());
   await page.goto(preview.base);
   // billingPreview supplies an authenticated cookie. Register its public session
   // metadata too so the legacy client directory can verify the active account.
   await page.evaluate(async()=>{
    budgetsSession=await budgetsEnsureSession();
    setSession(AUTH_USER);
    window.CDISession.accept(budgetsSession);
    await budgetsSyncClients();
   });
   await exercise(page);
   assert.deepEqual(await page.evaluate(()=>window.qaNotifications),[]);
   await page.close();
  }
  assert.deepEqual(await snapshot(preview.ctx.db),before);
  assert.deepEqual(outbound,[]);
  assert.deepEqual(errors,[]);
 }finally{
  await browser?.close();
  await preview.close();
 }
});
