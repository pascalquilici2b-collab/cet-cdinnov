import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {test} from 'node:test';
import {testEnvironment,users} from '../marches/test.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {paymentFixtureTools} from './billing-payments-fixture.mjs';
import {samplePDF} from './billing-quote-fixture.mjs';
import {billingDisplayState,billingStateLabel} from './billing-display-state.ts';
import {billingToday} from './billing-quote-domain.ts';
import {reserveIssuance,claimIssuanceJob,failIssuanceJob,completeIssuanceJob} from './billing-issuance.ts';

await test('avoirs et règlements : émission, échéances, trop-perçu et remboursement',async()=>{
 const ctx=await testEnvironment();
 try{
  await migrateBilling(ctx.db);
  const token=(await ctx.login(users[0])).cookie,{call,create,input,send}=await paymentFixtureTools(ctx,token);
  const ok=async(res,status=200)=>{assert.equal(res.status,status,await res.clone().text());return res.json();};
  const read=async doc=>ok(await call('/documents/'+doc.id));
  const attention=async()=>ok(await call('/attention'));
  const ids=async state=>(await ok(await call('/documents?kind=invoice&state='+state))).documents.map(d=>d.id);
  const doc=await create(),source=await ok(await call('/documents/'+doc.id+'/sent','POST',{sentOn:'2020-01-02',confirmed:true},{'If-Match':String(doc.version)}));
  const {seriesId}=await ctx.db.prepare('SELECT series_id AS seriesId FROM billing_issuances WHERE document_id=?').bind(doc.id).first();
  const draft=async netMinor=>ok(await call('/documents/'+doc.id+'/credits','POST',{
   id:randomUUID(),reason:'Correction de test',issueDate:billingToday(),lines:[{id:source.data.lines[0].id,netMinor}]
  },{'If-Match':String(source.version)}),201);
  const reserve=credit=>reserveIssuance(ctx.db,{id:randomUUID(),documentId:credit.id,documentVersion:credit.version,seriesId},users[0]);
  const complete=async issue=>{
   const lease=randomUUID();assert.ok(await claimIssuanceJob(ctx.db,issue.id,lease,users[0]));
   const bytes=samplePDF(),sha256=createHash('sha256').update(bytes).digest('hex');
   const pdf={kind:'pdf',key:`billing/${issue.id}/pdf/${sha256}`,sha256,size:bytes.length,contentType:'application/pdf'};
   await (await ctx.worker.getR2Bucket('CET_FILES')).put(pdf.key,bytes,{httpMetadata:{contentType:pdf.contentType}});
   assert.ok(await completeIssuanceJob(ctx.db,issue.id,lease,{schemaVersion:1,envelopeSha256:issue.envelopeSha256,generatorVersion:'synthetic-credit-test',profile:'invoice-pdf',artifacts:[pdf]},users[0]));
  };
  assert.equal(source.settlement.dueMinor,'270000');
  assert.equal((await attention()).overdue,1);
  const first=await draft('75000');
  assert.deepEqual((await read(source)).settlement,source.settlement);
  const issue=await reserve(first),lease=randomUUID();
  assert.ok(await claimIssuanceJob(ctx.db,issue.id,lease,users[0]));
  assert.deepEqual((await read(source)).settlement,source.settlement);
  assert.ok(await failIssuanceJob(ctx.db,issue.id,lease,'unavailable',users[0]));
  assert.deepEqual((await read(source)).settlement,source.settlement);
  await complete(issue);
  const issued=await read(first),reduced=await read(source);
  assert.equal(issued.settlement,null);
  assert.equal(billingDisplayState(issued),'finalized');
  assert.equal(billingStateLabel({...issued,sentAt:'2020-01-02T00:00:00Z'}),'Envoyé');
  assert.equal((await send(issued)).status,409);
  assert.equal((await call('/documents/'+issued.id+'/payments')).status,409);
  assert.deepEqual(reduced.settlement,{...source.settlement,creditedMinor:'90000',dueMinor:'180000'});
  assert.deepEqual(await ids('overdue'),[source.id]);
  assert.deepEqual(await ids('credits'),[first.id]);
  assert.equal((await attention()).finalized,0);
  // A stale quick-payment dialog must not pay the old total, even if the payment version is unchanged.
  assert.equal((await send(source,{...input(source,'receipt','2700'),expectedDueMinor:'270000'})).status,409);
  assert.deepEqual((await read(source)).settlement,reduced.settlement);
  const receipt={...input(reduced,'receipt','1800'),expectedDueMinor:'180000'};
  const paid=await ok(await send(reduced,receipt),201);
  assert.equal(paid.settlement.state,'paid');
  assert.equal((await attention()).overdue,0);
  await complete(await reserve(await draft('150000')));
  const excess=await ok(await send(reduced,receipt));
  assert.deepEqual(excess.settlement,{version:1,state:'overpaid',receivedMinor:'180000',refundedMinor:'0',netPaidMinor:'180000',creditedMinor:'270000',dueMinor:'0',overpaidMinor:'180000',overdue:false});
  assert.deepEqual(await ids('overpaid'),[source.id]);
  const refunded=await ok(await send(excess,input(excess,'refund','1800')),201);
  assert.deepEqual(refunded.settlement,{...excess.settlement,version:2,state:'paid',refundedMinor:'180000',netPaidMinor:'0',overpaidMinor:'0'});
  assert.equal(billingStateLabel(refunded),'Soldée par avoir');
  assert.deepEqual(await ids('paid'),[source.id]);
  assert.deepEqual(await ids('overdue'),[]);
  assert.deepEqual(refunded.data,source.data);
  assert.deepEqual(refunded.totals,source.totals);
  assert.deepEqual(refunded.issuance,source.issuance);
 }finally{await ctx.worker.dispose();}
});
