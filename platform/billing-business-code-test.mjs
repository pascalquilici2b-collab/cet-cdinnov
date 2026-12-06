import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {testEnvironment,users} from '../marches/test.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {billingBusinessCodeSchema} from './billing-business-code-schema.mjs';
import {importedCodeSourceSQL} from './billing-business-code-sql.mjs';
import {paymentFixtureTools,invoiceFixture} from './billing-payments-fixture.mjs';
import {seedBusinessDocument} from './business-migration.mjs';

await test('classement CA : transactions natives/historiques, snapshots, conflits et reprise',async t=>{
 const ctx=await testEnvironment({outboundService:()=>{throw new Error('Réseau externe interdit');}});
 try{
  await migrateBilling(ctx.db);const admin=await ctx.login(users[0]),staff=await ctx.login(users[1]),tools=await paymentFixtureTools(ctx,admin.cookie);
  const headers={Cookie:admin.cookie,Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1','Content-Type':'application/json'};
  const call=(path,method='GET',body,extra={})=>ctx.worker.dispatchFetch('https://preview.test/api/v1/billing'+path,{method,headers:{...headers,...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const read=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json();};
  const row=async id=>ctx.db.prepare('SELECT * FROM billing_documents WHERE id=?').bind(id).first();
  const count=async table=>(await ctx.db.prepare('SELECT count(*) n FROM '+table).first()).n;
  const draft=await tools.create(invoiceFixture('Brouillon fictif à classer'),false),issued=await tools.create(invoiceFixture('Émise fictive à classer')),trash=await tools.create(invoiceFixture('Corbeille fictive'),false),quote=await tools.quoteCreate(undefined,false);
  await read(await tools.call('/documents/'+trash.id,'DELETE',undefined,{'If-Match':String(trash.version)}));
  const assignedData=invoiceFixture('Déjà attribuée');assignedData.references.businessCode='CA-ANTERIEUR';const assigned=await tools.create(assignedData,false);
  const portal=JSON.parse((await ctx.db.prepare("SELECT payload FROM app_portal_workspace WHERE id='shared'").first()).payload);
  portal.codesAffaires=[{id:'ca-a',code1:26,code2:901,label:'Mission fictive A',client:'Client fictif',montantHT:4321},{id:'ca-b',code1:26,code2:902,label:'Mission fictive B'},{id:'ca-name',label:'Fiche sans composante'},{id:'ambiguous-a',code1:2,code2:345},{id:'ambiguous-b',code1:23,code2:45}];
  portal.factures=[{id:'archive-empty',number:'HIST-FICTIF-01',dateFacture:'2026-11-20',client:'Client historique fictif',ht:321.45,ttc:385.74,objet:'Désignation historique conservée',pdfSource:'PIECE_PRIVEE_NE_DOIT_PAS_SORTIR'},
   {id:'archive-coded',number:'HIST-FICTIF-CODE',dateFacture:'2026-10-10',code:'26901',ht:50,client:'Client fictif'},
   {id:'archive-ambiguous',number:'HIST-AMBIGU',code:'2345',client:'Client fictif'},
   {id:'archive-exact',number:'HIST-EXACT',code:'2 345',client:'Client fictif'},
   {id:'native-mirror',nativeDocumentId:issued.id,number:issued.issuance.number,ht:2250,client:'Client fictif'},
   {id:'duplicate',number:'DOUBLON-A'},{id:'duplicate',number:'DOUBLON-B'},
   ...Array.from({length:65},(_,i)=>({id:'older-'+i,number:'ARCHIVE-ANCIENNE-'+i,dateFacture:'2021-01-'+String(i%28+1).padStart(2,'0'),client:'Autre client fictif',ht:i+1}))];
  await seedBusinessDocument(ctx.db,'portal',portal,20);
  const code=async id=>(await read(await call('/business-codes/'+id+'/invoices'))).code;
  const candidates=async q=>(await read(await call('/business-codes/invoice-candidates?limit=100'+(q?'&q='+encodeURIComponent(q):''))));
  const body=(c,items,id=randomUUID())=>({id,codeRevision:c.revision,invoices:items.map(r=>({key:r.key,revision:r.revision}))});
  const attach=(c,payload)=>call('/business-codes/'+c.id+'/invoices','POST',payload);
  await t.test('droits, pagination/recherche sans code enregistré ; aucun PDF ni donnée source volumineuse',async()=>{
   for(const [Cookie,status] of [['',401],[staff.cookie,403]]){await read(await call('/business-codes/invoice-candidates','GET',undefined,{Cookie}),status);await read(await call('/business-codes/ca-a/invoices','POST',{}, {Cookie}),status);}
   const page=await read(await call('/business-codes/invoice-candidates?limit=10'));assert.equal(page.items.length,10);assert.ok(page.total>30);assert.ok(page.items.every(i=>i.canAttach));
   const last=await candidates('ARCHIVE-ANCIENNE-34');assert.equal(last.items.length,1);assert.equal(last.items[0].key,'imported:older-34');
   const all=await candidates();for(const key of ['native:'+trash.id,'native:'+quote.id,'native:'+assigned.id,'imported:native-mirror','imported:duplicate','imported:archive-coded'])assert.equal(all.items.some(i=>i.key===key),false);
   const archive=all.items.find(i=>i.key==='imported:archive-empty');assert.equal(archive.title,'Désignation historique conservée');assert.equal(archive.amountMinor,'32145');assert.doesNotMatch(JSON.stringify(all),/PIECE_PRIVEE|pdfSource|data_json/);
   const ca=await code('ca-a');assert.equal(ca.code,'26 901');assert.equal(ca.record.montantHT,4321);assert.ok((await read(await call('/business-codes/ca-a/invoices'))).items.some(i=>i.key==='imported:archive-coded'&&!i.canAttach));
   assert.deepEqual((await read(await call('/business-codes/ambiguous-a/invoices'))).items.map(i=>i.key),['imported:archive-exact']);assert.deepEqual((await read(await call('/business-codes/ambiguous-b/invoices'))).items,[]);
  });
  let firstBody;
  await t.test('lot mixte atomique : brouillon modifié uniquement sur CA/version ; émission/import et liens intacts',async()=>{
   const c=await code('ca-a'),all=await candidates(),selected=['native:'+draft.id,'native:'+issued.id,'imported:archive-empty'].map(k=>all.items.find(i=>i.key===k));assert.ok(selected.every(Boolean));
   const beforeDraft=await row(draft.id),beforeIssued=await row(issued.id),beforeImports=(await ctx.db.prepare('SELECT * FROM portal_invoices ORDER BY record_key').all()).results,beforeIssue=await ctx.db.prepare('SELECT * FROM billing_issuances WHERE document_id=?').bind(issued.id).first();
   firstBody=body(c,selected);await read(await attach(c,firstBody),201);
   const afterDraft=await row(draft.id);assert.equal(afterDraft.version,beforeDraft.version+1);assert.deepEqual(JSON.parse(afterDraft.data_json),{...JSON.parse(beforeDraft.data_json),references:{...JSON.parse(beforeDraft.data_json).references,businessCode:'26 901'}});assert.equal(afterDraft.totals_json,beforeDraft.totals_json);assert.equal(afterDraft.issues_json,beforeDraft.issues_json);
   assert.deepEqual(await row(issued.id),beforeIssued);assert.deepEqual((await ctx.db.prepare('SELECT * FROM portal_invoices ORDER BY record_key').all()).results,beforeImports);assert.deepEqual(await ctx.db.prepare('SELECT * FROM billing_issuances WHERE document_id=?').bind(issued.id).first(),beforeIssue);
   assert.equal(await count('billing_business_code_associations'),3);assert.equal(await count('billing_business_code_events'),3);
   const get=await read(await tools.call('/documents/'+issued.id));assert.equal(get.data.references.businessCode,'');assert.equal(get.businessCodeAssociation.code,'26 901');
   const list=await read(await tools.call('/documents?kind=invoice&q=26901'));assert.ok(list.documents.some(d=>d.id===issued.id));assert.equal(list.filters.importedBusinessCodes['archive-empty'].codeId,'ca-a');
   const locked=(await read(await call('/business-codes/ca-a/invoices'))).items;assert.ok(locked.some(i=>i.key==='native:'+draft.id));assert.ok(locked.every(i=>!i.canAttach));
  });
  await t.test('replay stable, conflit d’identifiant, course de deux codes et zéro demi-lot',async()=>{
   const c=await code('ca-a');assert.equal((await read(await attach(c,firstBody))).id,firstBody.id);assert.equal(await count('billing_business_code_associations'),3);
   await read(await attach(c,{...firstBody,invoices:[]}),400);await read(await attach(c,{...firstBody,invoices:[{...firstBody.invoices[0],revision:'0'.repeat(64)}]}),409);
   const all=await candidates(),choice=all.items.find(i=>i.key==='imported:older-0'),other=all.items.find(i=>i.key==='imported:older-1'),b=await code('ca-b');
   const results=await Promise.all([attach(c,body(c,[choice])),attach(b,body(b,[choice,other]))]);assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
   const winner=results[0].status===201?'ca-a':'ca-b',links=(await ctx.db.prepare("SELECT source_id,code_id FROM billing_business_code_associations WHERE source_id IN ('older-0','older-1')").all()).results;assert.equal(links.find(l=>l.source_id==='older-0').code_id,winner);assert.equal(links.some(l=>l.source_id==='older-1'),winner==='ca-b');
   const next=(await candidates()).items[0],countBefore=await count('billing_business_code_associations');await read(await attach(c,body(c,[next,{key:'native:'+trash.id,revision:'0'.repeat(64)}])),409);assert.equal(await count('billing_business_code_associations'),countBefore);
   const named=await code('ca-name');await read(await attach(named,body(named,[next])),422);
  });
  await t.test('modification explicite d’un brouillon détache et audite ; champs importés hors CA restent éditables',async()=>{
   let current=await read(await tools.call('/documents/'+draft.id));const data=structuredClone(current.data);data.references.businessCode='CA-MANUEL-FICTIF';current=await read(await tools.call('/documents/'+draft.id,'PUT',{data},{'If-Match':String(current.version)}));assert.equal(current.businessCodeAssociation,undefined);
   assert.equal((await ctx.db.prepare("SELECT count(*) n FROM billing_business_code_events WHERE action='detach' AND source_id=?").bind(draft.id).first()).n,1);
   const row=await ctx.db.prepare("SELECT record_key,data_json FROM portal_invoices WHERE business_id='archive-empty'").first(),raw=JSON.parse(row.data_json);await ctx.db.prepare('UPDATE portal_invoices SET data_json=? WHERE record_key=?').bind(JSON.stringify({...raw,notes:'Note autorisée'}),row.record_key).run();
   await assert.rejects(()=>ctx.db.prepare('UPDATE portal_invoices SET data_json=? WHERE record_key=?').bind(JSON.stringify({...raw,code:'CA-INTERDIT'}),row.record_key).run(),/BILLING_BUSINESS_CODE_IMPORT_LOCKED/);
   assert.equal((await read(await attach(await code('ca-a'),firstBody))).id,firstBody.id,'replay must not recreate a deliberately detached link');assert.equal(await ctx.db.prepare("SELECT 1 FROM billing_business_code_associations WHERE source_kind='native' AND source_id=?").bind(draft.id).first(),null);
  });
  await t.test('échec SQL final restaure liens, version, historique, lot et audit ; migration rejouable',async()=>{
   const fresh=await tools.create(invoiceFixture('Brouillon fictif pour rollback'),false),freshBefore=await row(fresh.id);
   const c=await code('ca-b'),all=await candidates(),target=all.items.find(i=>i.key==='native:'+fresh.id);assert.ok(target);
   const before={links:await count('billing_business_code_associations'),events:await count('billing_business_code_events'),batches:await count('billing_business_code_batches'),versions:await count('billing_document_versions')};
   await ctx.db.prepare("CREATE TRIGGER synthetic_reject_code_batch BEFORE INSERT ON billing_business_code_batches BEGIN SELECT RAISE(ABORT,'BILLING_BUSINESS_CODE_TEST_FAILURE'); END").run();await read(await attach(c,body(c,[target])),409);await ctx.db.prepare('DROP TRIGGER synthetic_reject_code_batch').run();
   assert.deepEqual({links:await count('billing_business_code_associations'),events:await count('billing_business_code_events'),batches:await count('billing_business_code_batches'),versions:await count('billing_document_versions')},before);
   assert.deepEqual(await row(fresh.id),freshBefore);
   const audit=(await ctx.db.prepare('SELECT * FROM billing_business_code_events ORDER BY id').all()).results;await migrateBilling(ctx.db);await migrateBilling(ctx.db);assert.deepEqual((await ctx.db.prepare('SELECT * FROM billing_business_code_events ORDER BY id').all()).results,audit);assert.equal(billingBusinessCodeSchema.length,17);
   await assert.rejects(()=>ctx.db.prepare('DELETE FROM billing_business_code_events').run(),/BILLING_BUSINESS_CODE_HISTORY/);
  });
  await t.test('révision du code vérifiée et lot maximal de 50 factures accepté sans requête par facture',async()=>{
   const c=await code('ca-b'),items=(await candidates()).items.slice(0,50);assert.equal(items.length,50);
   // A concurrent legacy duplicate with different code text must fail at the SQL boundary too.
   const base=await ctx.db.prepare("SELECT record_key,parent_key,position FROM portal_business_codes WHERE business_id='ca-name'").first();
   await ctx.db.prepare('INSERT INTO portal_business_codes(record_key,parent_key,position,map_key,data_json) VALUES(?,?,?,NULL,?)').bind(base.record_key+'-duplicate',base.parent_key,999,JSON.stringify({id:'ca-name',code1:99,code2:888})).run();
   const source=await ctx.db.prepare(`SELECT ${importedCodeSourceSQL('f')} state FROM portal_invoices f WHERE f.business_id='older-2'`).first();
   await assert.rejects(()=>ctx.db.prepare("INSERT INTO billing_business_code_associations VALUES('imported','older-2','ca-name','99 888','synthetic-duplicate-probe',?,'2026-01-01','fixture')").bind(source.state).run(),/BILLING_BUSINESS_CODE_CONFLICT/);
   await ctx.db.prepare('DELETE FROM portal_business_codes WHERE record_key=?').bind(base.record_key+'-duplicate').run();
   const record=await ctx.db.prepare("SELECT record_key,data_json FROM portal_business_codes WHERE business_id='ca-b'").first(),raw=JSON.parse(record.data_json),before=await count('billing_business_code_associations');
   await ctx.db.prepare('UPDATE portal_business_codes SET data_json=? WHERE record_key=?').bind(JSON.stringify({...raw,label:'Libellé modifié concurremment'}),record.record_key).run();
   await read(await attach(c,body(c,items)),409);assert.equal(await count('billing_business_code_associations'),before);
   const current=await code('ca-b'),result=await read(await attach(current,body(current,items)),201);assert.equal(result.attached.length,50);assert.equal(await count('billing_business_code_associations'),before+50);
  });
 }finally{await ctx.worker.dispose();}
});
