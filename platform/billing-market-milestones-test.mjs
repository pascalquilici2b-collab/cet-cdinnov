import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {build} from 'esbuild';
import {emptyMarket,validateMarket,activationBlockers,marketTracking} from '../marches/domain.mjs';
import {testEnvironment,users} from '../marches/test.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {seedBusinessDocument} from './business-migration.mjs';
import {blankClient} from './billing-directory-domain.ts';

const bundle=await build({stdin:{contents:"export * from './platform/billing-market-prices';export * from './platform/billing-domain'",resolveDir:process.cwd()},bundle:true,format:'esm',write:false});
const {bpuLine,applicablePrices,clientMarkets,blankDraft,calculateBilling}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const price=(id,amountMinor,milestoneDate='')=>({id,label:'Livrable fictif '+id,profile:'',location:'',unit:'flat',amountMinor,milestoneDate,startDate:'',endDate:'',notes:'Facturation à l’acceptation du livrable',status:'proposed',source:{documentId:'',locator:'',note:''}});
const fixture=()=>({...emptyMarket(),title:'Mission forfaitaire fictive',reference:'FORFAIT-FICTIF',clientName:'Client fictif',type:'fixed',billingMode:'milestone',periodBasis:'milestones',startBasis:'date',startDate:'',ugap:true,fixedFeeMinor:30002,prices:[price('j1',10000,'2027-01-15'),price('j2',20001)]});

test('échéancier indépendant des périodes : tarifs manuels, dates facultatives et total annoncé distinct',()=>{
 const m=validateMarket({...fixture(),status:'validated'});
 assert.deepEqual(activationBlockers(m),[]);assert.equal(m.prices[0].status,'proposed');assert.equal(m.prices[0].profile,'');assert.equal(m.prices[0].source.documentId,'');
 assert.equal(m.fixedFeeMinor,30002);assert.equal(m.prices.reduce((n,p)=>n+p.amountMinor,0),30001);assert.equal(m.prices[1].milestoneDate,'');
 assert.equal(m.startDate,'');assert.equal(m.initialDurationMonths,null);assert.equal(marketTracking(m).startDate,'');
 assert.deepEqual(applicablePrices({prices:m.prices},'2026-03-01'),m.prices);assert.deepEqual(applicablePrices({prices:m.prices},'2028-03-01'),m.prices);
 assert.equal(applicablePrices({prices:[{...m.prices[0],startDate:'2027-01-01'}]},'2026-03-01').length,0);
 const line=bpuLine(m.prices[1]);assert.equal(line.quantity,'1');assert.equal(line.unitCode,'LS');assert.equal(line.unitPrice,'200.01');
 assert.equal(calculateBilling({...blankDraft('invoice','2026-03-01'),lines:[line]}).netMinor,'20001');
 // Calendar choice is independent of billing mode and price unit.
 assert.equal(validateMarket({...fixture(),status:'validated',billingMode:'actual',prices:[{...price('day',100),unit:'day'}]}).status,'validated');
});

test('les autres validations restent actives et les périodes facultatives gardent leurs vraies dates',()=>{
 const base=fixture(),period={id:'p1',label:'Période facultative',status:'validated',source:{},startDate:'2026-01-01',endDate:'2026-12-31',decision:''};
 assert.equal(validateMarket({...base,periods:[period]}).periods[0].decision,'');
 assert.throws(()=>validateMarket({...base,periods:[{...period,endDate:''}]}),/deux dates/);
 assert.throws(()=>validateMarket({...base,periods:[period,{...period,id:'p2'}]}),/chevauchent/);
 assert.throws(()=>validateMarket({...base,periodBasis:'custom',startBasis:'',periods:[period]}),/justification/);
 assert.throws(()=>validateMarket({...base,periodBasis:'custom'}),/date de démarrage/);
 assert.throws(()=>validateMarket({...base,periodBasis:'custom',startBasis:'',status:'validated'}),/période validée/);
 assert.throws(()=>validateMarket({...base,type:'framework',status:'validated'}),/plafond à valider/);
 assert.throws(()=>validateMarket({...base,status:'validated',prices:[]}),/tarif chiffré/);
 assert.equal(validateMarket({...base,status:'validated',prices:[]},[],{checkActivation:false}).status,'validated');
 assert.throws(()=>validateMarket({...base,status:'validated',prices:[price('empty',null)]}),/tarif chiffré/);
 assert.throws(()=>validateMarket({...base,status:'validated',issues:[{id:'i',title:'Contradiction',detail:'À résoudre',blocking:true,status:'open',resolution:'',source:{}}]}),/bloquant/);
 assert.throws(()=>validateMarket({...base,ceilings:[{id:'c',label:'Plafond',status:'validated',source:{},scope:'contract',periodId:'',amountMinor:100,basis:'HT',consumptionBasis:'orders',notes:''}]}),/pièce source/);
 assert.throws(()=>validateMarket({...base,prices:[{...price('x',100),source:{documentId:'foreign',locator:'p1'}}]}),/ne fait pas partie/);
});

test('champs optionnels rétrocompatibles, zéro conservé et valeurs invalides refusées',()=>{
 const legacy=fixture();delete legacy.ugap;delete legacy.fixedFeeMinor;for(const p of legacy.prices)delete p.milestoneDate;
 const m=validateMarket(legacy);for(const field of ['ugap','fixedFeeMinor'])assert.equal(Object.hasOwn(m,field),false);assert.equal(Object.hasOwn(m.prices[0],'milestoneDate'),false);
 for(const ugap of [true,false,null])assert.equal(validateMarket({...fixture(),ugap}).ugap,ugap);
 assert.equal(validateMarket({...fixture(),fixedFeeMinor:0}).fixedFeeMinor,0);assert.equal(validateMarket({...fixture(),fixedFeeMinor:null}).fixedFeeMinor,null);
 assert.equal(validateMarket({...fixture(),ugap:''}).ugap,null);assert.equal(validateMarket({...fixture(),fixedFeeMinor:''}).fixedFeeMinor,null);
 for(const patch of [{ugap:'true'},{fixedFeeMinor:-1},{fixedFeeMinor:1.2},{fixedFeeMinor:'100'}])assert.throws(()=>validateMarket({...fixture(),...patch}));
 for(const milestoneDate of ['2026-02-30','n’importe quand'])assert.throws(()=>validateMarket({...fixture(),prices:[{...price('x',100),milestoneDate}]}),/date|longue/);
 assert.equal(validateMarket({...fixture(),prices:[{...price('x',100),milestoneDate:null}]}).prices[0].milestoneDate,'');
});

test('sélection de marché : aucun homonyme entre IDs divergents ; choix explicite et anciens liens conservés',()=>{
 const d=blankDraft('invoice');d.clientId='client-a';d.buyer.name='Client homonyme';
 const own={id:'own',clientId:'client-a',clientName:'Nom actuel'},rival={id:'rival',clientId:'client-b',clientName:d.buyer.name},legacy={id:'legacy',clientName:d.buyer.name};
 assert.deepEqual(clientMarkets({markets:[own,rival,legacy]},d),[own,legacy]);
 d.references.marketId='rival';assert.deepEqual(clientMarkets({markets:[own,rival,legacy]},d),[rival]);
 d.references.marketId='own';assert.deepEqual(clientMarkets({markets:[own,rival,legacy]},d),[own]);
 d.clientId='';d.references.marketId='';assert.deepEqual(clientMarkets({markets:[rival,legacy]},d),[rival,legacy]);
});

await test('vrai Worker : sauvegarde, annuaire canonique, historique et facture forfaitaire',async t=>{
 const ctx=await testEnvironment({outboundService:()=>{throw new Error('Aucun réseau autorisé');}});
 try{
  await migrateBilling(ctx.db);
  const canonicalId=randomUUID();
  await seedBusinessDocument(ctx.db,'budgets',{clients:[{id:canonicalId,name:'Ancien libellé budget'}]},1);
  const session=await ctx.login(users[0]),headers={Cookie:session.cookie},id='forfait-fictif';
  const api=(path,method='GET',body,extra={})=>ctx.worker.dispatchFetch('https://preview.example/api/v1/billing'+path,{method,headers:{Cookie:session.cookie,Origin:'http://127.0.0.1:5196','X-CDInnov-Request':'1','Content-Type':'application/json',...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const read=async(r,status)=>{assert.equal(r.status,status,await r.clone().text());return r.json();};
  const canonical=await read(await api('/clients/'+canonicalId,'PUT',{data:{...blankClient(),party:{...blankClient().party,name:'Client annuaire canonique'}}},{'If-Match':'0'}),201);
  // Historical homonyms predate the selector's duplicate-name checks.
  const other={id:randomUUID(),data:{...blankClient(),party:{...blankClient().party,name:'Client annuaire canonique'}}};
  await ctx.db.prepare("INSERT INTO billing_directory(kind,id,version,data_json,create_hash,created_at,created_by,updated_at,updated_by) VALUES('clients',?,1,?,'synthetic-historical-homonym','2026-01-01','fixture','2026-01-01','fixture')").bind(other.id,JSON.stringify(other.data)).run();
  let m;
  await t.test('création sans pièce ni validation tarif, identité définie par ID et activation sans début',async()=>{
   const result=await read(await ctx.call('markets',{method:'POST',headers,body:JSON.stringify({id,market:{...fixture(),clientId:canonical.id,clientName:'Nom forgé'}})}),201);m=result.market;
   assert.equal(m.clientName,canonical.data.party.name);assert.equal(m.prices[0].status,'proposed');assert.equal(result.documents.length,0);
   m=(await read(await ctx.call('markets/'+id,{method:'PUT',headers:{...headers,'If-Match':String(m.version)},body:JSON.stringify({...m,status:'validated'})}),200)).market;
   assert.equal(m.status,'validated');assert.equal(m.startDate,'');
   const clients=(await read(await ctx.call('markets',{headers}),200)).clients;assert.ok(clients.some(c=>c.id===canonical.id));assert.ok(clients.some(c=>c.id===other.id));
  });
  await t.test('ancien PUT conserve les nouveaux champs, explicitement effaçables ; conflit sans écrasement',async()=>{
   const old=structuredClone(m);delete old.ugap;delete old.fixedFeeMinor;delete old.clientId;for(const p of old.prices)delete p.milestoneDate;
   m=(await read(await ctx.call('markets/'+id,{method:'PUT',headers:{...headers,'If-Match':String(m.version)},body:JSON.stringify(old)}),200)).market;
   assert.equal(m.ugap,true);assert.equal(m.fixedFeeMinor,30002);assert.equal(m.clientId,canonical.id);assert.equal(m.prices[0].milestoneDate,'2027-01-15');
   await read(await ctx.call('markets/'+id,{method:'PUT',headers:{...headers,'If-Match':'1'},body:JSON.stringify({...m,ugap:false})}),409);
   m=(await read(await ctx.call('markets/'+id,{method:'PUT',headers:{...headers,'If-Match':String(m.version)},body:JSON.stringify({...m,ugap:null,fixedFeeMinor:null,prices:[{...m.prices[0],milestoneDate:null}]})}),200)).market;
   assert.equal(m.ugap,null);assert.equal(m.fixedFeeMinor,null);assert.equal(m.prices.length,1);assert.equal(m.prices[0].milestoneDate,'');
   const history=(await read(await ctx.call('markets/'+id+'/history',{headers}),200)).versions;
   assert.equal(history.find(v=>v.version===1).market.fixedFeeMinor,30002);assert.equal(history.find(v=>v.version===1).market.prices.length,2);
  });
  await t.test('client archivé déjà lié conservé sans réaffectation à son homonyme actif',async()=>{
   await read(await api('/clients/'+canonical.id,'PUT',{data:{...canonical.data,archived:true}},{'If-Match':String(canonical.version)}),200);
   m=(await read(await ctx.call('markets/'+id,{method:'PUT',headers:{...headers,'If-Match':String(m.version)},body:JSON.stringify({...m,clientName:other.data.party.name})}),200)).market;
   assert.equal(m.clientId,canonical.id);assert.equal(m.clientName,canonical.data.party.name);
   const clients=(await read(await ctx.call('markets',{headers}),200)).clients;assert.equal(clients.some(c=>c.id===canonical.id),false);assert.ok(clients.some(c=>c.id===other.id));
   await read(await ctx.call('markets',{method:'POST',headers,body:JSON.stringify({id:'archived-new-link',market:{...fixture(),clientId:canonical.id}})}),400);
   const free=(await read(await ctx.call('markets',{method:'POST',headers,body:JSON.stringify({id:'legacy-unknown',market:{...fixture(),clientId:'unknown-old-id',clientName:'Identité historique libre'}})}),201)).market;assert.equal(free.clientName,'Identité historique libre');
  });
  await t.test('contexte puis vraie facture : forfait LS quantité1 et montant HT inchangés après relecture',async()=>{
   const context=await read(await api('/context'),200),market=context.markets.find(x=>x.id===id);
   assert.equal(market.clientId,canonical.id);assert.equal(market.ugap,null);assert.equal(market.fixedFeeMinor,null);assert.equal(market.prices[0].status,'proposed');
   const data=blankDraft('invoice','2026-11-12');data.title='Facture fictive de jalon';data.clientId=canonical.id;data.buyer.name=canonical.data.party.name;data.lines=[bpuLine(market.prices[0])];data.references.marketId=id;data.references.marketReference=m.reference;
   const doc=(await read(await api('/documents','POST',{id:randomUUID(),data}),201));assert.equal(doc.totals.netMinor,'10000');assert.equal(doc.reservedNumber,null);
   const reloaded=await read(await api('/documents/'+doc.id),200);assert.equal(reloaded.data.lines[0].unitCode,'LS');assert.equal(reloaded.data.lines[0].quantity,'1');assert.equal(reloaded.data.lines[0].unitPrice,'100.00');assert.equal(reloaded.data.references.marketId,id);assert.equal(reloaded.data.clientId,canonical.id);
   assert.deepEqual((await read(await ctx.call('markets/'+id,{headers}),200)).market.prices,m.prices);
  });
  await t.test('statuts historiques conservés ; activation explicite distincte de la sauvegarde courante',async()=>{
   const create=async(id,market)=>(await read(await ctx.call('markets',{method:'POST',headers,body:JSON.stringify({id,market})}),201)).market;
   const save=(m)=>ctx.call('markets/'+m.id,{method:'PUT',headers:{...headers,'If-Match':String(m.version)},body:JSON.stringify(m)});
   let historical=await create('historical-validated',fixture());
   historical=(await read(await save({...historical,status:'validated'}),200)).market;
   historical=(await read(await save({...historical,prices:[]}),200)).market;assert.equal(historical.status,'validated');assert.deepEqual(historical.prices,[]);
   let draft=await create('draft-incomplete',{...fixture(),prices:[]});
   await read(await save({...draft,status:'validated'}),400);
   draft=(await read(await save({...draft,title:'Brouillon incomplet sauvegardé'}),200)).market;assert.equal(draft.status,'draft');
   const context=await read(await api('/context'),200);assert.ok(context.markets.some(m=>m.id===draft.id));
   const savedDraftMarket=context.markets.find(m=>m.id==='legacy-unknown');assert.ok(savedDraftMarket.prices.length);
   const data=blankDraft('invoice','2026-11-12');data.title='Facture du marché seulement enregistré';data.clientId=savedDraftMarket.clientId;data.buyer.name=savedDraftMarket.clientName;data.references.marketId=savedDraftMarket.id;data.lines=[bpuLine(savedDraftMarket.prices[1])];
   const invoice=await read(await api('/documents','POST',{id:randomUUID(),data}),201);
   assert.equal(invoice.totals.netMinor,'20001');assert.equal(invoice.data.lines[0].quantity,'1');assert.equal(invoice.data.lines[0].unitCode,'LS');
   assert.equal((await read(await ctx.call('markets/'+savedDraftMarket.id,{headers}),200)).market.status,'draft');
   assert.equal((await read(await api('/documents/'+invoice.id),200)).data.references.marketId,savedDraftMarket.id);
  });
 }finally{await ctx.worker.dispose();}
});
