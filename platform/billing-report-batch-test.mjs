import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {createBillingTransport} from './client/billing-api.ts';

const compiled=await build({entryPoints:['platform/client/billing-report-batch.ts'],bundle:true,format:'esm',platform:'node',write:false});
const {analyzeReportRows}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const scope={project:'ASTER',terms:['Projet ASTER'],start:'2026-10-01',end:'2026-10-31',intervention:'Old scope label'};
const source=(id='source',extra={})=>({id,kind:'file',title:'ASTER — dossier',text:'Dossier CRF du projet ASTER.',date:'2026-10-10',sender:'PRIVATE-SENDER',sentAt:'PRIVATE-TIMESTAMP',...extra});
const suggestion=(text='Préparation du dossier CRF')=>({text,sourceIds:['source'],confirmed:false});
function fixture(options={}){
 const controller=new AbortController(),progress=[],results=[],errors=[],calls=[];
 const config={rows:[{id:'one',label:'Préparation du CRF'},{id:'two',label:'Transmission du dossier'}],scope:{...scope,terms:[...scope.terms]},sources:[source()],signal:controller.signal,
  transport:{async suggestReportWork(input){calls.push(input);return {suggestions:[suggestion(input.scope.intervention)]};}},
  onProgress:(...args)=>progress.push(args),onResult:(...args)=>results.push(args),onError:(...args)=>errors.push(args),...options};
 return {controller,progress,results,errors,calls,config};
}
const pending=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const turn=()=>new Promise(resolve=>setImmediate(resolve));

test('one sequential request per labelled row, explicit target label, progress and independent results',async()=>{
 const first=pending(),second=pending(),f=fixture({rows:[{id:'blank',label:'  '},{id:'one',label:'  Préparation du CRF '},{id:'two',label:'Préparation du CRF'}]});
 let active=0,maximum=0;
 f.config.transport.suggestReportWork=input=>{f.calls.push(input);active++;maximum=Math.max(maximum,active);return (f.calls.length===1?first:second).promise.finally(()=>active--);};
 const work=analyzeReportRows(f.config);await turn();assert.equal(f.calls.length,1);assert.deepEqual(f.progress,[[0,2]]);assert.equal(f.calls[0].scope.intervention,'Préparation du CRF');
 first.resolve({suggestions:[suggestion('Première ligne')]});await turn();assert.equal(f.calls.length,2);assert.equal(f.results[0][0],'one');assert.deepEqual(f.progress,[[0,2],[1,2]]);
 second.resolve({suggestions:[suggestion('Deuxième ligne')]});await work;
 assert.equal(maximum,1);assert.deepEqual(f.progress,[[0,2],[1,2],[2,2]]);assert.deepEqual(f.results.map(r=>r[0]),['one','two']);assert.equal(f.errors.length,0);assert.equal(f.calls[1].scope.intervention,'Préparation du CRF','Distinct rows with the same label retain their own analysis');
});

test('source project/date guard, per-intervention ranking,30×1950 limit and privacy projection',async()=>{
 const f=fixture({sources:[
  ...Array.from({length:35},(_,i)=>source('file:'+i,{title:'ASTER — dossier',text:('Evidence '+i+' ').repeat(400),direction:undefined})),
  source('label',{title:'ASTER — Transmission du dossier',text:'Scoped excerpt.'}),
  source('other',{title:'BETA',text:'Autre projet'}),source('early',{date:'2026-09-30'}),source('late',{date:'2026-11-01'}),
  source('mail',{kind:'mail',direction:'received'}),source('file:0')
 ]});
 await analyzeReportRows(f.config);
 for(const call of f.calls){assert.equal(call.sources.length,30);assert.ok(call.sources.every(s=>s.text.length<=1950));assert.equal(new Set(call.sources.map(s=>s.id)).size,30);assert.ok(call.sources.every(s=>!['other','early','late'].includes(s.id)));assert.doesNotMatch(JSON.stringify(call),/PRIVATE-SENDER|PRIVATE-TIMESTAMP/);assert.ok(call.sources.every(s=>Object.keys(s).every(k=>['id','kind','title','text','date','direction'].includes(k))));}
 assert.equal(f.calls[1].sources[0].id,'label');assert.deepEqual(scope.intervention,'Old scope label');
 const mail=fixture({sources:[source('mail',{kind:'mail',direction:'received'})]});await analyzeReportRows(mail.config);assert.equal(mail.calls[0].sources[0].direction,'received');
});

test('snapshots rows and sources before waiting so mid-run edits cannot redirect later requests',async()=>{
 const first=pending(),f=fixture();f.config.transport.suggestReportWork=input=>{f.calls.push(input);return f.calls.length===1?first.promise:Promise.resolve({suggestions:[]});};
 const work=analyzeReportRows(f.config);await turn();
 f.config.rows[1].label='Changed label';f.config.sources[0].text='Changed evidence';f.config.scope.terms.push('Changed alias');
 first.resolve({suggestions:[]});await work;
 assert.equal(f.calls[1].scope.intervention,'Transmission du dossier');assert.equal(f.calls[1].sources[0].text,'Dossier CRF du projet ASTER.');assert.ok(!f.calls[1].scope.terms.includes('Changed alias'));
});

test('ordinary row failure retains earlier successes and continues to later rows',async()=>{
 const f=fixture({rows:[{id:'one',label:'Préparation'},{id:'two',label:'Transmission'},{id:'three',label:'Vérification'}]});
 f.config.transport.suggestReportWork=async input=>{f.calls.push(input);if(f.calls.length===2)throw Error('Indisponibilité fictive');return {suggestions:[suggestion(input.scope.intervention)]};};
 await analyzeReportRows(f.config);assert.deepEqual(f.results.map(r=>r[0]),['one','three']);assert.deepEqual(f.errors,[['two','Indisponibilité fictive']]);assert.deepEqual(f.progress,[[0,3],[1,3],[2,3],[3,3]]);
});

test('one invalid label is an associated ordinary row error, not a lost later success',async()=>{
 const f=fixture({rows:[{id:'one',label:'Préparation'},{id:'invalid',label:'x'.repeat(301)},{id:'three',label:'Transmission'}]});
 await analyzeReportRows(f.config);assert.deepEqual(f.results.map(r=>r[0]),['one','three']);assert.equal(f.errors[0][0],'invalid');assert.equal(f.calls.length,2);assert.deepEqual(f.progress,[[0,3],[1,3],[2,3],[3,3]]);
});

test('401/403/429 report the associated row and stop with the original status-bearing error',async()=>{
 for(const status of [401,403,429]){
  const error=Object.assign(new Error('Arrêt fictif '+status),{status}),f=fixture({rows:[{id:'one',label:'Préparation'},{id:'two',label:'Transmission'},{id:'three',label:'Vérification'}]});
  f.config.transport.suggestReportWork=async input=>{f.calls.push(input);if(f.calls.length===2)throw error;return {suggestions:[suggestion()]};};
  await assert.rejects(analyzeReportRows(f.config),value=>value===error);assert.equal(f.calls.length,2);assert.deepEqual(f.results.map(r=>r[0]),['one']);assert.deepEqual(f.errors,[['two',error.message]]);assert.deepEqual(f.progress,[[0,3],[1,3],[2,3]]);
 }
});

test('pre-cancellation sends no request or callback',async()=>{
 const f=fixture();f.controller.abort();await assert.rejects(analyzeReportRows(f.config),error=>error.name==='AbortError');assert.equal(f.calls.length,0);assert.deepEqual(f.progress,[]);assert.deepEqual(f.results,[]);assert.deepEqual(f.errors,[]);
});

test('cancellation settles immediately, ignores late success/failure and prevents the next request',async()=>{
 for(const reject of [false,true]){
  const deferred=pending(),f=fixture();f.config.transport.suggestReportWork=input=>{f.calls.push(input);return deferred.promise;};
  const work=analyzeReportRows(f.config);await turn();f.controller.abort();await assert.rejects(work,error=>error.name==='AbortError');
  if(reject)deferred.reject(Error('Late stale error'));else deferred.resolve({suggestions:[suggestion('Late stale text')]});await turn();
  assert.equal(f.calls.length,1);assert.deepEqual(f.results,[]);assert.deepEqual(f.errors,[]);assert.deepEqual(f.progress,[[0,2]]);
 }
});

test('cancellation from a progress/result callback never publishes another update or row',async()=>{
 const initial=fixture();initial.config.onProgress=(...value)=>{initial.progress.push(value);initial.controller.abort();};await assert.rejects(analyzeReportRows(initial.config));assert.equal(initial.calls.length,0);
 const result=fixture();result.config.onResult=(...value)=>{result.results.push(value);result.controller.abort();};await assert.rejects(analyzeReportRows(result.config));assert.equal(result.calls.length,1);assert.equal(result.results.length,1);assert.deepEqual(result.progress,[[0,2]]);
});

test('blank rows and no scoped sources consume no requests while reporting completed labelled rows',async()=>{
 const blank=fixture({rows:[{id:'empty',label:'  '}]});await analyzeReportRows(blank.config);assert.deepEqual(blank.progress,[[0,0]]);assert.equal(blank.calls.length,0);
 const empty=fixture({sources:[source('other',{title:'BETA',text:'Other project'})]});await analyzeReportRows(empty.config);assert.equal(empty.calls.length,0);assert.deepEqual(empty.results,[['one',[]],['two',[]]]);assert.deepEqual(empty.progress,[[0,2],[1,2],[2,2]]);
});

test('real billing transport preserves HTTP statuses for the terminal-stop contract without network calls',async t=>{
 const previousWindow=globalThis.window;globalThis.window={dispatchEvent:()=>true};let requests=0;
 t.mock.method(globalThis,'fetch',async()=>{requests++;return Response.json({error:'Quota fictif atteint'},{status:429});});
 const transport=createBillingTransport({baseUrl:'https://synthetic.test',getSession:async()=>'synthetic-session',isActive:()=>true});
 try{
  const f=fixture({transport});await assert.rejects(analyzeReportRows(f.config),error=>error.status===429);assert.equal(requests,1);assert.deepEqual(f.errors,[['one','Quota fictif atteint']]);assert.deepEqual(f.results,[]);
 }finally{transport.dispose();if(previousWindow===undefined)delete globalThis.window;else globalThis.window=previousWindow;}
});
