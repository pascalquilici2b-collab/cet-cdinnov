import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {testEnvironment,users} from '../marches/test.mjs';
import {emptyMarket} from '../marches/domain.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {invoiceFixture,paymentFixtureTools} from './billing-payments-fixture.mjs';
import {quoteFixture,quoteFixtureTools,samplePDF} from './billing-quote-fixture.mjs';
import {reserveIssuance,claimIssuanceJob,completeIssuanceJob} from './billing-issuance.ts';
import {defaultBillingEmail} from './billing-email-default.ts';

test('un avoir suit le bon et le code affaire de sa facture et libère le budget à la publication',async()=>{
 const ctx=await testEnvironment({outboundService:()=>{throw Error('External requests disabled');}});
 try{
  await migrateBilling(ctx.db);
  const codeId=randomUUID(),marketId=randomUUID(),projectId=randomUUID(),orderId=randomUUID(),orderB=randomUUID();
  await ctx.setPortal(JSON.stringify({auth:{accounts:ctx.accounts,allowed:users},factures:[],codesAffaires:[{id:codeId,code1:26,code2:600,label:'Affaire synthétique de projection',client:'Atelier Horizon'}]}));
  const f=await paymentFixtureTools(ctx,(await ctx.login(users[0])).cookie);
  const m={...emptyMarket(),title:'Marché test',clientName:'Atelier Horizon',projects:[{id:projectId,name:'Projet',orders:[]}],orders:[{id:orderId,reference:'BC-A',amountMinor:100000},{id:orderB,reference:'BC-B',amountMinor:100000}]};
  await ctx.db.prepare('INSERT INTO markets VALUES(?,?,1,?,?)').bind(marketId,JSON.stringify(m),new Date().toISOString(),users[0]).run();
  const data=invoiceFixture();
  data.references={...data.references,marketId,projectId,orderId,orderReference:'BC-A'};
  data.lines[0].quantity='1';data.lines[0].unitPrice='400';
  const doc=await f.create(data),source='/documents/'+doc.id;
  const read=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json();};
  const get=async path=>read(await f.call(path));
  const orders=async()=>new Map((await get('/engagements')).orders.map(o=>[o.id,o]));
  const budget=async()=>read(await f.call('/order-budget','POST',{id:randomUUID(),data}));
  // Reproduce a ceiling reduced after the original issue. This must not
  // block the corrective credit or grant the new capacity prematurely.
  await ctx.db.prepare("UPDATE markets SET version=version+1,payload=json_set(payload,'$.orders[0].amountMinor',30000) WHERE id=?").bind(marketId).run();
  const credit=await read(await f.call(source+'/credits','POST',{id:randomUUID(),reason:'Réduction',issueDate:'2020-01-02',lines:[{id:data.lines[0].id,netMinor:'10000'}]},{'If-Match':String(doc.version)}),201);
  const path='/documents/'+credit.id;
  assert.equal((await budget()).availableMinor,-10000);
  assert.equal((await orders()).get(orderId).invoicedMinor,40000);
  assert.equal((await f.call(path+'/followup','PATCH',{marketId,orderId:orderB},{'If-Match':'0'})).status,409);
  const series=await ctx.db.prepare("SELECT id FROM billing_number_series WHERE kind='invoice' AND prefix='TEST-FACT-'").first();
  const issue=await reserveIssuance(ctx.db,{id:randomUUID(),documentId:credit.id,documentVersion:credit.version,seriesId:series.id},users[0]),lease=randomUUID();
  assert.ok(await claimIssuanceJob(ctx.db,issue.id,lease,users[0]));
  assert.equal((await budget()).availableMinor,-10000);
  const bytes=samplePDF(),sha256=createHash('sha256').update(bytes).digest('hex'),artifact={kind:'pdf',key:'billing/'+issue.id+'/pdf/'+sha256,sha256,size:bytes.length,contentType:'application/pdf'};
  await(await ctx.worker.getR2Bucket('CET_FILES')).put(artifact.key,bytes);
  assert.ok(await completeIssuanceJob(ctx.db,issue.id,lease,{schemaVersion:1,envelopeSha256:issue.envelopeSha256,generatorVersion:'synthetic-credit-tracking',profile:'invoice-pdf',artifacts:[artifact]},users[0]));
  assert.equal((await budget()).availableMinor,0);
  await ctx.db.prepare("UPDATE markets SET version=version+1,payload=? WHERE id=?").bind(JSON.stringify(m),marketId).run();
  assert.equal((await budget()).availableMinor,70000);
  const first=(await orders()).get(orderId);
  assert.equal(first.invoicedMinor,30000);assert.equal(first.reservedMinor,0);
  assert.equal(first.invoices.find(i=>i.isCredit).amountMinor,-10000);
  const email=defaultBillingEmail(await get(path));
  assert.ok(email.includes('avoir '+issue.number));assert.ok(email.includes('facture '+doc.issuance.number));assert.ok(!email.includes('['));
  const ca='/business-codes/'+codeId+'/invoices',candidates=await get('/business-codes/invoice-candidates?limit=100');
  assert.deepEqual(candidates.items.map(row=>row.key),['native:'+doc.id]);
  const {key,revision}=candidates.items[0];
  await read(await f.call(ca,'POST',{id:randomUUID(),codeRevision:(await get(ca)).code.revision,invoices:[{key,revision}]}),201);
  const linked=await get(path);
  assert.equal(linked.businessCodeAssociation.codeId,codeId);
  assert.deepEqual(linked.data,credit.data);
  assert.equal((await get('/documents?kind=invoice&q=26600')).total,2);
  assert.deepEqual((await get(ca)).items.map(item=>item.amountMinor).sort(),['-10000','40000']);
  await read(await f.call(source+'/followup','PATCH',{marketId,orderId:orderB},{'If-Match':'0'}));
  await migrateBilling(ctx.db);
  const after=await get(path),moved=await orders();
  assert.deepEqual(after.data,credit.data);
  assert.equal(after.followup.link.orderId,orderB);
  assert.equal((await budget()).availableMinor,100000);
  assert.equal(moved.get(orderId).invoicedMinor,0);assert.equal(moved.get(orderB).invoicedMinor,30000);
  assert.equal(moved.get(orderB).reservedMinor,0);
 }finally{await ctx.worker.dispose();}
});

test('un avoir total libère le bon hérité sans modifier le devis accepté ni créer de nouvelle facture',async()=>{
 const ctx=await testEnvironment({outboundService:()=>{throw Error('External requests disabled');}});
 try{
  await migrateBilling(ctx.db);
  const cookie=(await ctx.login(users[0])).cookie,q=await quoteFixtureTools(ctx,cookie);
  const invoiceTools=await quoteFixtureTools(ctx,cookie,{kind:'invoice',prefix:'INV-'});
  const marketId=randomUUID(),market={...emptyMarket(),reference:'M-TEST',clientName:'Atelier Horizon'};
  await ctx.db.prepare('INSERT INTO markets VALUES(?,?,1,?,?)').bind(marketId,JSON.stringify(market),new Date().toISOString(),users[0]).run();
  const data=quoteFixture();data.references={...data.references,marketId,marketReference:'M-TEST'};
  const quote=await(await q.send(await q.create(data))).json(),path='/documents/'+quote.id;
  const headers={'If-Match':String(quote.version)},args=new URLSearchParams({kind:'order',reference:'BC-TEST',marketId,amountMinor:'225000',engagement:'BC-TEST',serviceCode:'TEST'});
  const upload=await ctx.worker.dispatchFetch('https://local/api/v1/billing'+path+'/engagement?'+args,{method:'PUT',headers:{...headers,'X-CDInnov-Request':'1',Origin:'https://app.cdinnov.eu',Cookie:cookie,'X-Filename':'Bon.pdf','Content-Type':'application/pdf'},body:samplePDF()});
  assert.equal(upload.status,201,await upload.clone().text());
  const convert=()=>q.call(path+'/convert','POST',{id:randomUUID()},headers);
  const response=await convert();assert.equal(response.status,201,await response.clone().text());
  const invoice=await invoiceTools.finalize(await response.json()),before=await(await q.call(path)).json();
  const creditResponse=await q.call('/documents/'+invoice.id+'/credits','POST',{id:randomUUID(),reason:'Annulation totale',issueDate:invoice.data.issueDate,lines:[{id:invoice.data.lines[0].id,netMinor:'225000'}]},{'If-Match':String(invoice.version)});
  assert.equal(creditResponse.status,201,await creditResponse.clone().text());
  const credit=await invoiceTools.finalize(await creditResponse.json());
  assert.equal(credit.followup.link.orderId,'engagement:'+quote.id);
  const tracking=await(await q.call('/engagements')).json(),order=tracking.orders.find(o=>o.id===credit.followup.link.orderId);
  assert.deepEqual(order.quoteIds,[quote.id]);assert.equal(order.invoicedMinor,0);assert.equal(order.reservedMinor,0);
  assert.deepEqual(order.invoices.map(i=>i.amountMinor).sort((a,b)=>a-b),[-225000,225000]);
  const after=await(await q.call(path)).json();
  assert.equal(after.quote.invoice.id,invoice.id);
  assert.deepEqual(after.quote,before.quote);
  assert.equal(after.quote.invoices.length,1);
  assert.equal((await(await q.call('/documents?kind=invoice')).json()).total,2);
  // Le bon est maintenant disponible pour une nouvelle demande explicite, une seule fois.
  assert.equal((await convert()).status,201);assert.equal((await convert()).status,422);
 }finally{await ctx.worker.dispose();}
});
