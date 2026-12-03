import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {testEnvironment,users} from '../marches/test.mjs';
import {invoiceFixture} from './billing-payments-fixture.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {billingMonthlyNumberSchema,billingNumberSQL} from './billing-monthly-number-schema.mjs';
import {createNumberSeries,reserveIssuance} from './billing-issuance.ts';
import {automaticNumberSeries} from './billing-numbering.ts';

// Supersedes the former quote-suffix policy: references remain opaque business
// identifiers while every new invoice takes the next chronological FAC rank.
test('provided references preserve exact consent and audit, independently of invoice numbering',async()=>{
 const ctx=await testEnvironment(),user=users[0],date='2026-11-19',clientId=randomUUID();
 try{
  await migrateBilling(ctx.db);const admin=await ctx.login(user);
  const call=(path,method='GET',body,version)=>ctx.worker.dispatchFetch('https://local/api/v1/billing'+path,{method,headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1','Content-Type':'application/json',Cookie:admin.cookie,...(version===undefined?{}:{'If-Match':String(version)})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const ok=async response=>{assert.ok(response.ok,await response.clone().text());return response.json();},read=doc=>call('/documents/'+doc.id).then(ok);
  const series={};for(const kind of ['quote','invoice']){
   series[kind]=await createNumberSeries(ctx.db,{id:randomUUID(),issuerSiren:'732829320',kind,prefix:kind==='quote'?'DEV-AAAAMM':'FAC-AAAAMM',width:3,firstValue:kind==='quote'?78:88,startDate:'1970-01-01',endDate:'9999-12-31'},user);
   await ctx.db.prepare('INSERT INTO billing_monthly_series VALUES(?)').bind(series[kind].id).run();await ctx.db.prepare('INSERT INTO billing_default_series VALUES(?,?,?)').bind('732829320',kind,series[kind].id).run();
  }
  const create=async(reference='',kind='invoice')=>{const data={...invoiceFixture(),kind,clientId,issueDate:date,dueDate:'2026-12-19',validUntil:kind==='quote'?'2026-12-31':''};data.references={...data.references,quoteNumber:reference};return ok(await call('/documents','POST',{id:randomUUID(),data}));};
  const historical=async doc=>{await ctx.db.batch(billingMonthlyNumberSchema.filter(sql=>/billing_draft_number_guard/.test(sql)).map(sql=>ctx.db.prepare(sql)));await ctx.db.prepare(`INSERT INTO billing_draft_numbers SELECT d.id,s.id,s.issuer_siren,s.next_value,${billingNumberSQL('?')},?,?,? FROM billing_documents d JOIN billing_number_series s ON s.id=? WHERE d.id=?`).bind(date,date,date,new Date().toISOString(),user,series.invoice.id,doc.id).run();await migrateBilling(ctx.db);return read(doc);};
  const next=async()=>Number((await ctx.db.prepare('SELECT next_value FROM billing_number_series WHERE id=?').bind(series.invoice.id).first()).next_value);
  const get=doc=>call('/documents/'+doc.id+'/regularization-reference','GET',undefined,doc.version).then(ok),post=(doc,extra={})=>call('/documents/'+doc.id+'/regularize-invoice-reference','POST',{quoteNumber:doc.data.references.quoteNumber,referenceConfirmed:true,...extra},doc.version);
  const legacy=await historical(await create('260318004')),counter=await next(),before=await read(legacy),preview=await get(legacy);assert.equal(preview.invoiceNumber,'FAC-202611089');assert.equal(preview.blockedReason,undefined);assert.equal(preview.reservationAction,'release');assert.deepEqual(await read(legacy),before);
  assert.equal((await post(legacy,{referenceConfirmed:false})).status,400);assert.equal((await post(legacy,{quoteNumber:'260318005'})).status,409);assert.equal((await call('/documents/'+legacy.id+'/regularization-reference','GET',undefined,legacy.version+1)).status,409);
  const responses=await Promise.all([post(legacy),post(legacy)]),linked=await ok(responses[0]);assert.deepEqual(await ok(responses[1]),linked);
  assert.equal(linked.version,legacy.version+1);assert.equal(linked.regularization.source,'provided');assert.equal(linked.regularization.quoteId,null);assert.equal(linked.sourceDocumentId,null);assert.equal(linked.regularization.invoiceNumber,'FAC-202611089');assert.deepEqual(linked.data,before.data);assert.deepEqual(linked.totals,before.totals);assert.equal(linked.retiredNumber.number,'FAC-202611088');assert.equal(linked.numberingReview,undefined);assert.equal(await next(),counter);
  assert.equal(await automaticNumberSeries(ctx.db,linked.data,user),series.invoice.id);
  assert.equal((await call('/documents/'+linked.id,'PUT',{data:{...linked.data,references:{...linked.data.references,quoteNumber:'260318006'}}},linked.version)).status,409);assert.equal((await call('/documents/'+linked.id,'PUT',{data:{...linked.data,clientId:randomUUID()}},linked.version)).status,409);
  await assert.rejects(()=>ctx.db.prepare('DELETE FROM billing_invoice_reference_regularizations WHERE document_id=?').bind(linked.id).run(),/IMMUTABLE/);
  const attempt={id:randomUUID(),documentId:linked.id,documentVersion:linked.version,seriesId:series.invoice.id},issued=await reserveIssuance(ctx.db,attempt,user);assert.equal(issued.number,'FAC-202611089');assert.equal(issued.snapshot.references.quoteNumber,'260318004');assert.equal((await reserveIssuance(ctx.db,attempt,user)).number,issued.number);assert.equal(await next(),counter+1);
  // Historical formats, duplicates, zero-like suffixes and widths never control FAC.
  for(const reference of ['26031603','26031603','DEV-202611003','2603173','260319000000003','26031500','REF-EXTERNE-ABC']){
   const doc=await historical(await create(reference)),n=await next(),plan=await get(doc);assert.equal(plan.invoiceNumber,'FAC-202611'+String(n).padStart(3,'0'));assert.equal(plan.blockedReason,undefined);
   const confirmed=await ok(await post(doc));assert.equal(confirmed.data.references.quoteNumber,reference);assert.equal(confirmed.regularization.reservationAction,'release');assert.equal(await next(),n);
   const output=await reserveIssuance(ctx.db,{id:randomUUID(),documentId:doc.id,documentVersion:confirmed.version,seriesId:series.invoice.id},user);assert.equal(output.number,plan.invoiceNumber);assert.equal(output.snapshot.references.quoteNumber,reference);assert.equal(await next(),n+1);
  }
  const empty=await historical(await create());assert.match((await get(empty)).blockedReason,/Renseignez/);assert.equal((await post(empty)).status,409);
  let quote=await create('','quote');quote=await ok(await call('/documents/'+quote.id+'/number','POST',{},quote.version));const known=await historical(await create(quote.reservedNumber.number.slice(4)));assert.match((await get(known)).blockedReason,/existe déjà/);assert.equal((await post(known)).status,409);
  const ordinary=await create('999999999');assert.equal((await post(ordinary)).status,409);const n=await next();assert.equal((await reserveIssuance(ctx.db,{id:randomUUID(),documentId:ordinary.id,documentVersion:ordinary.version,seriesId:series.invoice.id},user)).number,'FAC-202611'+String(n).padStart(3,'0'));
  assert.equal((await ctx.db.prepare('SELECT count(*) n FROM billing_external_number_series').first()).n,0);assert.equal((await ctx.db.prepare('SELECT count(*) n FROM billing_invoice_number_retirements').first()).n,0);assert.equal((await ctx.db.prepare("SELECT count(*) n FROM billing_documents WHERE kind='quote'").first()).n,1);
 }finally{await ctx.worker.dispose();}
});
