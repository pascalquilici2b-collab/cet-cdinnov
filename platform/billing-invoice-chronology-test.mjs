import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID,createHash} from 'node:crypto';
import {testEnvironment,users} from '../marches/test.mjs';
import {invoiceFixture} from './billing-payments-fixture.mjs';
import {samplePDF} from './billing-quote-fixture.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {billingMonthlyNumberSchema,billingNumberSQL} from './billing-monthly-number-schema.mjs';
import {billingInvoiceChronologySchema} from './billing-invoice-chronology-schema.mjs';
import {billingInvoiceRegularizationSchema} from './billing-invoice-regularization-schema.mjs';
import {billingInvoiceReferenceSchema,billingInvoiceReferenceWidthSchema} from './billing-invoice-reference-schema.mjs';
import {invoiceReservationJSON} from './billing-invoice-finalization-number-schema.mjs';
import {createNumberSeries,reserveIssuance,claimIssuanceJob,completeIssuanceJob,failIssuanceJob,readIssuance} from './billing-issuance.ts';

const date='2026-12-03',user=users[0];
async function setup(){
 const ctx=await testEnvironment();await migrateBilling(ctx.db);const admin=await ctx.login(user);
 const call=(path,method='GET',body,version)=>ctx.worker.dispatchFetch('https://local/api/v1/billing'+path,{method,headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1','Content-Type':'application/json',Cookie:admin.cookie,...(version===undefined?{}:{'If-Match':String(version)})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const ok=async r=>{assert.ok(r.ok,await r.clone().text());return r.json();},read=doc=>call('/documents/'+doc.id).then(ok);
 const s=await createNumberSeries(ctx.db,{id:randomUUID(),issuerSiren:'732829320',kind:'invoice',prefix:'FAC-AAAAMM',width:3,firstValue:90,startDate:'1970-01-01',endDate:'9999-12-31'},user);
 await ctx.db.prepare('INSERT INTO billing_monthly_series VALUES(?)').bind(s.id).run();await ctx.db.prepare('INSERT INTO billing_default_series VALUES(?,?,?)').bind('732829320','invoice',s.id).run();
 const clientId=randomUUID();
 const create=async(reference='',kind='invoice',issueDate=date)=>{const data={...invoiceFixture(),kind,clientId,issueDate,dueDate:issueDate,validUntil:kind==='quote'?'2027-03-03':''};data.references={...data.references,quoteNumber:reference};return ok(await call('/documents','POST',{id:randomUUID(),data}));};
 const legacy=async doc=>{await ctx.db.batch(billingMonthlyNumberSchema.filter(sql=>/billing_draft_number_guard/.test(sql)).map(sql=>ctx.db.prepare(sql)));await ctx.db.prepare(`INSERT INTO billing_draft_numbers SELECT d.id,s.id,s.issuer_siren,s.next_value,${billingNumberSQL('?')},?,?,? FROM billing_documents d JOIN billing_number_series s ON s.id=? WHERE d.id=?`).bind(doc.data.issueDate,doc.data.issueDate,doc.data.issueDate,new Date().toISOString(),user,s.id,doc.id).run();await migrateBilling(ctx.db);return read(doc);};
 const next=async()=>Number((await ctx.db.prepare('SELECT next_value FROM billing_number_series WHERE id=?').bind(s.id).first()).next_value);
 const request=doc=>({id:randomUUID(),documentId:doc.id,documentVersion:doc.version,seriesId:s.id});
 const ready=async issued=>{const token=randomUUID();assert.ok(await claimIssuanceJob(ctx.db,issued.id,token,user));const bytes=samplePDF(),sha256=createHash('sha256').update(bytes).digest('hex'),key=`billing/${issued.id}/pdf/${sha256}`;await(await ctx.worker.getR2Bucket('CET_FILES')).put(key,bytes,{httpMetadata:{contentType:'application/pdf'}});assert.ok(await completeIssuanceJob(ctx.db,issued.id,token,{schemaVersion:1,envelopeSha256:issued.envelopeSha256,generatorVersion:'chronology-fixture',profile:'invoice-pdf',artifacts:[{kind:'pdf',key,sha256,size:bytes.length,contentType:'application/pdf'}]},user));};
 return {...ctx,call,ok,read,s,create,legacy,next,request,ready};
}

test('current invoice rank is independent from a registered or external quote and concurrency is atomic',async()=>{
 const c=await setup();try{
  const qSeries=await createNumberSeries(c.db,{id:randomUUID(),issuerSiren:'732829320',kind:'quote',prefix:'DEV-2610',width:3,firstValue:52,startDate:'1970-01-01',endDate:'9999-12-31'},user);
  await c.db.prepare('INSERT INTO billing_default_series VALUES(?,?,?)').bind('732829320','quote',qSeries.id).run();
  let quote=await c.create('','quote');quote=await c.ok(await c.call('/documents/'+quote.id+'/number','POST',{},quote.version));assert.equal(quote.reservedNumber.number,'DEV-2610052');
  let draft=await c.legacy(await c.create());assert.equal(await c.next(),91);
  const list=await c.ok(await c.call('/documents/'+draft.id+'/regularization-quotes'));const selected=list.items.find(q=>q.id===quote.id);assert.equal(selected.invoiceNumber,'FAC-202612091');assert.equal(selected.reservationAction,'release');assert.equal(selected.blockedReason,undefined);
  draft=await c.ok(await c.call('/documents/'+draft.id+'/regularize-invoice','POST',{quoteId:quote.id,quoteVersion:quote.version},draft.version));assert.equal(draft.sourceDocumentId,quote.id);assert.equal(draft.data.references.quoteNumber,'DEV-2610052');assert.equal(draft.retiredNumber.number,'FAC-202612090');
  // Another invoice can consume the displayed next rank; finalization must use the current one.
  const other=await c.create(),issuedOther=await reserveIssuance(c.db,c.request(other),user);assert.equal(issuedOther.number,'FAC-202612091');
  const attempt=c.request(draft),[issued,retry]=await Promise.all([reserveIssuance(c.db,attempt,user),reserveIssuance(c.db,attempt,user)]);assert.deepEqual(issued,retry);assert.equal(issued.number,'FAC-202612092');assert.equal(issued.snapshot.references.quoteNumber,'DEV-2610052');assert.equal(await c.next(),93);
  // A rendering retry must not consume any further number.
  const lease=randomUUID();await claimIssuanceJob(c.db,issued.id,lease,user);await failIssuanceJob(c.db,issued.id,lease,'unavailable',user);assert.equal((await reserveIssuance(c.db,attempt,user)).number,issued.number);await c.ready(issued);assert.equal(await c.next(),93);
  const refs=[];for(const ref of ['26031603','201901999','DEV-202001001']){let doc=await c.legacy(await c.create(ref));const preview=await c.ok(await c.call('/documents/'+doc.id+'/regularization-reference','GET',undefined,doc.version));assert.equal(preview.invoiceNumber,'FAC-202612'+String(await c.next()).padStart(3,'0'));assert.equal(preview.reservationAction,'release');doc=await c.ok(await c.call('/documents/'+doc.id+'/regularize-invoice-reference','POST',{quoteNumber:ref,referenceConfirmed:true},doc.version));refs.push(doc);}
  const before=await c.next(),outputs=await Promise.all(refs.map(d=>reserveIssuance(c.db,c.request(d),user)));assert.deepEqual(outputs.map(x=>x.sequenceValue).sort((a,b)=>a-b),[before,before+1,before+2]);assert.equal(await c.next(),before+3);assert.equal((await c.db.prepare('SELECT count(*) n FROM billing_external_number_series').first()).n,0);
  for(let i=0;i<refs.length;i++)assert.equal(outputs[i].snapshot.references.quoteNumber,refs[i].data.references.quoteNumber);
  const old=await c.create('','invoice','2026-12-02');await assert.rejects(()=>reserveIssuance(c.db,c.request(old),user),/précède/);
  const nextMonth=await c.create('','invoice','2027-01-01'),n=await c.next();assert.equal((await reserveIssuance(c.db,c.request(nextMonth),user)).number,'FAC-202701'+String(n).padStart(3,'0'));
  await assert.rejects(()=>c.db.prepare(`INSERT INTO billing_external_number_series(series_id,issuer_siren,prefix,width,first_value,base_series_id,document_id,document_version,quote_number,created_at,created_by) VALUES(?,'732829320','FAC-261005',1,2,?,?,?,'2610052',?,?)`).bind(randomUUID(),c.s.id,old.id,old.version,new Date().toISOString(),user).run(),/RESTRICTED|CONFLICT/);
  const snapshot=await c.db.prepare('SELECT * FROM billing_issuances WHERE id=?').bind(issued.id).first();await c.db.batch(billingInvoiceChronologySchema.map(sql=>c.db.prepare(sql)));assert.deepEqual(await c.db.prepare('SELECT * FROM billing_issuances WHERE id=?').bind(issued.id).first(),snapshot);
 }finally{await c.worker.dispose();}
});

test('an issued historical reference is retained for audit, its rectification inherits links and takes FAC-202612091',async()=>{
 const c=await setup();try{
  let draft=await c.legacy(await c.create('2610052'));assert.equal(await c.next(),91);
  // Recreate only the old policy for a historical fixture, then activate the new policy.
  await c.db.batch(['DROP TRIGGER billing_external_series_chronology_guard',...billingInvoiceRegularizationSchema,...billingInvoiceReferenceSchema,...billingInvoiceReferenceWidthSchema].map(sql=>c.db.prepare(sql)));
  // Old IF NOT EXISTS guards must explicitly replace the new guards for this fixture.
  for(const name of ['billing_external_reference_guard','billing_invoice_regularization_guard'])await c.db.prepare('DROP TRIGGER IF EXISTS '+name).run();
  await c.db.batch([...billingInvoiceRegularizationSchema,...billingInvoiceReferenceSchema,...billingInvoiceReferenceWidthSchema].map(sql=>c.db.prepare(sql)));
  const external=randomUUID(),stamp=new Date().toISOString();
  await c.db.prepare(`INSERT INTO billing_external_number_series VALUES(?,'732829320','FAC-261005',1,2,?,?,?,'2610052',?,?)`).bind(external,c.s.id,draft.id,draft.version,stamp,user).run();
  await c.db.prepare(`INSERT INTO billing_invoice_reference_regularizations SELECT id,version,'2610052',1,json_object('clientId',json_extract(data_json,'$.clientId'),'siren',json_extract(data_json,'$.buyer.siren'),'siret',json_extract(data_json,'$.buyer.siret')),?,?,'FAC-2610052',2,'release',(SELECT ${invoiceReservationJSON('n')} FROM billing_draft_numbers n WHERE n.document_id=billing_documents.id),'Historical fixture',?,? FROM billing_documents WHERE id=?`).bind(c.s.id,external,stamp,user,draft.id).run();
  const issueId=randomUUID();await c.db.prepare(`INSERT INTO billing_issuances(id,document_id,document_version,series_id,issuer_siren,sequence_value,number,issue_date,source_json,snapshot_json,totals_json,snapshot_sha256,created_at,created_by) SELECT ?,id,version,?,'732829320',2,'FAC-2610052',?,data_json,data_json,totals_json,?,?,? FROM billing_documents WHERE id=?`).bind(issueId,external,date,'0'.repeat(64),stamp,user,draft.id).run();
  let old=await readIssuance(c.db,issueId);await c.ready(old);
  const link={marketId:randomUUID(),orderId:randomUUID(),projectId:randomUUID(),marketReference:'MARCHE TEST',reference:'BC-TEST',project:'Projet test',kind:'order',files:[],serviceCode:'SERVICE-TEST',engagement:'ENG-TEST',amountMinor:10000000,date};
  await c.db.prepare('INSERT INTO billing_document_followup VALUES(?,1,NULL,?,?,?)').bind(draft.id,JSON.stringify(link),stamp,user).run();
  const audit=await c.db.prepare('SELECT * FROM billing_issuances WHERE id=?').bind(issueId).first();await c.db.batch(billingInvoiceChronologySchema.map(sql=>c.db.prepare(sql)));
  assert.deepEqual(await c.db.prepare('SELECT * FROM billing_issuances WHERE id=?').bind(issueId).first(),audit);
  assert.equal((await reserveIssuance(c.db,{id:issueId,documentId:draft.id,documentVersion:draft.version,seriesId:external},user)).number,'FAC-2610052');
  draft=await c.read(draft);const replacement=await c.ok(await c.call('/documents/'+draft.id+'/rectify','POST',{id:randomUUID(),notTransmitted:true},draft.version));
  assert.equal(replacement.followup.link.orderId,link.orderId);assert.equal(replacement.followup.link.marketId,link.marketId);assert.equal(replacement.data.references.quoteNumber,'2610052');assert.equal(replacement.data.references.serviceCode,'SERVICE-TEST');assert.equal(replacement.rectification.parentNumber,'FAC-2610052');
  const updated=await reserveIssuance(c.db,c.request(replacement),user);assert.equal(updated.number,'FAC-202612091');assert.equal(await c.next(),92);await c.ready(updated);
  assert.equal((await c.read(draft)).rectification.replacementNumber,'FAC-202612091');assert.deepEqual(await c.db.prepare('SELECT * FROM billing_issuances WHERE id=?').bind(issueId).first(),audit);
  const fresh=await c.create('2610052');await assert.rejects(()=>reserveIssuance(c.db,{...c.request(fresh),seriesId:external},user),/historique/);
 }finally{await c.worker.dispose();}
});
