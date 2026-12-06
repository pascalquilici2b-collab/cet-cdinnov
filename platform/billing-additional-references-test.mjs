import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {test} from 'node:test';
import {blankDraft,normalizeDraft,inspectDocumentReadiness,calculateBilling,additionalReferenceLimits} from './billing-domain.ts';
import {testEnvironment,users} from '../marches/test.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {billingMonthlyNumberSchema,billingNumberSQL} from './billing-monthly-number-schema.mjs';
import {invoiceFixture,paymentFixtureTools} from './billing-payments-fixture.mjs';
import {samplePDF,quoteFixture} from './billing-quote-fixture.mjs';
import {billingCanonicalJSON} from './billing-issuance.ts';
import {referencesForProject,referencesFromEngagement} from './billing-reference-selection.ts';

const references=()=>[{label:'N° de Chrono',value:'CHRONO-FICTIF-2026-04'},{label:'N° OTP',value:'OTP-FICTIF-007'},{label:'Référence libre',value:'Lot fictif <A> & B'}];
const invoice=()=>{const d=invoiceFixture('Facture fictive avec références');d.references.additionalReferences=references();return d;};

test('références optionnelles : forme ancienne inchangée, ordre/doublons/NFC et calculs conservés',()=>{
 assert.deepEqual(additionalReferenceLimits,{count:20,label:80,value:300});
 for(const kind of ['invoice','quote']){
  const legacy=blankDraft(kind,'2026-11-02'),before=JSON.stringify(legacy),normalized=normalizeDraft(legacy);
  assert.equal(Object.hasOwn(normalized.references,'additionalReferences'),false);assert.equal(JSON.stringify(legacy),before);assert.deepEqual(normalized,legacy);assert.equal(JSON.stringify(normalizeDraft(normalized)),JSON.stringify(normalized));
 }
 const d=invoice(),before=JSON.stringify(d),normalized=normalizeDraft(d);assert.deepEqual(normalized.references.additionalReferences,references());assert.equal(JSON.stringify(d),before);
 const repeated=[...references(),{label:'Re\u0301fe\u0301rence libre',value:'Valeur conserve\u0301e  '},{label:'N° OTP',value:'Second OTP fictif'}];
 assert.deepEqual(normalizeDraft({...d,references:{...d.references,additionalReferences:repeated}}).references.additionalReferences.slice(-2),[{label:'Référence libre',value:'Valeur conservée  '},{label:'N° OTP',value:'Second OTP fictif'}]);
 const legacy=structuredClone(d);delete legacy.references.additionalReferences;assert.deepEqual(calculateBilling(d),calculateBilling(legacy));
 assert.equal(createHash('sha256').update(billingCanonicalJSON(d)).digest('hex'),createHash('sha256').update(billingCanonicalJSON(normalized)).digest('hex'));
 const copy=normalizeDraft(structuredClone(d));copy.references.additionalReferences[0].value='Modification de copie';assert.notEqual(copy.references.additionalReferences[0].value,d.references.additionalReferences[0].value);
 assert.deepEqual(referencesForProject(d.references).additionalReferences,references());
 assert.deepEqual(referencesFromEngagement(d.references,{marketId:'market',marketReference:'M-FICTIF',projectId:'',project:'',kind:'signed_quote',orderId:'',reference:'',serviceCode:'SVC-FICTIF',engagement:'ENG-FICTIF',otherReference:'Autre standard',files:[],date:'2026-11-02',amountMinor:null}).additionalReferences,references());
});

test('limites et texte mono-ligne appliqués avant stockage ; demi-paires gardées en brouillon avec chemins précis',()=>{
 const d=invoice(),normalize=value=>normalizeDraft({...d,references:{...d.references,additionalReferences:value}});
 assert.equal(normalize(Array.from({length:20},()=>({label:'L'.repeat(80),value:'V'.repeat(300)}))).references.additionalReferences.length,20);
 for(const value of [null,{},'OTP',Array.from({length:21},()=>({label:'A',value:'B'})),[null],[{}],[{label:'A',value:1}],[{label:'L'.repeat(81),value:'V'}],[{label:'L',value:'V'.repeat(301)}],[{label:'L',value:'V',extra:'interdit'}]])assert.throws(()=>normalize(value));
 for(const char of ['\n','\r','\t','\0','\u0081','\u0085','\u2028','\u2029'])for(const field of ['label','value'])assert.throws(()=>normalize([{label:'Texte',value:'Valeur',[field]:'Avant'+char+'Après'}]));
 const partial=normalize([{label:'N° OTP',value:''},{label:'',value:'Valeur fictive'},{label:'  ',value:'  '}]),issues=inspectDocumentReadiness(partial).filter(i=>i.path.startsWith('references.additionalReferences.'));
 assert.deepEqual(issues.map(i=>i.path),['references.additionalReferences.0.value','references.additionalReferences.1.label']);
 assert.deepEqual(inspectDocumentReadiness(normalize([{label:'',value:''}])).filter(i=>i.path.startsWith('references.additionalReferences.')),[]);
});

await test('vrai Worker : références dans sauvegarde, anciens clients, PDF, régularisation et rectification',async t=>{
 const calls=[],pdf=samplePDF();
 const ctx=await testEnvironment({bindings:{BILLING_PDF_SERVICE_URL:'https://pdf-fixture.example.test',BILLING_PDF_SERVICE_KEY:'synthetic-local-key-'.repeat(3)},outboundService:async request=>{
  assert.equal(new URL(request.url).hostname,'pdf-fixture.example.test','aucun réseau externe');
  calls.push({path:new URL(request.url).pathname,body:await request.json()});return new Response(pdf,{headers:{'Content-Type':'application/pdf'}});
 }});
 try{
  await migrateBilling(ctx.db);const admin=await ctx.login(users[0]),tools=await paymentFixtureTools(ctx,admin.cookie);
  const call=(path,method='GET',body,version)=>tools.call(path,method,body,version===undefined?{}:{'If-Match':String(version)});
  const read=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json();};
  const saved=async(id)=>read(await call('/documents/'+id));
  let doc=await tools.create(invoice(),false);
  await t.test('création/relecture/liste/historique exacts et rejouabilité sans réécriture des anciens documents',async()=>{
   assert.deepEqual(doc.data.references.additionalReferences,references());assert.deepEqual((await saved(doc.id)).data.references.additionalReferences,references());
   const replay=await read(await call('/documents','POST',{id:doc.id,data:doc.data}));assert.equal(replay.version,doc.version);
   const list=await read(await call('/documents?kind=invoice'));assert.deepEqual(list.documents.find(d=>d.id===doc.id).data.references.additionalReferences,references());
   const old=invoiceFixture('Ancienne facture sans nouvelle référence'),created=await tools.create(old,false),row=await ctx.db.prepare('SELECT data_json FROM billing_documents WHERE id=?').bind(created.id).first();
   await saved(created.id);assert.equal((await ctx.db.prepare('SELECT data_json FROM billing_documents WHERE id=?').bind(created.id).first()).data_json,row.data_json);
   assert.equal(Object.hasOwn((await saved(created.id)).data.references,'additionalReferences'),false);
  });
  await t.test('PUT ancien préserve la liste, liste vide efface ; conflits et mauvaises entrées ne changent rien',async()=>{
   const old=structuredClone(doc.data);delete old.references.additionalReferences;old.title='Titre modifié depuis un ancien client';
   doc=await read(await call('/documents/'+doc.id,'PUT',{data:old},doc.version));assert.deepEqual(doc.data.references.additionalReferences,references());
   const version=doc.version;await read(await call('/documents/'+doc.id,'PUT',{data:{...doc.data,references:{...doc.data.references,additionalReferences:[]}}},version-1),409);
   const invalid={...doc.data,references:{...doc.data.references,additionalReferences:[{label:'N° OTP',value:'A\nB'}]}};await read(await call('/documents/'+doc.id,'PUT',{data:invalid},version),400);
   assert.equal((await saved(doc.id)).version,version);
   const originalHistory=await ctx.db.prepare('SELECT data_json FROM billing_document_versions WHERE document_id=? AND version=1').bind(doc.id).first();assert.deepEqual(JSON.parse(originalHistory.data_json).references.additionalReferences,references());
   doc=await read(await call('/documents/'+doc.id,'PUT',{data:{...doc.data,references:{...doc.data.references,additionalReferences:[]}}},version));assert.deepEqual(doc.data.references.additionalReferences,[]);
   doc=await read(await call('/documents/'+doc.id,'PUT',{data:{...doc.data,references:{...doc.data.references,additionalReferences:references()}}},doc.version));
  });
  await t.test('aperçus GET/POST transmettent exactement les références sans modifier le brouillon',async()=>{
   const before=await ctx.db.prepare('SELECT * FROM billing_documents WHERE id=?').bind(doc.id).first();
   let response=await call('/documents/'+doc.id+'/preview.pdf','GET',undefined,doc.version);assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),pdf);assert.deepEqual(calls.at(-1).body.document.references.additionalReferences,references());
   const old=structuredClone(doc.data);delete old.references.additionalReferences;
   response=await call('/preview.pdf','POST',{documentId:doc.id,data:old});assert.equal(response.status,200);assert.deepEqual(calls.at(-1).body.document.references.additionalReferences,references());
   response=await call('/preview.pdf','POST',{documentId:doc.id,data:{...old,references:{...old.references,additionalReferences:[]}}});assert.equal(response.status,200);assert.deepEqual(calls.at(-1).body.document.references.additionalReferences,[]);
   assert.deepEqual(await ctx.db.prepare('SELECT * FROM billing_documents WHERE id=?').bind(doc.id).first(),before);
  });
  await t.test('régularisation ajoute la référence devis sans perdre les références libres ; une copie reste indépendante',async()=>{
   const defaultSeries=await ctx.db.prepare("SELECT id,issuer_siren FROM billing_number_series WHERE kind='invoice'").first();
   await ctx.db.prepare('INSERT INTO billing_default_series VALUES(?,?,?)').bind(defaultSeries.issuer_siren,'invoice',defaultSeries.id).run();
   await ctx.db.prepare('INSERT INTO billing_default_series VALUES(?,?,?)').bind(tools.series.issuerSiren,'quote',tools.series.id).run();
   const data=quoteFixture('Devis fictif de régularisation');data.buyer=structuredClone(doc.data.buyer);data.clientId=doc.data.clientId;
   let quote=await tools.quoteCreate(data,false);quote=await read(await call('/documents/'+quote.id+'/number','POST',{},quote.version));
   const originalQuote=await ctx.db.prepare('SELECT * FROM billing_documents WHERE id=?').bind(quote.id).first();
   // Reproduce an audited old draft reservation using the previous policy, then restore current guards.
   await ctx.db.batch(billingMonthlyNumberSchema.filter(sql=>/billing_draft_number_guard/.test(sql)).map(sql=>ctx.db.prepare(sql)));
   const date=doc.data.issueDate;
   await ctx.db.prepare(`INSERT INTO billing_draft_numbers SELECT d.id,s.id,s.issuer_siren,s.next_value,${billingNumberSQL('?')},?,?,? FROM billing_documents d JOIN billing_number_series s ON s.id=? WHERE d.id=?`).bind(date,date,date,new Date().toISOString(),users[0],defaultSeries.id,doc.id).run();
   await migrateBilling(ctx.db);doc=await saved(doc.id);assert.equal(doc.numberingReview,true);
   doc=await read(await call('/documents/'+doc.id+'/regularize-invoice','POST',{quoteId:quote.id,quoteVersion:quote.version},doc.version));
   assert.deepEqual(doc.data.references.additionalReferences,references());assert.equal(doc.data.references.quoteNumber,quote.reservedNumber.number);assert.equal(doc.sourceDocumentId,quote.id);
   const copied=await tools.create(structuredClone(doc.data),false);assert.deepEqual(copied.data.references.additionalReferences,references());
   const edited=structuredClone(copied.data);edited.references.additionalReferences[0].value='COPIE-FICTIVE';await read(await call('/documents/'+copied.id,'PUT',{data:edited},copied.version));assert.deepEqual((await saved(doc.id)).data.references.additionalReferences,references());
   assert.deepEqual(await ctx.db.prepare('SELECT * FROM billing_documents WHERE id=?').bind(quote.id).first(),originalQuote);
  });
  await t.test('émission figée et rectification conservent les références sans changer montants ni original',async()=>{
   const issued=await tools.create(invoice());const before=await ctx.db.prepare('SELECT * FROM billing_documents WHERE id=?').bind(issued.id).first();
   const snapshot=await ctx.db.prepare('SELECT snapshot_json FROM billing_issuances WHERE document_id=?').bind(issued.id).first();assert.deepEqual(JSON.parse(snapshot.snapshot_json).references.additionalReferences,references());
   await read(await call('/documents/'+issued.id,'PUT',{data:{...issued.data,references:{...issued.data.references,additionalReferences:[]}}},issued.version),409);
   const correction=await read(await call('/documents/'+issued.id+'/rectify','POST',{id:randomUUID(),notTransmitted:true},issued.version),201);
   assert.deepEqual(correction.data.references.additionalReferences,references());assert.deepEqual(correction.totals,{...issued.totals,lines:issued.totals.lines.map((l,i)=>({...l,id:correction.data.lines[i].id}))});assert.equal(correction.rectification.parentId,issued.id);
   assert.deepEqual(await ctx.db.prepare('SELECT * FROM billing_documents WHERE id=?').bind(issued.id).first(),before);
  });
 }finally{await ctx.worker.dispose();}
});
