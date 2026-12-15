import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {testEnvironment,users} from '../marches/test.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {billingIssuanceSchema} from './billing-issuance-schema.mjs';
import {billingNumberSQL} from './billing-monthly-number-schema.mjs';
import {billingCreditSchema} from './billing-credit-schema.mjs';
import {invoiceFixture,paymentFixtureTools} from './billing-payments-fixture.mjs';
import {calculateBilling,newLine,normalizeDraft} from './billing-domain.ts';
import {creditContext,saveCredit} from './billing-credits.ts';
import {reserveIssuance,claimIssuanceJob,failIssuanceJob,completeIssuanceJob} from './billing-issuance.ts';

const actor='credit-test@example.invalid';
const ref=doc=>({invoiceId:doc.id,invoiceVersion:doc.version,invoiceNumber:doc.issuance?.number||'UNKNOWN',invoiceDate:doc.data.issueDate,reason:'Rectification de test'});
const line=(original,unitPrice)=>({...original,quantity:'1',unitPrice,discountPercent:'0',unitCode:'C62'});
const credit=(doc,lines=doc.data.lines)=>normalizeDraft({...doc.data,schemaVersion:3,creditNote:ref(doc),lines});
const request=(original,amount)=>({reason:'Réduction',issueDate:original.data.issueDate,lines:[{id:original.data.lines[0].id,netMinor:amount}]});

test('Les réservations SQL d’avoirs partagent le compteur de factures et protègent le solde de chaque facture',async t=>{
 const ctx=await testEnvironment({outboundService:()=>{throw Error('Services externes exclus');}});
 const db=ctx.db;
 try{
  await migrateBilling(db);
  const api=await paymentFixtureTools(ctx,(await ctx.login(users[0])).cookie);
  const seriesId=(await db.prepare("SELECT id FROM billing_number_series WHERE kind='invoice'").first()).id;
  const counter=async()=>(await db.prepare('SELECT next_value FROM billing_number_series WHERE id=?').bind(seriesId).first()).next_value;
  const createRaw=async(data,totals=calculateBilling(data))=>{
   const id=randomUUID();
   await db.prepare(`INSERT INTO billing_documents(id,kind,status,version,data_json,totals_json,issues_json,create_hash,created_at,updated_at,created_by,updated_by)
    VALUES(?,'invoice','draft',1,?,?,'[]','test',datetime('now'),datetime('now'),?,?)`).bind(id,JSON.stringify(data),JSON.stringify(totals),actor,actor).run();
   return id;
  };
  // Independently of API preflight, exercise the very statement which consumes a number.
  const reserveRaw=(id,snapshot=null)=>db.prepare(`INSERT INTO billing_issuances(id,document_id,document_version,series_id,issuer_siren,sequence_value,number,issue_date,source_json,snapshot_json,totals_json,snapshot_sha256,created_at,created_by)
   SELECT ?,d.id,d.version,s.id,s.issuer_siren,s.next_value,${billingNumberSQL("json_extract(d.data_json,'$.issueDate')")},json_extract(d.data_json,'$.issueDate'),
    d.data_json,coalesce(?,d.data_json),d.totals_json,?,datetime('now'),? FROM billing_documents d,billing_number_series s WHERE d.id=? AND s.id=? RETURNING id,number`)
   .bind(randomUUID(),snapshot&&JSON.stringify(snapshot),'0'.repeat(64),actor,id,seriesId).first();
  const trash=id=>db.prepare("INSERT INTO billing_document_trash SELECT id,version,datetime('now'),? FROM billing_documents WHERE id=?").bind(actor,id).run();
  const restore=id=>db.prepare('DELETE FROM billing_document_trash WHERE document_id=?').bind(id).run();
  const rectify=(id,other)=>db.prepare("INSERT INTO billing_invoice_rectifications VALUES(?,?,1,datetime('now'),?)").bind(id,other,actor).run();

  await t.test('La migration remplace le blocage historique en une transaction ou le laisse en place',async()=>{
   const original=await api.create(),draft=await createRaw(credit(original)),before=await counter();
   const blocker=billingIssuanceSchema.find(sql=>sql.includes('billing_credit_unavailable_guard'));
   await db.batch([db.prepare('DROP TRIGGER billing_credit_issuance_guard'),db.prepare(blocker)]);
   const migrate=(...extra)=>db.batch([...billingCreditSchema,...extra].map(sql=>db.prepare(sql)));
   await assert.rejects(()=>migrate('INSERT INTO missing_credit_migration_table VALUES(1)'),/missing_credit_migration_table/);
   await assert.rejects(()=>reserveRaw(draft),/BILLING_CREDIT_UNAVAILABLE/);
   assert.equal(await counter(),before);
   await migrate();
   await reserveRaw(draft);
   assert.equal(await counter(),before+1);
  });
  await t.test('Références obligatoires et lien immuable, y compris au moment de la réservation',async()=>{
   const doc=await api.create(),another=await api.create(),pending=await api.create(invoiceFixture(),false);
   const issuance=await reserveRaw(pending.id);
   const before=await counter();
   for(const patch of [{invoiceId:randomUUID()},{invoiceNumber:'FORGED'},{invoiceDate:'2020-01-02'},{invoiceVersion:2}]){
    const d=credit(doc);Object.assign(d.creditNote,patch);
    await assert.rejects(()=>createRaw(d),/BILLING_CREDIT_SOURCE/);
   }
   await assert.rejects(()=>createRaw(credit({...pending,issuance})),/BILLING_CREDIT_SOURCE/);
   await assert.rejects(()=>createRaw({...credit(doc),issueDate:'2019-12-31'}),/BILLING_CREDIT_SOURCE/);
   await assert.rejects(()=>createRaw({...credit(doc),buyer:{...doc.data.buyer,name:'Autre client'}}),/BILLING_CREDIT_SOURCE/);
   await trash(another.id);await assert.rejects(()=>createRaw(credit(another)),/BILLING_CREDIT_SOURCE/);await restore(another.id);
   const id=await createRaw(credit(doc));
   for(const data of [doc.data,credit(another)]){
    await assert.rejects(()=>db.prepare('UPDATE billing_documents SET version=version+1,data_json=? WHERE id=?').bind(JSON.stringify(data),id).run(),/BILLING_CREDIT_SOURCE/);
    await assert.rejects(()=>reserveRaw(id,data),/BILLING_CREDIT_INVALID/);
   }
   const noReason=credit(doc);noReason.creditNote.reason=' ';
   const badId=await createRaw(noReason);
   await assert.rejects(()=>reserveRaw(badId),/BILLING_CREDIT_INVALID/);
   assert.equal(await counter(),before);
  });
  await t.test('Deux réservations concurrentes, échec et reprise sur le même numéro, aucun paiement sur l’avoir',async()=>{
   const doc=await api.create(),before=await counter(),original=await db.prepare('SELECT * FROM billing_issuances WHERE document_id=?').bind(doc.id).first();
   const ids=[randomUUID(),randomUUID()];
   for(const id of ids)await saveCredit(db,doc.id,id,doc.version,true,request(doc,'150000'),actor);
   const both=await Promise.allSettled(ids.map(id=>reserveRaw(id)));
   assert.equal(both.filter(r=>r.status==='fulfilled').length,1,both.map(r=>String(r.reason)).join(', '));
   const failure=both.findIndex(r=>r.status==='rejected');
   assert.match(String(both[failure].reason),/BILLING_CREDIT_CAPACITY/);
   const reserved=both[1-failure].value,documentId=ids[1-failure];
   const lease=randomUUID();
   assert.ok(await claimIssuanceJob(db,reserved.id,lease,actor));
   assert.ok(await failIssuanceJob(db,reserved.id,lease,'render',actor));
   await assert.rejects(()=>reserveRaw(ids[failure]),/BILLING_CREDIT_CAPACITY/);
   assert.equal((await creditContext(db,doc.id)).ledger.reservedMinor,'180000');
   const replay=await reserveIssuance(db,{id:reserved.id,documentId,documentVersion:1,seriesId},actor);
   const retry=randomUUID();
   assert.ok(await claimIssuanceJob(db,reserved.id,retry,actor));
   const sha256='0'.repeat(64);
   assert.ok(await completeIssuanceJob(db,reserved.id,retry,{schemaVersion:1,envelopeSha256:replay.envelopeSha256,profile:'invoice-pdf',generatorVersion:'test',artifacts:[{kind:'pdf',key:`billing/${reserved.id}/pdf/${sha256}`,size:3,sha256,contentType:'application/pdf'}]},actor));
   assert.equal(await counter(),before+1);
   const {ledger}=await creditContext(db,doc.id);
   assert.equal(ledger.creditedMinor,'180000');assert.equal(ledger.reservedMinor,'0');assert.equal(ledger.availableMinor,'90000');
   await assert.rejects(()=>db.prepare("INSERT INTO billing_payment_accounts VALUES(?,0,0,0,0,datetime('now'),?)").bind(documentId,actor).run(),/BILLING_PAYMENT_CONFLICT/);
   await assert.rejects(()=>db.prepare(`INSERT INTO billing_payment_operations(id,document_id,document_version,expected_version,kind,target_id,amount_minor,occurred_on,method,reference,note,reason,correction_date,request_hash,recorded_at,recorded_by)
    VALUES(?,?,1,0,'receipt',NULL,100,'2020-01-11','cash','','','','2020-01-11','test',datetime('now'),?)`).bind(randomUUID(),documentId,actor).run(),/BILLING_PAYMENT_CONFLICT/);
   await assert.rejects(()=>trash(doc.id),/BILLING_TRASH_CONFLICT/);
   await assert.rejects(()=>trash(documentId),/BILLING_TRASH_CONFLICT/);
   await assert.rejects(()=>createRaw(credit({id:documentId,version:1,data:credit(doc),issuance:reserved})),/BILLING_CREDIT_SOURCE/);
   await saveCredit(db,doc.id,ids[failure],1,false,request(doc,'75000'),actor);
   await reserveIssuance(db,{id:randomUUID(),documentId:ids[failure],documentVersion:2,seriesId},actor);
   assert.equal(await counter(),before+2);
   assert.equal((await creditContext(db,doc.id)).ledger.availableMinor,'0');
   await db.batch(billingCreditSchema.map(sql=>db.prepare(sql)));
   assert.deepEqual(await db.prepare('SELECT * FROM billing_issuances WHERE document_id=?').bind(doc.id).first(),original);
   assert.equal(await counter(),before+2);
  });
  await t.test('Lignes, groupes de TVA et montants positifs, sans compenser un dépassement par une autre ligne',async()=>{
   const d=invoiceFixture();
   d.lines.push({...newLine(),description:'Taux réduit',quantity:'2',unitPrice:'500',discountPercent:'10',vatRate:'5,50'});
   d.lines.push({...newLine(),description:'Autre ligne au taux normal',quantity:'2',unitPrice:'100'});
   d.references.additionalReferences=[{label:'N° OTP',value:'EXAMPLE'}];
   const origin=await api.create(d),[a,b,c]=origin.data.lines;
   const before=await counter();
   const first=await createRaw(credit(origin,[line(a,'2000.00'),line(b,'300.00')]));
   await reserveRaw(first);
   for(const bad of [
     credit(origin,[line(a,'251.00')]),credit(origin,[line(b,'600.01')]),credit(origin,[{...line(c,'1.00'),vatRate:'5,50'}]),
     credit(origin,[{...line(c,'1.00'),id:randomUUID()}]),credit(origin,[line(c,'0.00')])
   ]){
    const id=await createRaw(bad);await assert.rejects(()=>reserveRaw(id),/BILLING_CREDIT_(CAPACITY|INVALID)/);
   }
   const forged=credit(origin,[line(a,'100.00'),line(c,'100.00')]);
   for(const change of [totals=>totals.lines[0].netMinor='-2',totals=>totals.grossMinor='1',totals=>totals.taxes[0].baseMinor='10000',
    totals=>totals.taxes[0].rate='5.5',totals=>{totals.taxes[0].taxMinor=totals.taxMinor='0';totals.grossMinor=totals.netMinor;},
    totals=>totals.lines[1].id=a.id]){
    const totals=calculateBilling(forged);change(totals);
    const id=await createRaw(forged,totals);await assert.rejects(()=>reserveRaw(id),/BILLING_CREDIT_(CAPACITY|INVALID)/);
   }
   assert.equal(await counter(),before+1);
   const rest=await createRaw(credit(origin,[line(c,'200.00'),line(b,'600.00'),line(a,'250.00')]));
   await reserveRaw(rest);assert.equal((await creditContext(db,origin.id)).ledger.availableMinor,'0');
  });
  await t.test('Un centime de TVA orphelin interdit la réservation sans consommer le compteur',async()=>{
   const d=invoiceFixture();d.lines[0].unitPrice='0.01';
   const doc=await api.create(d),before=await counter();
   const part=await createRaw(credit(doc,[line(doc.data.lines[0],'0.01')]));
   await assert.rejects(()=>reserveRaw(part),/BILLING_CREDIT_CAPACITY/);
   assert.equal(await counter(),before);
   const full=await createRaw(credit(doc));await reserveRaw(full);
   assert.equal((await creditContext(db,doc.id)).ledger.availableMinor,'0');
  });
  await t.test('Rectification et avoir incompatibles, y compris lors de la restauration de brouillons',async()=>{
   const origin=await api.create(),replacement=await api.create(invoiceFixture(),false),draft=await createRaw(credit(origin));
   await assert.rejects(()=>rectify(origin.id,replacement.id),/BILLING_RECTIFICATION_CONFLICT/);
   await trash(draft);await rectify(origin.id,replacement.id);
   await assert.rejects(()=>createRaw(credit(origin)),/BILLING_CREDIT_SOURCE/);
   await assert.rejects(()=>restore(draft),/BILLING_TRASH_CONFLICT/);
   await trash(replacement.id);await restore(draft);
   await assert.rejects(()=>restore(replacement.id),/BILLING_RECTIFICATION_CONFLICT/);
   await reserveRaw(draft);
   await assert.rejects(()=>restore(replacement.id),/BILLING_RECTIFICATION_CONFLICT/);
  });
  await t.test('La chronologie des factures vaut aussi pour un avoir de 200 lignes',async()=>{
   const d=invoiceFixture();
   d.lines=Array.from({length:200},(_,i)=>({...d.lines[0],id:randomUUID(),description:'Jour '+i,vatRate:((i+1)/100).toFixed(2)}));
   const doc=await api.create(d),id=randomUUID(),lines=doc.totals.lines.map(({id,netMinor})=>({id,netMinor}));
   await saveCredit(db,doc.id,id,doc.version,true,{reason:'Annulation totale',issueDate:doc.data.issueDate,lines},actor);
   const newer=invoiceFixture();newer.issueDate='2020-01-03';
   await api.create(newer);
   const before=await counter();
   await assert.rejects(()=>reserveRaw(id),/BILLING_RESERVATION_CONFLICT/);
   assert.equal(await counter(),before);
   await saveCredit(db,doc.id,id,1,false,{reason:'Annulation totale',issueDate:newer.issueDate,lines},actor);
   await reserveIssuance(db,{documentVersion:2,seriesId,documentId:id,id:randomUUID()},actor);
   assert.equal(await counter(),before+1);
   assert.equal((await creditContext(db,doc.id)).ledger.availableMinor,'0');
  });
 }finally{await ctx.worker.dispose();}
});
