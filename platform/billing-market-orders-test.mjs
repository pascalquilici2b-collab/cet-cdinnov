import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {test} from 'node:test';
import {testEnvironment,users} from '../marches/test.mjs';
import {emptyMarket,validateMarket} from '../marches/domain.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {quoteFixture,samplePDF} from './billing-quote-fixture.mjs';

const read=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json();};
const pdf=samplePDF();
const project=(id,extra={})=>({id,name:'Projet fictif',code:'TEST',notes:'',archived:false,orders:[],...extra});

test('scoped in-place orders: real sessions, D1 CAS, documents, projections and rollback',async t=>{
 const ctx=await testEnvironment({outboundService:()=>{throw Error('External requests forbidden');}});
 try{
  await migrateBilling(ctx.db);await migrateBilling(ctx.db);
  const admin=await ctx.login(users[0]),reader=await ctx.login(users[1]);
  const call=(path,options={})=>ctx.worker.dispatchFetch('https://local/api/v1/billing'+path,{...options,headers:{Cookie:admin.cookie,Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1',...options.headers}});
  const download=(marketId,documentId,headers={})=>ctx.worker.dispatchFetch('https://local/budgets/markets/'+marketId+'/documents/'+documentId,{headers:{Cookie:admin.cookie,Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1',...headers}});
  const submit=async(marketId,order,{file,text='',headers={}}={})=>{
   const form=new FormData();form.append('order',JSON.stringify(order));if(file!==undefined)form.append('file',file);if(text)form.append('text',text);
   const request=new Request('https://local',{method:'POST',body:form});
   return call('/markets/'+marketId+'/orders',{method:'POST',headers:{'Content-Type':request.headers.get('Content-Type'),...headers},body:Buffer.from(await request.arrayBuffer())});
  };
  const market=async(extra={})=>{const id=randomUUID(),data={...emptyMarket(),title:'Marché fictif',clientName:'Client fictif',...extra};await ctx.db.prepare('INSERT INTO markets VALUES(?,?,1,?,?)').bind(id,JSON.stringify(data),new Date().toISOString(),users[0]).run();return id;};
  const snapshot=async id=>({market:await ctx.db.prepare('SELECT * FROM markets WHERE id=?').bind(id).first(),history:(await ctx.db.prepare('SELECT * FROM market_versions WHERE market_id=? ORDER BY version').bind(id).all()).results,documents:(await ctx.db.prepare('SELECT * FROM market_documents WHERE market_id=?').bind(id).all()).results,chunks:(await ctx.db.prepare('SELECT c.* FROM market_document_chunks c JOIN market_documents d ON d.id=c.document_id WHERE d.market_id=? ORDER BY c.document_id,c.sequence').bind(id).all()).results});
  const order=(reference='BC-FICTIF',extra={})=>({id:randomUUID(),projectId:'',reference,date:'2026-12-03',amountMinor:100000,notes:'Source fictive',serviceCode:'SVC-FICTIF',engagement:'ENG-FICTIF',otherReference:'AUTRE-FICTIF',...extra});

  await t.test('authentication, module, origin and narrow routes deny before mutation',async()=>{
   const id=await market(),o=order(),before=await snapshot(id);
   for(const [cookie,status] of [['',401],[reader.cookie,403]])await read(await submit(id,o,{headers:{Cookie:cookie}}),status);
   await read(await submit(id,o,{headers:{Origin:'https://evil.test'}}),403);
   await read(await submit(id,o,{headers:{'Sec-Fetch-Site':'cross-site'}}),403);
   await read(await call('/markets/'+id+'/orders'),405);
   assert.deepEqual(await snapshot(id),before);
  });

  await t.test('global creation preserves unknown aggregate keys, normalized metadata and old wire shape',async()=>{
   const untouched={id:randomUUID(),reference:'OLD',date:'',amountMinor:null,documentId:'',notes:'',archived:false,futureOrderField:{retained:true}};
   const id=await market({futureField:{retained:true},orders:[untouched]}),o=order('  BC-NEW  '),result=await read(await submit(id,o),201);
   assert.equal(result.projectId,'');assert.equal(result.order.reference,'BC-NEW');assert.equal(result.order.serviceCode,'SVC-FICTIF');
   const saved=await snapshot(id),data=JSON.parse(saved.market.payload);assert.deepEqual(data.futureField,{retained:true});assert.deepEqual(data.orders[0],untouched);assert.equal(saved.history.length,2);assert.equal(saved.market.version,2);assert.equal(saved.documents.length,0);
   const projected=(await read(await call('/context'))).markets.find(m=>m.id===id).orders.find(x=>x.id===o.id);
   assert.equal(projected.engagement,'ENG-FICTIF');assert.equal(projected.otherReference,'AUTRE-FICTIF');
   const legacy={...emptyMarket(),title:'Legacy',clientName:'Client',orders:[{...untouched,futureOrderField:undefined}]};
   const roundtrip=validateMarket(legacy).orders[0];for(const k of ['serviceCode','engagement','otherReference'])assert.equal(Object.hasOwn(roundtrip,k),false);
  });

  let nativeMarket,nativeProject,nativeOrder,documentId;
  await t.test('native project PDF, retained references, version trigger and immutable byte download',async()=>{
   nativeProject=randomUUID();nativeMarket=await market({projects:[project(nativeProject,{futureProjectField:'keep'})]});nativeOrder=order('BC-PDF',{projectId:nativeProject});
   const response=await read(await submit(nativeMarket,nativeOrder,{file:new File([pdf],'commande.pdf',{type:'application/pdf'}),text:'TEXTE SOURCE FICTIF'}),201);documentId=response.order.documentId;
   assert.equal(response.projectId,nativeProject);assert.ok(documentId);
   const saved=await snapshot(nativeMarket),data=JSON.parse(saved.market.payload);assert.equal(data.projects[0].orders[0].id,nativeOrder.id);assert.equal(data.projects[0].futureProjectField,'keep');assert.equal(data.orders,undefined);assert.equal(saved.documents.length,1);assert.equal(saved.documents[0].kind,'order');assert.equal(saved.documents[0].extracted_text,'TEXTE SOURCE FICTIF');
   const projection=await ctx.db.prepare('SELECT * FROM commercial_projects WHERE id=?').bind(nativeProject).first();assert.equal(projection.market_version,2);assert.equal(JSON.parse(projection.data_json).orders[0].serviceCode,'SVC-FICTIF');
   const file=await download(nativeMarket,documentId);assert.equal(file.status,200);assert.equal(file.headers.get('content-type'),'application/pdf');assert.equal(file.headers.get('x-content-type-options'),'nosniff');assert.equal(file.headers.get('content-security-policy'),'sandbox');assert.deepEqual(Buffer.from(await file.arrayBuffer()),pdf);
   const tracking=await read(await call('/engagements'));assert.equal(tracking.orders.find(o=>o.id===nativeOrder.id).serviceCode,'SVC-FICTIF');
  });

  await t.test('same UUID retry is idempotent and changed content/file/project conflicts without orphan',async()=>{
   const before=await snapshot(nativeMarket),options={file:new File([pdf],'commande.pdf')};
   await read(await submit(nativeMarket,nativeOrder,options),200);assert.deepEqual(await snapshot(nativeMarket),before);
   for(const changed of [{notes:'Changed'},{serviceCode:'Changed'},{amountMinor:1},{projectId:''}])await read(await submit(nativeMarket,{...nativeOrder,...changed},options),409);
   await read(await submit(nativeMarket,nativeOrder),409);
   await read(await submit(nativeMarket,nativeOrder,{file:new File([Buffer.concat([pdf,Buffer.from('\n%changed')])],'changed.pdf')}),409);
   assert.deepEqual(await snapshot(nativeMarket),before);
  });

  await t.test('PDF digest reuse links a second order without another document or chunks',async()=>{
   const before=await snapshot(nativeMarket),o=order('BC-REUSE',{projectId:nativeProject});
   const added=await read(await submit(nativeMarket,o,{file:new File([pdf],'other-name.pdf')}),201);
   assert.equal(added.order.documentId,documentId);const after=await snapshot(nativeMarket);assert.equal(after.documents.length,before.documents.length);assert.equal(after.chunks.length,before.chunks.length);assert.equal(after.history.length,before.history.length+1);
  });

  await t.test('shared active project stays contextual, native owner is not changed',async()=>{
   const target=await market(),pid=randomUUID(),owner=await market({projects:[project(pid,{marketIds:[target]})]}),before=await snapshot(owner),o=order('BC-SHARED',{projectId:pid});
   const added=await read(await submit(target,o),201);assert.equal(added.projectId,pid);assert.deepEqual(await snapshot(owner),before);
   const data=JSON.parse((await snapshot(target)).market.payload);assert.equal(data.orders[0].id,o.id);assert.equal(data.projects.length,0);
   const context=(await read(await call('/context'))).markets.find(m=>m.id===target);assert.equal(context.projects.find(p=>p.id===pid).orders[0].id,o.id);
   await read(await submit(target,o),200);
  });

  await t.test('archived, foreign projects and cross-project/global reference duplicates reject',async()=>{
   const pid=randomUUID(),id=await market({projects:[project(pid,{archived:true})]}),before=await snapshot(id);
   await read(await submit(id,order('ARCHIVED',{projectId:pid})),409);await read(await submit(id,order('FOREIGN',{projectId:randomUUID()})),422);assert.deepEqual(await snapshot(id),before);
   const archived=await market({status:'archived'});await read(await submit(archived,order()),409);
   await read(await submit(nativeMarket,order(' bc-pdf ')),409);
   const duplicates=await Promise.all([submit(id,order('BC-CONCURRENT')),submit(id,order('bc-concurrent'))]);assert.deepEqual(duplicates.map(r=>r.status).sort(),[201,409]);
  });

  await t.test('same UUID concurrent calls create exactly one version and PDF',async()=>{
   const id=await market(),o=order('BC-IDEMPOTENT'),opts={file:new File([pdf],'one.pdf')};
   const responses=await Promise.all([submit(id,o,opts),submit(id,o,opts)]);assert.deepEqual(responses.map(r=>r.status).sort(),[200,201]);
   const saved=await snapshot(id);assert.equal(saved.market.version,2);assert.equal(saved.history.length,2);assert.equal(saved.documents.length,1);assert.equal(JSON.parse(saved.market.payload).orders.length,1);
  });

  await t.test('different additions merge after CAS retry without losing either',async()=>{
   const id=await market(),a=order('BC-PARALLEL-A'),b=order('BC-PARALLEL-B');
   const responses=await Promise.all([submit(id,a),submit(id,b)]);for(const r of responses)await read(r,201);
   const saved=await snapshot(id);assert.equal(saved.market.version,3);assert.equal(saved.history.length,3);assert.deepEqual(JSON.parse(saved.market.payload).orders.map(o=>o.id).sort(),[a.id,b.id].sort());
  });

  await t.test('historical free-reference invoice overcapacity rolls back order, file, chunks and history',async()=>{
   const id=await market(),data={...quoteFixture(),kind:'invoice',validUntil:''};data.references={...data.references,marketId:id,orderReference:'BC-HISTORY'};data.lines[0].quantity='1';data.lines[0].unitPrice='2000';
   await read(await call('/documents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:randomUUID(),data})}),201);
   const before=await snapshot(id),o=order('BC-HISTORY',{amountMinor:100000});
   await read(await submit(id,o,{file:new File([pdf],'history.pdf')}),422);assert.deepEqual(await snapshot(id),before);
   const accepted=await read(await submit(id,{...o,amountMinor:200000},{file:new File([pdf],'history.pdf')}),201);assert.equal(accepted.order.amountMinor,200000);
   assert.equal((await ctx.db.prepare('SELECT sum(amount_minor) n FROM billing_order_allocations WHERE market_id=? AND order_id=?').bind(id,o.id).first()).n,200000);
  });

  await t.test('linked commitment/follow-up references and UUIDs cannot be duplicated',async()=>{
   // A real follow-up row exercises the SQL order projection, not a stubbed list.
   const target=await market(),source=await market(),data=quoteFixture(),doc=randomUUID();
   await read(await call('/documents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:doc,data})}),201);
   const oid=randomUUID(),link={orderId:oid,marketId:target,reference:'BC-LINKED',date:'2026-12-03',amountMinor:900000,kind:'order',files:[],projectId:'',project:'',marketReference:'FICTIF'};
   await ctx.db.prepare('INSERT INTO billing_document_followup VALUES(?,1,NULL,?,?,?)').bind(doc,JSON.stringify(link),new Date().toISOString(),users[0]).run();
   await read(await submit(target,order(' bc-linked ')),409);await read(await submit(target,order('DIFFERENT',{id:oid})),409);
   assert.equal((await snapshot(source)).market.version,1);
  });

  await t.test('zero and unknown amounts differ, forged fields/non-PDF/limits do not write',async()=>{
   const id=await market();assert.equal((await read(await submit(id,order('ZERO',{amountMinor:0})),201)).order.amountMinor,0);assert.equal((await read(await submit(id,order('UNKNOWN',{amountMinor:null})),201)).order.amountMinor,null);
   const before=await snapshot(id);
   for(const bad of [{amountMinor:-1},{amountMinor:1.5},{reference:''},{date:'2026-02-30'},{documentId:randomUUID()},{archived:true},{serviceCode:'bad\nvalue'}])await read(await submit(id,order('BAD',bad)),400);
   await read(await submit(id,order('PNG'),{file:new File([new Uint8Array([137,80,78,71,13,10,26,10])],'image.png')}),415);
   await read(await submit(id,order('LARGE'),{file:new File([Buffer.alloc(5*1024*1024+1)],'large.pdf')}),413);
   assert.deepEqual(await snapshot(id),before);
  });

  await t.test('existing market PNG reads remain unchanged; cross-market and corrupt bytes reject',async()=>{
   const id=await market(),did=randomUUID(),content=Buffer.from([137,80,78,71,13,10,26,10]),sha=createHash('sha256').update(content).digest('hex');
   await ctx.db.prepare('INSERT INTO market_documents VALUES(?,?,?,?,?,?,?,?,?,?)').bind(did,id,'old.png','order','image/png',content.length,sha,new Date().toISOString(),users[0],'').run();
   await ctx.db.prepare('INSERT INTO market_document_chunks VALUES(?,0,?)').bind(did,content.toString('base64')).run();
   assert.equal((await download(id,did)).status,200,'Existing facturier market-file reads remain available');
   const data=JSON.parse((await snapshot(id)).market.payload);data.orders=[{...order('OLD-PNG'),documentId:did,archived:false}];
   await ctx.db.prepare('UPDATE markets SET payload=?,version=version+1 WHERE id=?').bind(JSON.stringify(data),id).run();
   const r=await download(id,did);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await r.arrayBuffer()),content);
   await read(await download(nativeMarket,did),404);
   await ctx.db.prepare("UPDATE market_document_chunks SET data='AAAA' WHERE document_id=?").bind(did).run();await read(await download(id,did),503);
  });

  await t.test('facturier account uses scoped creation without any access mutation',async()=>{
   await ctx.setPortal(JSON.stringify({auth:{accounts:{...ctx.accounts,[users[1]]:{...ctx.accounts[users[1]],access:{facturier:true}}},allowed:users}}));
   const commercial=await ctx.login(users[1]),id=await market(),o=order('COMMERCIAL');
   const originalAccess=(await ctx.db.prepare("SELECT payload FROM app_portal_workspace WHERE id='shared'").first()).payload;
   const oldRead=()=>ctx.worker.dispatchFetch('https://local/budgets/markets/'+id,{headers:{Cookie:commercial.cookie,Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1'}});
   assert.equal((await oldRead()).status,200,'The deployed legacy runtime already permits facturier market reads');
   const created=await read(await submit(id,o,{file:new File([pdf],'commercial.pdf'),headers:{Cookie:commercial.cookie}}),201);
   assert.equal((await download(id,created.order.documentId,{Cookie:commercial.cookie})).status,200);
   assert.equal((await oldRead()).status,200);
   assert.equal((await ctx.db.prepare("SELECT payload FROM app_portal_workspace WHERE id='shared'").first()).payload,originalAccess);
  });
  assert.equal((await ctx.db.prepare('SELECT count(*) n FROM billing_market_order_writes').first()).n,0,'Transaction guards never persist after success or failure');
 }finally{await ctx.worker.dispose();}
});
