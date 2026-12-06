/** Real local API classification reads; issued rows, archives and imports stay frozen. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {testEnvironment,users} from '../marches/test.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {dashboardFixture} from './dashboard-fixture.mjs';
import {invoiceFixture,paymentFixtureTools} from './billing-payments-fixture.mjs';

test('list/get/search project an attached code while draft access remains normal and issued/imported snapshots and files stay exact',{timeout:60000},async()=>{
 const ctx=await testEnvironment();
 try{
  await migrateBilling(ctx.db);
  const portal=dashboardFixture(ctx.accounts,'2026-12-06'),codeId=randomUUID();
  portal.codesAffaires=[{id:codeId,code1:26,code2:600,label:'Affaire synthétique de projection',client:'Client fictif'}];
  portal.factures=[{id:'import-projection',number:'IMP-PROJECTION-001',client:'Client fictif',dateFacture:'2026-12-01',ht:500,ttc:600,code:'',pdfSource:{name:'fictive.pdf',url:'data:application/pdf;base64,JVBERi0xLjQ=',sha256:'synthetic-preserved-original'}}];
  await ctx.setPortal(JSON.stringify(portal));const session=await ctx.login(users[0]),f=await paymentFixtureTools(ctx,session.cookie);
  const read=async(response,status=200)=>{assert.equal(response.status,status,await response.clone().text());return response.json();};
  const draft=await f.create(invoiceFixture('Brouillon de projection'),false),issued=await f.create(invoiceFixture('Facture figée de projection'));
  const originalIssued=await ctx.db.prepare('SELECT * FROM billing_documents WHERE id=?').bind(issued.id).first();
  const originalIssuance=await ctx.db.prepare('SELECT * FROM billing_issuances WHERE document_id=?').bind(issued.id).first();
  const originalImports=(await ctx.db.prepare('SELECT * FROM portal_invoices ORDER BY record_key').all()).results;
  const originalPDF=Buffer.from(await (await f.call('/documents/'+issued.id+'/files/pdf')).arrayBuffer());
  const candidates=await read(await f.call('/business-codes/invoice-candidates?limit=100'));
  const selected=['native:'+draft.id,'native:'+issued.id,'imported:import-projection'].map(key=>{const candidate=candidates.items.find(row=>row.key===key);assert.ok(candidate,key);return{key,revision:candidate.revision};});
  const info=await read(await f.call('/business-codes/'+codeId+'/invoices'));
  await read(await f.call('/business-codes/'+codeId+'/invoices','POST',{id:randomUUID(),codeRevision:info.code.revision,invoices:selected}),201);
  const linkedDraft=await read(await f.call('/documents/'+draft.id)),linkedIssued=await read(await f.call('/documents/'+issued.id));
  for(const record of [linkedDraft,linkedIssued]){assert.equal(record.businessCodeAssociation.codeId,codeId);assert.equal(record.businessCodeAssociation.code,'26 600');assert.match(record.businessCodeAssociation.assignedAt,/^\d{4}-\d\d-\d\dT/);}
  assert.equal(linkedDraft.status,'draft');assert.equal(linkedDraft.version,draft.version+1);assert.equal(linkedDraft.data.references.businessCode,'26 600');
  assert.deepEqual(linkedIssued.data,issued.data);assert.equal(linkedIssued.data.references.businessCode,'');assert.equal(linkedIssued.version,issued.version);assert.equal(linkedIssued.status,'issued');
  for(const q of ['26 600','26600']){
   const page=await read(await f.call('/documents?'+new URLSearchParams({kind:'invoice',q,limit:'100'})));
   assert.equal(page.total,2);assert.deepEqual(new Set(page.documents.map(row=>row.id)),new Set([draft.id,issued.id]));assert.ok(page.documents.every(row=>row.businessCodeAssociation.codeId===codeId));
   assert.equal(page.filters.importedBusinessCodes['import-projection'].codeId,codeId);assert.equal(page.filters.importedBusinessCodes['import-projection'].code,'26 600');
  }
  const quotePage=await read(await f.call('/documents?kind=quote&q=26600'));assert.equal(quotePage.total,0);
  const saved=await read(await f.call('/documents/'+draft.id,'PUT',{data:{...linkedDraft.data,title:'Brouillon toujours modifiable'}},{'If-Match':String(linkedDraft.version)}));assert.equal(saved.data.references.businessCode,'26 600');
  assert.deepEqual(await ctx.db.prepare('SELECT * FROM billing_documents WHERE id=?').bind(issued.id).first(),originalIssued);
  assert.deepEqual(await ctx.db.prepare('SELECT * FROM billing_issuances WHERE document_id=?').bind(issued.id).first(),originalIssuance);
  assert.deepEqual((await ctx.db.prepare('SELECT * FROM portal_invoices ORDER BY record_key').all()).results,originalImports);
  assert.deepEqual(Buffer.from(await (await f.call('/documents/'+issued.id+'/files/pdf')).arrayBuffer()),originalPDF);
 }finally{await ctx.worker.dispose();}
});
