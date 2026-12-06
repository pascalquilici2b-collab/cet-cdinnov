import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {testEnvironment,users} from '../marches/test.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {paymentFixtureTools,invoiceFixture} from './billing-payments-fixture.mjs';
import {seedBusinessDocument} from './business-migration.mjs';

await test('affecter un code affaire existant depuis une facture : recherche FR et transaction commune',async t=>{
 const ctx=await testEnvironment({outboundService:()=>{throw new Error('Aucun réseau autorisé');}});
 try{
  await migrateBilling(ctx.db);const admin=await ctx.login(users[0]),staff=await ctx.login(users[1]),tools=await paymentFixtureTools(ctx,admin.cookie);
  const headers={Cookie:admin.cookie,Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1','Content-Type':'application/json'};
  const call=(path,method='GET',body,extra={})=>ctx.worker.dispatchFetch('https://preview.test/api/v1/billing'+path,{method,headers:{...headers,...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const read=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json();};
  const assignment=(key,q='',limit=20,offset=0)=>call('/business-code-assignment?'+new URLSearchParams({key,q,limit:String(limit),offset:String(offset)}));
  const attach=(view,option,id=randomUUID())=>{const body={id,codeRevision:option.revision,invoices:[{key:view.invoice.key,revision:view.invoice.revision}]};return {body,send:()=>call('/business-codes/'+encodeURIComponent(option.id)+'/invoices','POST',body)};};
  const draft=await tools.create(invoiceFixture('Brouillon fictif pour CA'),false),issued=await tools.create(invoiceFixture('Facture émise fictive pour CA')),quote=await tools.quoteCreate(undefined,false),trash=await tools.create(invoiceFixture('Brouillon archivé fictif'),false);
  await read(await tools.call('/documents/'+trash.id,'DELETE',undefined,{'If-Match':String(trash.version)}));
  const coded=invoiceFixture('Facture déjà codée');coded.references.businessCode='CA-ANTERIEUR';const existing=await tools.create(coded,false);
  const portal=JSON.parse((await ctx.db.prepare("SELECT payload FROM app_portal_workspace WHERE id='shared'").first()).payload);
  portal.codesAffaires=[{id:'ca-old',code1:22,code2:8,label:'Ancien accompagnement'},{id:'ca-new',code1:27,code2:2,label:'ÉTUDE européenne de marché'},{id:'ca-mid',code1:26,code2:100,label:'Dossier administratif fictif'},
   {id:'ca-second',code2:999,label:'Seconde composante seule'},{id:'ca-first',code1:26,label:'Première composante seule'},{id:'ca-no-code',label:'Nom sans composante'},
   {id:'ca-duplicate',code1:31,code2:1,label:'Identifiant ambigu A'},{id:'ca-duplicate',code1:30,code2:1,label:'Identifiant ambigu B'},
   {id:'ca-legacy',code1:24,code2:4,nom:'Nom hérité consultable'},{id:'ca-literal',code1:25,code2:1,label:'Dossier % _ littéral'}];
  portal.factures=[{id:'archive-old',number:'HIST-ARCHIVE-FICTIVE',dateFacture:'1991-01-02',client:'Client fictif ancien',ht:321.45,pdfSource:'PDF_SOURCE_PRIVEE'},
   {id:'mirror',nativeDocumentId:issued.id,number:issued.issuance.number},{id:'archive-coded',code:'26999',number:'HIST-DEJA-CODEE'},
   ...Array.from({length:35},(_,i)=>({id:'recent-'+i,number:'HIST-RECENT-'+i,dateFacture:'2026-11-20',client:'Client fictif récent'}))];
  await seedBusinessDocument(ctx.db,'portal',portal,20);
  await t.test('autorisation, paramètres bornés et lecture sans écriture/PDF',async()=>{
   const before=await ctx.db.prepare("SELECT (SELECT count(*) FROM billing_documents) docs,(SELECT count(*) FROM billing_document_versions) versions,(SELECT count(*) FROM billing_business_code_associations) links").first();
   for(const [Cookie,status] of [['',401],[staff.cookie,403]])await read(await call('/business-code-assignment?key=native:'+draft.id,'GET',undefined,{Cookie}),status);
   for(const query of ['key=bad','key=native:invalid','key=imported:archive-old&limit=101','key=imported:archive-old&offset=-1','key=imported:archive-old&key=imported:recent-1','key=imported:archive-old&unknown=1','key=imported:archive-old&q='+encodeURIComponent('x'.repeat(201))])await read(await call('/business-code-assignment?'+query),400);
   await read(await call('/business-code-assignment?key=native:'+draft.id,'POST',{}),405);
   for(const key of ['native:'+quote.id,'native:'+trash.id,'native:'+randomUUID(),'imported:mirror'])await read(await assignment(key),409);
   const coded=await read(await assignment('native:'+existing.id));assert.equal(coded.invoice.canAttach,false);assert.equal(coded.invoice.businessCode,'CA-ANTERIEUR');assert.deepEqual(coded.codes,[]);
   assert.deepEqual(await ctx.db.prepare("SELECT (SELECT count(*) FROM billing_documents) docs,(SELECT count(*) FROM billing_document_versions) versions,(SELECT count(*) FROM billing_business_code_associations) links").first(),before);
  });
  await t.test('nom exact FR, code compact/espacé, ordre numérique décroissant et pagination du catalogue',async()=>{
   const full=await read(await assignment('native:'+draft.id));assert.equal(full.invoice.canAttach,true);assert.equal(full.total,7);assert.deepEqual(full.codes.map(c=>c.id),['ca-new','ca-mid','ca-first','ca-literal','ca-legacy','ca-old','ca-second']);assert.equal(full.codes.some(c=>c.id==='ca-no-code'||c.id==='ca-duplicate'),false);
   for(const query of ['ÉTUDE','étude','etude','europeenne']){const result=await read(await assignment('native:'+draft.id,query));assert.deepEqual(result.codes.map(c=>c.id),['ca-new']);assert.equal(result.codes[0].label,'ÉTUDE européenne de marché');}
   for(const query of ['26100','26 100'])assert.deepEqual((await read(await assignment('native:'+draft.id,query))).codes.map(c=>c.id),['ca-mid']);
   assert.deepEqual((await read(await assignment('native:'+draft.id,'nom herite'))).codes.map(c=>c.id),['ca-legacy']);assert.deepEqual((await read(await assignment('native:'+draft.id,'% _'))).codes.map(c=>c.id),['ca-literal']);
   const page1=await read(await assignment('native:'+draft.id,'',2)),page2=await read(await assignment('native:'+draft.id,'',2,2));assert.equal(page1.total,page2.total);assert.deepEqual([...page1.codes,...page2.codes].map(c=>c.id),full.codes.slice(0,4).map(c=>c.id));
   const current=await read(await call('/business-codes/ca-new/invoices'));assert.equal(full.codes[0].revision,current.code.revision);
   assert.deepEqual(Object.keys(full.codes[0]).sort(),['code','id','label','revision']);assert.doesNotMatch(JSON.stringify(full),/PDF_SOURCE_PRIVEE|pdfSource|montantHT|data_json/);
  });
  await t.test('la facture ancienne ciblée est trouvée directement, hors de la première page récente',async()=>{
   const recent=await read(await call('/business-codes/invoice-candidates?limit=10'));assert.equal(recent.items.some(i=>i.key==='imported:archive-old'),false);
   const old=await read(await assignment('imported:archive-old','ancien'));assert.equal(old.invoice.key,'imported:archive-old');assert.equal(old.invoice.number,'HIST-ARCHIVE-FICTIVE');assert.equal(old.invoice.amountMinor,'32145');assert.equal(old.invoice.canAttach,true);assert.equal(old.codes[0].id,'ca-old');
  });
  await t.test('un seul rattachement réutilise le lot atomique pour brouillon, émise et import ; replay stable',async()=>{
   const nativeBefore=await ctx.db.prepare('SELECT * FROM billing_documents WHERE id=?').bind(issued.id).first(),importsBefore=(await ctx.db.prepare('SELECT * FROM portal_invoices ORDER BY record_key').all()).results;
   for(const key of ['native:'+draft.id,'native:'+issued.id,'imported:archive-old']){
    const view=await read(await assignment(key,'etude')),request=attach(view,view.codes[0]);const result=await read(await request.send(),201);assert.equal(result.attached.length,1);assert.equal(result.attached[0].key,key);assert.deepEqual(await read(await request.send()),result);
    assert.equal((await read(await assignment(key))).invoice.canAttach,false);
   }
   const updated=await read(await tools.call('/documents/'+draft.id));assert.equal(updated.version,draft.version+1);assert.equal(updated.data.references.businessCode,'27 2');
   assert.deepEqual(await ctx.db.prepare('SELECT * FROM billing_documents WHERE id=?').bind(issued.id).first(),nativeBefore);assert.deepEqual((await ctx.db.prepare('SELECT * FROM portal_invoices ORDER BY record_key').all()).results,importsBefore);
  });
  await t.test('une édition après lecture invalide la révision, puis une lecture fraîche permet le choix',async()=>{
   const fresh=await tools.create(invoiceFixture('Autre brouillon fictif'),false),before=await read(await assignment('native:'+fresh.id,'administratif')),request=attach(before,before.codes[0]);
   const edited=await read(await tools.call('/documents/'+fresh.id,'PUT',{data:{...fresh.data,title:'Objet corrigé par utilisateur'}},{'If-Match':String(fresh.version)}));
   await read(await request.send(),409);assert.equal((await read(await tools.call('/documents/'+fresh.id))).data.references.businessCode,'');
   const after=await read(await assignment('native:'+fresh.id,'administratif'));assert.notEqual(after.invoice.revision,before.invoice.revision);const result=await read(await attach(after,after.codes[0]).send(),201);assert.equal(result.attached[0].version,edited.version+1);
  });
 }finally{await ctx.worker.dispose();}
});
