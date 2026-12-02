/** Transport/state regression only: local Worker/D1/R2 and a fictitious multipart
 * engine. No real payroll, network, AI or PDF-conformity claim. Retry intervals
 * alone are shortened in a private bundle; the 105s/OCR deadlines are unchanged.
 */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {stampEnvironment,users} from './stamping-test-helper.mjs';
import {samplePDF} from './billing-quote-fixture.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const pdf=label=>Buffer.concat([samplePDF(),Buffer.from('\n% Fictitious resilience fixture '+label+'\n')]);
const source=await readFile(new URL('./billing-pdf-service.ts',import.meta.url),'utf8');
assert.match(source,/const delays=\[1500,4000,9000,18000\];/);
const accelerate={name:'private-multipart-backoff',setup(b){b.onLoad({filter:/billing-pdf-service\.ts$/},()=>({contents:source.replace('const delays=[1500,4000,9000,18000];','const delays=[1,1,1,1];'),loader:'ts'}));}};
const dir='.private/stamping-resilience-test';await mkdir(dir,{recursive:true});
const worker=(await build({entryPoints:['platform/worker.ts'],bundle:true,platform:'node',format:'esm',write:false,plugins:[accelerate]})).outputFiles[0].text;
await writeFile(dir+'/worker.mjs',worker);
const queueModule=(await build({entryPoints:['platform/stamping.ts'],bundle:true,platform:'node',format:'esm',write:false,plugins:[accelerate]})).outputFiles[0].text;
const {stampingQueue}=await import('data:text/javascript;base64,'+Buffer.from(queueModule).toString('base64'));
const ok=async(response,status=200)=>{assert.equal(response.status,status,await response.clone().text());return response.json();};

test('stamping transport retries calculation only, preserves archives and isolates module permissions',async t=>{
 let mode='ok',sequence=[],target='document-info';const seen=[];
 const respond=async payload=>{
  seen.push(structuredClone(payload));
  if(payload.action===target){
   const status=sequence.shift();
   if(status)return new Response('Fictitious temporary engine response',{status,headers:{'Content-Type':'text/html'}});
   if(mode==='persistent')return new Response('Fictitious engine busy',{status:503});
   if(mode==='business')return Response.json({ok:false,code:'INVALID_DOCUMENT',message:'Fictitious unreadable document'});
  }
  const raw=Buffer.from(payload.file,'base64');
  if(payload.action==='document-info')return Response.json({ok:true,result:{pages:[{page:0,needsOCR:false}]}});
  if(payload.action==='document-split')return Response.json({ok:true,result:{parts:[{original:true,start:0,end:0}]}});
  if(payload.action==='analyze'){
   const bytes=Buffer.concat([raw,Buffer.from('\n% Fictitious checked output\n')]);
   return Response.json({ok:true,result:{pdf:bytes.toString('base64'),source_sha256:sha(raw),output_sha256:sha(bytes),groupId:'fictitious-group-'+sha(raw),checks:{sourcePreserved:true},allocations:[],algorithm:'synthetic-transport-only',total_cents:10000}});
  }
  throw Error('Unexpected fictitious service action: '+payload.action);
 };
 const previousWorker=process.env.MARCHES_TEST_WORKER;process.env.MARCHES_TEST_WORKER=dir+'/worker.mjs';let ctx;
 try{ctx=await stampEnvironment({service:respond});}
 finally{if(previousWorker===undefined)delete process.env.MARCHES_TEST_WORKER;else process.env.MARCHES_TEST_WORKER=previousWorker;}
 try{
  const bucket=await ctx.worker.getR2Bucket('CET_FILES');
  const snapshot=async()=>{
   const tables=(await ctx.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all()).results;
   const db=Object.fromEntries(await Promise.all(tables.map(async({name})=>[name,(await ctx.db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()).results])));
   const files=[];let cursor;
   do{const list=await bucket.list({cursor});for(const item of list.objects)files.push({key:item.key,sha256:sha(Buffer.from(await(await bucket.get(item.key)).arrayBuffer()))});cursor=list.truncated?list.cursor:undefined;}while(cursor);
   return {db,files:files.sort((a,b)=>a.key.localeCompare(b.key))};
  };
  const third='billing-only@example.invalid',accounts={...ctx.accounts,[users[1]]:{...ctx.accounts[users[1]],role:'collaborator',access:{tamponnage:true,facturier:false}},[third]:{...ctx.accounts[users[1]],role:'collaborator',access:{tamponnage:false,facturier:true}}};
  await ctx.setPortal(JSON.stringify({auth:{accounts,allowed:[...users,third]}}));
  const consultant=await ctx.login(users[1]),billingOnly=await ctx.login(third);
  await t.test('stamp-only consultant metadata is authorized without granting billing access or writing/fetching',async()=>{
   const before=await snapshot(),start=ctx.serviceActions.length;
   const response=await ctx.call('/document-engine',{headers:{Cookie:consultant.cookie}});
   assert.deepEqual(await ok(response),{wakeUrl:null});assert.equal(response.headers.get('Cache-Control'),'no-store');
   for(const [cookie,status] of [['',401],[billingOnly.cookie,403]])await ok(await ctx.call('/document-engine',{headers:{Cookie:cookie}}),status);
   await ok(await ctx.call('/document-engine',{method:'POST',headers:{Cookie:consultant.cookie},body:'{}'}),405);
   await ok(await ctx.call('/document-engine?url=https://unrelated.invalid',{headers:{Cookie:consultant.cookie}}),400);
   const billing=await ctx.worker.dispatchFetch('https://preview.example/api/v1/billing/document-engine',{headers:{Origin:'https://app.cdinnov.eu',Cookie:consultant.cookie}});assert.equal(billing.status,403);
   assert.equal(ctx.serviceActions.length,start);assert.deepEqual(await snapshot(),before);
  });
  const {id}=await ok(await ctx.send('/batches',{name:'Entirely fictitious resilience batch',category:'RH'}),201),path='/batches/'+id;
  const original=pdf('archived-original'),old=await ok(await ctx.upload(path+'/documents',original,'archived-original.pdf'),201);
  const prefix='stamping/'+sha(users[0]).slice(0,24)+'/'+id+'/',oldCandidate=prefix+old.id+'/candidate-1.pdf',oldOutput=pdf('archived-checked-output');
  await bucket.put(oldCandidate,oldOutput,{httpMetadata:{contentType:'application/pdf'}});
  await ctx.db.prepare("UPDATE stamp_documents SET status='VERIFIED',data=json_set(data,'$.candidateKey',?,'$.output_sha256',?) WHERE id=?").bind(oldCandidate,sha(oldOutput),old.id).run();
  const frozenOld=await ctx.db.prepare('SELECT * FROM stamp_documents WHERE id=?').bind(old.id).first();
  const archivedUnchanged=async()=>{
   assert.deepEqual(await ctx.db.prepare('SELECT * FROM stamp_documents WHERE id=?').bind(old.id).first(),frozenOld);
   assert.deepEqual(Buffer.from(await(await bucket.get(prefix+old.id+'/source.pdf')).arrayBuffer()),original);
   assert.deepEqual(Buffer.from(await(await bucket.get(oldCandidate)).arrayBuffer()),oldOutput);
  };
  await t.test('503/429/502/504 retry the same multipart PDF and JSON before one D1/R2 import',async()=>{
   mode='ok';target='document-info';sequence=[503,429,502,504];const bytes=pdf('recoverable-new-upload'),start=seen.length;
   const imported=await ok(await ctx.upload(path+'/documents',bytes,'recoverable.pdf'),201);assert.equal(imported.added,1);
   const calls=seen.slice(start);assert.deepEqual(calls.map(c=>c.action),['document-info','document-info','document-info','document-info','document-info','document-split']);
   assert.equal(new Set(calls.slice(0,5).map(c=>JSON.stringify(c))).size,1);assert.equal(calls[0].file,bytes.toString('base64'));
   assert.equal((await ctx.db.prepare('SELECT count(*) n FROM stamp_documents WHERE batch_id=?').bind(id).first()).n,2);
   assert.deepEqual(Buffer.from(await(await bucket.get(prefix+imported.id+'/source.pdf')).arrayBuffer()),bytes);await archivedUnchanged();
   const before=await snapshot(),again=seen.length;
   assert.equal((await ok(await ctx.upload(path+'/documents',bytes,'same-content-new-name.pdf'))).duplicate,true);
   assert.equal(seen.length,again,'Exact duplicates require neither engine work nor storage mutation');assert.deepEqual(await snapshot(),before);
  });
  await t.test('persistent engine failure and real business rejection cannot create documents, objects or audit events',async()=>{
   for(const [name,settings,status,count] of [['persistent',{mode:'persistent',sequence:[]},503,5],['HTTP422',{mode:'ok',sequence:[422]},422,1],['semantic422',{mode:'business',sequence:[]},422,1]]){
    mode=settings.mode;sequence=settings.sequence;target='document-info';const before=await snapshot(),start=seen.length;
    const response=await ctx.upload(path+'/documents',pdf(name),name+'.pdf');const result=await ok(response,status);
    assert.equal(seen.length-start,count,name);assert.deepEqual(await snapshot(),before,name);assert.doesNotMatch(JSON.stringify(result),/x{32}|Fictitious temporary engine response/);await archivedUnchanged();
   }
   mode='ok';sequence=[];
  });
  await t.test('re-submitting the same ZIP members keeps successes and adds only the previously failed member',async()=>{
   const members=[pdf('zip-member-one'),pdf('zip-member-two')];
   await ok(await ctx.upload(path+'/documents',members[0],'zip-one.pdf'),201);
   mode='persistent';const beforeFailure=await snapshot();await ok(await ctx.upload(path+'/documents',members[1],'zip-two.pdf'),503);assert.deepEqual(await snapshot(),beforeFailure);
   mode='ok';const beforeRetry=await ctx.db.prepare('SELECT * FROM stamp_documents WHERE batch_id=? ORDER BY id').bind(id).all(),start=seen.length;
   const first=await ok(await ctx.upload(path+'/documents',members[0],'zip-one.pdf'));assert.equal(first.duplicate,true);
   const second=await ok(await ctx.upload(path+'/documents',members[1],'zip-two.pdf'),201);assert.equal(second.added,1);assert.deepEqual(seen.slice(start).map(c=>c.action),['document-info','document-split']);
   for(const frozen of beforeRetry.results)assert.deepEqual(await ctx.db.prepare('SELECT * FROM stamp_documents WHERE id=?').bind(frozen.id).first(),frozen);
   const allImported=await snapshot(),again=seen.length;for(const [i,member] of members.entries())assert.equal((await ok(await ctx.upload(path+'/documents',member,'zip-'+i+'.pdf'))).duplicate,true);
   assert.equal(seen.length,again);assert.deepEqual(await snapshot(),allImported);await archivedUnchanged();
  });
  await t.test('queue retains transient retries and approval, stops business failures and ignores obsolete versions',async()=>{
   const env={BUDGETS_DB:{withSession:()=>ctx.db},CET_FILES:bucket,BILLING_PDF_SERVICE_URL:'https://document.test',BILLING_PDF_SERVICE_KEY:'x'.repeat(40)},savedFetch=globalThis.fetch;
   const deliver=async(documentId,version,attempts=1)=>{const events=[];await stampingQueue({messages:[{body:{batchId:id,documentId,version,owner:users[0]},attempts,ack:()=>events.push('ack'),retry:options=>events.push({retry:options})}]},env);return events;};
   const createQueued=async name=>{
    mode='ok';target='document-info';sequence=[];const imported=await ok(await ctx.upload(path+'/documents',pdf(name),name+'.pdf'),201);
    await ctx.db.prepare("UPDATE stamp_documents SET status='QUEUED',version=version+1 WHERE id=?").bind(imported.id).run();return imported.id;
   };
   const pending=await createQueued('queue-transient'),refused=await createQueued('queue-business'),exhausted=await createQueued('queue-exhausted');
   globalThis.fetch=async(url,options)=>{
    assert.equal(new URL(url).origin,'https://document.test');assert.equal(new URL(url).pathname,'/api/stamping/process');assert.equal(options.method,'POST');assert.equal(options.redirect,'manual');assert.equal(new Headers(options.headers).get('X-API-Key'),'x'.repeat(40));
    const form=await new Request(url,options).formData(),payload=JSON.parse(form.get('payload'));payload.file=Buffer.from(await form.get('file').arrayBuffer()).toString('base64');return respond(payload);
   };
   try{
    target='analyze';mode='persistent';let start=seen.length;assert.deepEqual(await deliver(pending,2),[{retry:{delaySeconds:30}}]);assert.equal(seen.length-start,5);
    let doc=await ctx.db.prepare('SELECT * FROM stamp_documents WHERE id=?').bind(pending).first();assert.equal(doc.status,'QUEUED');assert.ok(JSON.parse(doc.data).error);
    mode='ok';start=seen.length;assert.deepEqual(await deliver(pending,2),['ack']);assert.equal(seen.length-start,1);
    doc=await ctx.db.prepare('SELECT * FROM stamp_documents WHERE id=?').bind(pending).first();assert.equal(doc.status,'NEEDS_APPROVAL');assert.equal(JSON.parse(doc.data).error,undefined);
    const completed=doc,files=(await snapshot()).files;start=seen.length;assert.deepEqual(await deliver(pending,2),['ack']);assert.equal(seen.length,start);assert.deepEqual(await ctx.db.prepare('SELECT * FROM stamp_documents WHERE id=?').bind(pending).first(),completed);assert.deepEqual((await snapshot()).files,files);
    mode='business';start=seen.length;assert.deepEqual(await deliver(refused,2),['ack']);assert.equal(seen.length-start,1);assert.equal((await ctx.db.prepare('SELECT status FROM stamp_documents WHERE id=?').bind(refused).first()).status,'REVIEW_REQUIRED');
    mode='persistent';start=seen.length;assert.deepEqual(await deliver(exhausted,2,3),['ack']);assert.equal(seen.length-start,5);assert.equal((await ctx.db.prepare('SELECT status FROM stamp_documents WHERE id=?').bind(exhausted).first()).status,'REVIEW_REQUIRED');
    const before=await snapshot();start=seen.length;assert.deepEqual(await deliver(pending,1),['ack']);assert.equal(seen.length,start);assert.deepEqual(await snapshot(),before);await archivedUnchanged();
   }finally{globalThis.fetch=savedFetch;mode='ok';sequence=[];target='document-info';}
  });
  await t.test('an exact PDF remains a harmless duplicate when a lot already contains100documents',async()=>{
   const full=(await ok(await ctx.send('/batches',{name:'Fictitious full batch',category:'RH'}),201)).id,fullPath='/batches/'+full,bytes=pdf('full-existing'),one=await ok(await ctx.upload(fullPath+'/documents',bytes,'full-existing.pdf'),201);
   await ctx.db.batch(Array.from({length:99},(_,i)=>ctx.db.prepare('INSERT INTO stamp_documents(id,batch_id,name,sha256,size) VALUES(?,?,?,?,?)').bind(randomUUID(),full,'fictitious-capacity-'+i+'.pdf',sha('fictitious-capacity-'+i),1)));
   const before=await snapshot(),start=seen.length;assert.equal((await ok(await ctx.upload(fullPath+'/documents',bytes,'same-full-existing.pdf'))).id,one.id);assert.equal(seen.length,start);assert.deepEqual(await snapshot(),before);
   await ok(await ctx.upload(fullPath+'/documents',pdf('full-new'),'full-new.pdf'),413);assert.deepEqual(await snapshot(),before);
  });
 }finally{await ctx.worker.dispose();}
});
