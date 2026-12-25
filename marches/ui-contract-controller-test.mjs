/** Real market controller and validators; synthetic HTTP/DOM only, no React, AI or external service. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {emptyMarket} from './domain.mjs';

const source=await readFile(new URL('./ui.js',import.meta.url),'utf8');
const bundle=await build({stdin:{contents:source+'\nexport {enter,open,newMarket,inputValue,add,bind,save,forget,applyAnalysis,resolveIssue};export const snapshot=()=>s;export const fixture=patch=>Object.assign(s,patch);',resolveDir:import.meta.dirname,loader:'js'},bundle:true,format:'iife',globalName:'ControllerFixture',platform:'browser',write:false,logLevel:'silent',external:['./marches/vendor/pdf.mjs','./marches/reader.mjs?v=stamping-allocation-20261025','./platform/markets.js?v=*']});
const plain=value=>JSON.parse(JSON.stringify(value));
const price=(id,label='Ancien tarif')=>({id,label,unit:'day',amountMinor:75000,profile:'Profil conservé',location:'Lieu conservé',startDate:'2026-01-01',endDate:'2026-12-31',notes:'Note conservée',status:'proposed',source:{documentId:'',locator:'',note:''}});
const market=extra=>({...emptyMarket(),id:'market-fict',version:3,title:'Marché fictif',clientName:'Client historique',clientId:'',...extra});

function fixture(options={}){
 const calls=[],expired=[],listeners=new Map(),clients=options.clients||[],stored=new Map((options.markets||[]).map(value=>[value.id,structuredClone(value)]));
 const root={addEventListener:(event,callback)=>listeners.set(event,callback)};
 const context={console,crypto:globalThis.crypto,Blob,FormData,URL,AbortSignal,setTimeout,clearTimeout,structuredClone,AUTH_USER:'controller@example.test',currentView:'test',canAccess:()=>true,budgetsEnsureSession:async()=>({sessionId:'synthetic-session'}),budgetsApi:()=>'/budgets',alert(){},confirm:()=>true,
  document:{getElementById:id=>id==='marketRoot'?root:null,querySelector:()=>null,querySelectorAll:()=>options.replaceSummary?[{dataset:{aiReplace:'summary'}}]:[]},
  window:{addEventListener(){},CDISession:{expire:value=>expired.push(value)},CDIActionFeedback:{success(){}}},
  fetch:async(url,init)=>{
   calls.push({url,init,body:init.body?JSON.parse(init.body):undefined});
   if(options.fetch)return options.fetch(url,init);
   if(url==='/budgets/markets'&&(!init.method||init.method==='GET'))return Response.json({markets:[...stored.values()],clients});
   if(url.endsWith('/analysis'))return Response.json({run:options.analysis||null,documents:[],ai:null});
   if(init.method==='POST'||init.method==='PUT'){
    const body=JSON.parse(init.body),data=body.market||body,id=body.id||url.split('/').at(-1),previous=stored.get(id),saved={...data,id,version:(previous?.version||0)+1};stored.set(id,saved);return Response.json({market:saved,documents:[]});
   }
   return Response.json({market:stored.get(url.split('/').at(-1)),documents:[]});
  }
 };
 vm.createContext(context);vm.runInContext(bundle.outputFiles[0].text,context);
 const api=context.ControllerFixture;
 return {api,context,calls,expired,listeners,stored,snapshot:()=>plain(api.snapshot()),set:patch=>api.fixture(structuredClone(patch)),input:(path,value,type='text')=>api.inputValue({dataset:{path},value,type})};
}

test('the existing full markets endpoint supplies the canonical directory beyond one billing page',async()=>{
 const clients=Array.from({length:135},(_,i)=>({id:'directory-'+i,name:'Client canonique '+i,siret:'00000000000000'}));
 clients[12].name=clients[134].name='Deux établissements homonymes';
 const h=fixture({clients});await h.api.enter();assert.equal(h.snapshot().clients.length,135);assert.equal(h.calls.length,1);assert.equal(h.calls[0].url,'/budgets/markets');
 h.api.newMarket();h.input('clientId','directory-134');assert.equal(h.snapshot().current.clientId,'directory-134');assert.equal(h.snapshot().current.clientName,'Deux établissements homonymes');
 h.input('clientId','directory-12');assert.equal(h.snapshot().current.clientId,'directory-12');
 h.input('clientId','');assert.equal(h.snapshot().current.clientName,'Deux établissements homonymes');h.input('clientName','Client canonique 1');assert.equal(h.snapshot().current.clientId,'','A matching typed name does not attach an unrelated canonical identity');
 assert.throws(()=>h.input('clientId','not-in-directory'),/annuaire/);assert.equal(h.snapshot().current.clientId,'');
});

test('opening historical clients preserves names, absent IDs and draft state without a write',async()=>{
 const legacy=market(),archived=market({id:'market-archived-client',clientId:'old-client',clientName:'Ancienne dénomination conservée'}),h=fixture({clients:[{id:'current-client',name:'Client historique'}],markets:[legacy,archived]});
 await h.api.enter();await h.api.open(legacy.id);assert.equal(h.snapshot().dirty,false);assert.equal(h.snapshot().current.clientId,'');assert.equal(h.snapshot().current.clientName,legacy.clientName);
 await h.api.open(archived.id);assert.equal(h.snapshot().dirty,false);assert.equal(h.snapshot().current.clientId,'old-client');assert.equal(h.snapshot().current.clientName,archived.clientName);h.input('clientId','old-client');assert.equal(h.snapshot().current.clientName,archived.clientName);
 assert.ok(h.calls.every(call=>!['POST','PUT'].includes(call.init.method)));
});

test('canonical selection and explicit monetary/UGAP edits survive a versioned save without changing project or order links',async()=>{
 const original=market({projects:[{id:'project-fict',name:'Projet fictif',code:'PF',notes:'',archived:false,orders:[]}],orders:[{id:'order-fict',reference:'BC-FICT',date:'2026-12-06',amountMinor:900000,documentId:'',notes:'',archived:false}]}),h=fixture({clients:[{id:'canonical-id',name:'Nom courant du client'}],markets:[original]});
 await h.api.enter();await h.api.open(original.id);h.input('clientId','canonical-id');h.input('fixedFeeMinor','1 234,56');h.input('ugap','false');
 assert.equal(h.snapshot().current.fixedFeeMinor,123456);assert.equal(h.snapshot().current.ugap,false);assert.equal(await h.api.save(),true);
 const request=h.calls.find(call=>call.init.method==='PUT');assert.equal(request.init.headers['If-Match'],'3');assert.equal(request.body.clientId,'canonical-id');assert.equal(request.body.clientName,'Nom courant du client');assert.equal(request.body.fixedFeeMinor,123456);assert.equal(request.body.ugap,false);
 assert.deepEqual(request.body.projects,original.projects);assert.deepEqual(request.body.orders,original.orders);
 h.input('fixedFeeMinor','0');assert.equal(h.snapshot().current.fixedFeeMinor,0);h.input('fixedFeeMinor','');assert.equal(h.snapshot().current.fixedFeeMinor,null);h.input('ugap','');assert.equal(h.snapshot().current.ugap,null);h.input('ugap','true');assert.equal(h.snapshot().current.ugap,true);assert.throws(()=>h.input('ugap','maybe'),/UGAP/);
});

test('a milestone is a new flat proposed price, uniquely named, with its own date and no automatic mode conversion',()=>{
 const old=price('old','Jalon 1'),h=fixture();h.set({current:market({billingMode:'actual',prices:[old,price('second','JALON\u00a02')]})});
 const before=h.snapshot().current.prices;h.api.add('prices',undefined,true);
 const current=h.snapshot().current,added=current.prices.at(-1);assert.equal(current.billingMode,'actual');assert.deepEqual(current.prices.slice(0,2),before);assert.equal(added.label,'Jalon 3');assert.equal(added.unit,'flat');assert.equal(added.status,'proposed');assert.equal(added.milestoneDate,'');assert.equal(added.amountMinor,null);assert.deepEqual(added.source,{documentId:'',locator:'',note:''});
 h.input('prices.2.amountMinor','2 500,00');h.input('prices.2.milestoneDate','2027-01-18');assert.equal(h.snapshot().current.prices[2].amountMinor,250000);assert.equal(h.snapshot().current.prices[2].milestoneDate,'2027-01-18');assert.equal(h.snapshot().current.prices[2].startDate,'');assert.equal(h.snapshot().current.prices[2].endDate,'');
 h.api.add('prices',undefined,true);assert.equal(h.snapshot().current.prices.at(-1).label,'Jalon 4');
});

test('new manual fixed prices, milestones and expenses save without source or validation steps',async()=>{
 const h=fixture();h.api.newMarket();h.input('title','Forfait et jalons fictifs');h.input('clientName','Client hors annuaire');h.input('billingMode','fixed');h.input('fixedFeeMinor','100,00');h.input('ugap','false');
 h.api.add('prices');h.input('prices.0.label','Forfait de base');h.input('prices.0.amountMinor','60,00');
 h.api.add('prices',undefined,true);h.input('prices.1.amountMinor','40,00');h.input('prices.1.milestoneDate','2026-12-15');h.input('prices.1.startDate','2026-01-01');h.input('prices.1.endDate','2026-12-31');
 h.api.add('prices','mission');h.input('prices.2.amountMinor','0');assert.equal(await h.api.save(),true);
 const data=h.calls.find(call=>call.init.method==='POST').body.market;assert.equal(data.clientId,'');assert.equal(data.clientName,'Client hors annuaire');assert.equal(data.billingMode,'fixed');assert.equal(data.fixedFeeMinor,10000);assert.equal(data.ugap,false);
 assert.deepEqual(data.prices.map(value=>value.unit),['flat','flat','unit']);assert.deepEqual(data.prices.map(value=>value.amountMinor),[6000,4000,0]);assert.ok(data.prices.every(value=>value.status==='proposed'&&value.source.documentId===''&&value.source.locator===''));
 assert.equal(data.prices[1].milestoneDate,'2026-12-15');assert.equal(data.prices[1].startDate,'2026-01-01');assert.equal(data.prices[1].endDate,'2026-12-31');
});

test('fixed-price additions use flat units; historical rates and explicit period definitions survive mode changes',()=>{
 const initial=market({prices:[price('old')],billingMode:'fixed',periodBasis:'calendar',renewalMode:'express',renewalCount:2,periods:[{id:'period-fict',label:'Période conservée',startDate:'2026-01-01',endDate:'2026-12-31',decision:'Décision conservée',status:'proposed',source:{documentId:'',locator:'',note:''}}]}),h=fixture();h.set({current:initial});
 h.api.add('prices');assert.equal(h.snapshot().current.prices.at(-1).unit,'flat');h.api.add('prices','mission');assert.equal(h.snapshot().current.prices.at(-1).unit,'unit');
 h.input('billingMode','milestone');assert.equal(h.snapshot().current.periodBasis,'calendar');assert.equal(h.snapshot().current.renewalMode,'express');assert.equal(h.snapshot().current.renewalCount,2);assert.deepEqual(h.snapshot().current.periods,initial.periods);assert.deepEqual(h.snapshot().current.prices[0],initial.prices[0]);
 h.input('billingMode','actual');assert.deepEqual(h.snapshot().current.periods,initial.periods);
});

test('only an explicitly selected milestone mode can initialize an entirely unspecified period basis',()=>{
 const h=fixture();h.set({current:market()});h.input('billingMode','milestone');assert.equal(h.snapshot().current.periodBasis,'milestones');h.input('billingMode','fixed');assert.equal(h.snapshot().current.periodBasis,'milestones');
 for(const patch of [{periodBasis:'custom'},{periods:[{label:'Période en cours de saisie'}]},{renewalMode:'none'},{renewalMode:'tacit'},{renewalCount:0}]){
  h.set({current:market(patch)});h.input('billingMode','milestone');assert.equal(h.snapshot().current.periodBasis,patch.periodBasis||'unknown');
 }
});

test('the delegated milestone action is wired and an explicitly replaced AI client cannot retain a contradictory ID',async()=>{
 const analysis={id:'run-fict',status:'ready',baseVersion:3,stale:false,result:{facts:[{field:'clientName',value:'Autre client nommé dans la pièce'}],prices:[],ceilings:[],periods:[],conditions:[],projects:[],issues:[]}};
 const h=fixture({replaceSummary:true,analysis});h.set({current:market({clientId:'client-canonical',clientName:'Client canonique',prices:[]}),analysis});
 h.api.bind();await h.listeners.get('click')({target:{closest:()=>({dataset:{addMilestone:''}})}});assert.equal(h.snapshot().current.prices[0].unit,'flat');
 h.set({dirty:false});await h.api.applyAnalysis();assert.equal(h.snapshot().current.clientId,'');assert.equal(h.snapshot().current.clientName,'Autre client nommé dans la pièce');
});

test('a late directory response cannot populate the next user session',async()=>{
 let release;const h=fixture({fetch:()=>new Promise(resolve=>{release=resolve;})});const pending=h.api.enter();while(!release)await new Promise(resolve=>setImmediate(resolve));
 h.api.forget();h.context.AUTH_USER='other@example.test';release(Response.json({markets:[],clients:[{id:'private-client-id',name:'Fausse donnée du premier compte'}]}));await pending;assert.deepEqual(h.snapshot().clients,[]);assert.equal(h.snapshot().current,null);
});

test('ordinary edits, rule reviews and reopening an issue preserve inherited validated or archived status',async()=>{
 for(const status of ['validated','archived']){
  const original=market({status,prices:[],periods:[{id:'period-fict',label:'Période saisie',startDate:'2026-01-01',endDate:'2026-12-31',decision:'Définition existante',status:'proposed',source:{documentId:'',locator:'',note:''}}],issues:[{id:'issue-fict',title:'Point existant',detail:'Description',blocking:false,status:'resolved',resolution:'Décision existante',source:{documentId:'',locator:'',note:''}}]}),h=fixture({markets:[original]});
  await h.api.enter();await h.api.open(original.id);h.input('title','Titre modifié sans réactivation');h.api.bind();h.listeners.get('change')({target:{dataset:{review:'periods.0'},checked:true}});
  assert.equal(h.snapshot().current.status,status);assert.equal(await h.api.save(),true);assert.equal(h.calls.find(call=>call.init.method==='PUT').body.status,status);
  await h.api.resolveIssue(0);assert.equal(h.snapshot().current.issues[0].status,'open');assert.equal(h.snapshot().current.status,status);assert.equal(h.calls.filter(call=>call.init.method==='PUT').at(-1).body.status,status);
 }
});

test('applying an explicit AI summary preserves inherited status rather than silently unarchiving or downgrading',async()=>{
 for(const status of ['validated','archived']){
  const original=market({status}),analysis={id:'run-fict',status:'ready',baseVersion:3,stale:false,result:{facts:[{field:'title',value:'Objet ajusté explicitement'}],prices:[],ceilings:[],periods:[],conditions:[],projects:[],issues:[]}},h=fixture({markets:[original],replaceSummary:true,analysis});
  await h.api.enter();await h.api.open(original.id);await h.api.applyAnalysis();assert.equal(h.snapshot().current.status,status);assert.equal(h.snapshot().current.title,'Objet ajusté explicitement');assert.equal(h.snapshot().dirty,true);
 }
});

test('returning to markets refreshes the directory once without replacing a dirty draft, rows or busy state',async()=>{
 let count=0,release;const original=market(),clients=[{id:'one',name:'Premier client'}];
 const h=fixture({fetch:()=>{count++;if(count===1)return Response.json({markets:[original],clients});return new Promise(resolve=>{release=resolve;});}});
 await h.api.enter();h.set({current:market({title:'Saisie locale conservée'}),dirty:true,busy:true});const before=h.snapshot();
 const first=h.api.enter(),second=h.api.enter();while(!release)await new Promise(resolve=>setImmediate(resolve));assert.equal(count,2,'Only simultaneous refresh calls share one directory read');
 release(Response.json({markets:[market({title:'Instantané distant à ne pas adopter'})],clients:[...clients,{id:'new-client',name:'Client créé dans Facturation'}]}));await Promise.all([first,second]);
 const after=h.snapshot();assert.equal(after.clients.length,2);assert.deepEqual(after.current,before.current);assert.deepEqual(after.rows,before.rows);assert.equal(after.dirty,true);assert.equal(after.busy,true);h.input('clientId','new-client');assert.equal(h.snapshot().current.clientName,'Client créé dans Facturation');
});

test('a failed or cross-session directory refresh keeps local work and cannot populate another account',async()=>{
 let count=0,release;const clients=[{id:'existing',name:'Client existant'}],h=fixture({fetch:()=>{count++;if(count===1)return Response.json({markets:[],clients});if(count===2)throw new Error('Synthetic network error');return new Promise(resolve=>{release=resolve;});}});
 await h.api.enter();h.set({current:market(),dirty:true});const before=h.snapshot().current;await h.api.enter();assert.deepEqual(h.snapshot().clients,clients);assert.deepEqual(h.snapshot().current,before);assert.equal(h.snapshot().dirty,true);assert.match(h.snapshot().error,/annuaire client/);
 const pending=h.api.enter();while(!release)await new Promise(resolve=>setImmediate(resolve));h.api.forget();h.context.AUTH_USER='other@example.test';release(Response.json({markets:[],clients:[{id:'private',name:'Autre compte'}]}));await pending;assert.deepEqual(h.snapshot().clients,[]);assert.equal(h.snapshot().current,null);
});

test('an unreadable amount blocks every action that redraws the form, except removing its own line',async()=>{
 const h=fixture({markets:[market()]});h.set({current:market({prices:[price('p1'),price('p2')]}),loaded:true});
 const reported=[],field={dataset:{path:'prices.1.amountMinor'},validity:{customError:true},reportValidity:()=>reported.push('shown')};
 const lookup=h.context.document.getElementById;h.context.document.getElementById=id=>id==='mkForm'?{addEventListener(){},elements:[field],querySelector:()=>null}:lookup(id);
 h.context.confirm=()=>true;h.api.bind();
 const click=dataset=>h.listeners.get('click')({target:{closest:()=>({dataset})}});
 for(const dataset of [{add:'prices'},{addMilestone:''},{addExpense:'km'},{remove:'prices.0'},{action:'add-project'},{tab:'summary'}])await click(dataset);
 assert.equal(reported.length,6);assert.equal(h.snapshot().current.prices.length,2);
 await click({remove:'prices.1'});assert.deepEqual(h.snapshot().current.prices.map(p=>p.id),['p1']);
});
test('returning to a market refreshes its linked figures, never input in progress',async()=>{
 const h=fixture({markets:[market({orders:[]})]}); const lookup=h.context.document.getElementById;h.context.currentView='marches';h.context.loadingMarkup=()=>'';
 Object.assign(h.context.document,{getElementById:id=>id==='content'?{append(){}}:lookup(id),createElement:()=>({}),head:{append(){}}});
 h.set({current:market({version:3}),rows:[],loaded:true,dirty:false});
 h.stored.set('market-fict',market({version:4,title:'Marché actualisé'}));
 await h.api.enter();
 assert.equal(h.snapshot().rows[0].title,'Marché actualisé');assert.equal(h.snapshot().current.title,'Marché actualisé');
 h.set({current:market({version:4,title:'Saisie en cours'}),dirty:true});
 h.stored.set('market-fict',market({version:5,title:'Autre onglet'}));await h.api.enter();
 assert.equal(h.snapshot().current.title,'Saisie en cours');assert.equal(h.snapshot().current.version,4);
});
