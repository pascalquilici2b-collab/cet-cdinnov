import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {createBillingTransport} from './client/billing-api.ts';
import {reportRowLimit,reportActivityLimit} from './billing-report-assist.ts';
import {shortlistReportFiles} from './client/billing-report-shortlist.ts';

const compiled=await build({entryPoints:['platform/client/billing-report-batch.ts'],bundle:true,format:'esm',platform:'node',write:false});
const {analyzeReportRows}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const scope={project:'ASTER',terms:['Projet ASTER'],start:'2026-10-01',end:'2026-10-31',intervention:'Old scope label'};
const source=(id='source',extra={})=>({id,kind:'file',title:'ASTER — dossier',text:'Dossier CRF du projet ASTER.',date:'2026-10-10',sender:'PRIVATE-SENDER',sentAt:'PRIVATE-TIMESTAMP',fileHints:['PRIVATE-CONFIDENTIAL-FILENAME.pdf'],...extra});
const line=(text,sourceIds=['source'],confirmed=false)=>({text,sourceIds,confirmed});
const rows=['Corse · Junior','Corse · Sénior','France continentale · Junior','France continentale · Sénior'].map((label,index)=>({id:'bpu'+index,label}));
const routine=count=>Array.from({length:count},(_,i)=>source('routine-'+i,{title:'ASTER · Suivi',text:'Recevez nos salutations cordiales. Référence '+i,direction:'received',kind:'mail'}));
function fixture(overrides={}){
 const controller=new AbortController(),progress=[],results=[],errors=[],calls=[],analyses=[];
 const options={rows,scope:structuredClone(scope),sources:[source()],signal:controller.signal,
  transport:{async suggestReportWork(input){calls.push(input);return {suggestions:[]};}},
  onProgress:(...args)=>progress.push(args),onResult:(...args)=>results.push(args),onError:(...args)=>errors.push(args),onAnalysis:value=>analyses.push(value),...overrides};
 return {controller,progress,results,errors,calls,analyses,options};
}
const pending=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const turn=()=>new Promise(resolve=>setImmediate(resolve));

test('one activity budget per report reflects each fee duration, including decimal commas and short interventions',async()=>{
 assert.deepEqual(['0,5','1','1,5','2.5','4','9',''].map(reportRowLimit),[1,2,3,4,5,6,6]);
 const priced=rows.map((row,i)=>({...row,days:['9','1,5','1','1'][i]}));
 const f=fixture({rows:priced});await analyzeReportRows(f.options);assert.equal(f.calls[0].activityLimit,13);
 assert.equal(reportActivityLimit([...priced,...priced]),24);
 const one=fixture({rows:[{id:'short',label:'Coordination',days:'0,5'}]});
 one.options.transport.suggestReportWork=async()=>({suggestions:[line('Travail de coordination'),line('Travail de contrôle')]});
 await analyzeReportRows(one.options);assert.equal(one.results[0][1].length,1);assert.equal(one.analyses[0].leads,undefined);
});

test('a late project file outranks old files before the fifteen-file read limit',()=>{
 const files=Array.from({length:18},(_,i)=>new File(['test'],'ASTER_2025-12-02_'+i+'.pdf'));
 const relevant=new File(['test'],'ASTER_2026-10-03_Riunione.pdf');
 const picked=shortlistReportFiles([...files,relevant],scope);
 assert.equal(picked.length,15);assert.equal(picked[0],relevant);
});

test('even on transport timeout, supported work is recovered locally without implicitly assigning a consultant',async()=>{
 const f=fixture({sources:[source('one',{kind:'mail',direction:'sent',text:'Nous avons animé le COPIL du 09/10/2026.'}),
  source('two',{kind:'mail',direction:'sent',text:'Nous avons contrôlé les pièces justificatives.'})]});
 f.options.transport.suggestReportWork=async()=>{throw new DOMException('signal timed out','TimeoutError');};
 await analyzeReportRows(f.options);
 assert.equal(f.analyses[0].groundedCount,2);assert.deepEqual(f.results,rows.map(row=>[row.id,[]]));
 assert.deepEqual(new Set(f.analyses[0].leads.slice(0,2).flatMap(item=>item.sourceIds)),new Set(['one','two']));
});

test('one project-wide request for four BPU rows; two distinct activities with unresolved roles require manual allocation',async()=>{
 const sources=[source('minutes',{title:'ASTER · COPIL et COTECH',text:'Nous avons animé le comité à Bonifacio.'}),source('report',{text:'Nous avons transmis le rapport partenaire RP.1.'})];
 const f=fixture({sources});
 const first=line('Animation du comité à Bonifacio.',['minutes']),second=line('Transmission du rapport partenaire RP.1.',['report']);
 f.options.transport.suggestReportWork=async input=>{f.calls.push(input);return {suggestions:[first,second,first],leads:[{text:first.text,sourceIds:['minutes']}]};};
 await analyzeReportRows(f.options);
 assert.equal(f.calls.length,1);for(const row of rows)assert.ok(f.calls[0].scope.intervention.includes(row.label));
 assert.deepEqual(f.progress,[[0,1],[1,1]]);assert.deepEqual(f.analyses[0].leads,[first,second].map(({text,sourceIds})=>({text,sourceIds})));
 assert.deepEqual(f.results,rows.map(row=>[row.id,[]]));assert.deepEqual(f.errors,[]);
});

test('only an explicitly supported intervention is suggested and differing roles or duplicate fee labels stay unassigned',async()=>{
 const doc=source('report',{kind:'mail',direction:'sent',text:'Corse · Sénior : nous avons transmis le rapport financier.'});
 const sent=line('Transmission du rapport financier.',['report']);
 async function assign(targets,src=doc){
  const f=fixture({sources:[src],rows:targets});f.options.transport.suggestReportWork=async()=>({suggestions:[sent]});await analyzeReportRows(f.options);return f;
 }
 const assigned=await assign(rows);assert.deepEqual(assigned.results.find(([id])=>id==='bpu1'),['bpu1',[sent]]);assert.equal(assigned.analyses[0].leads,undefined);
 const duplicate=await assign([...rows,{id:'extra',label:rows[1].label}]);assert.equal(duplicate.analyses[0].leads[0].text,sent.text);
 const unrelated=await assign(rows,{...doc,text:'Le COPIL à Bonifacio a réuni des consultants junior et sénior. Nous avons transmis le rapport financier.'});assert.equal(unrelated.analyses[0].leads[0].text,sent.text);
 const future=await assign(rows,{...doc,text:'Corse · Sénior : demain nous transmettrons le rapport financier. Le rapport financier a été transmis par un autre consultant.'});assert.equal(future.analyses[0].leads[0].text,sent.text);
 const received=await assign(rows,{...doc,direction:'received'});assert.equal(received.analyses[0].leads[0].text,sent.text);
 const singleFee=await assign([rows[1]],{...doc,text:'Nous avons transmis le rapport financier.'});assert.equal(singleFee.analyses[0].leads[0].text,sent.text);
});

test('local, OneDrive and Outlook sources lose private details before any request, without modifying local evidence',async()=>{
 const work='COPIL du 15/10/2026 · IF MARITTIMO 123456 · 18 250,00 € · RP12 avec deux mots · COTECH 02-05-2026 10:00';
 const sources=['file:local','drive:folder','mail:outlook'].map(id=>source(id,{
  kind:id.startsWith('mail')?'mail':'file',title:'ASTER — Contact@example.test — '+id,
  text:[work,'FR0000000000000000000000000','2 00 01 2B 000 000 00','https://example.test/PRIVATE-LINK','06.00.00.00.00','Clé API : PRIVATE-CODE'].join('\n')
 }));
 const f=fixture({scope:{...scope,otherTerms:['Autre projet contact@example.test']},sources,rows:[{id:'one',label:'Contrôle privé contact@example.test'}]});
 await analyzeReportRows(f.options);
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].sources.length,3);
 assert.doesNotMatch(JSON.stringify(f.calls),/PRIVATE-|example\.test|FR00|2B 000|06\.00/);
 for(const item of f.calls[0].sources)assert.ok(item.text.includes(work));
 for(const item of sources)assert.match(item.text,/PRIVATE-CODE/);
});

test('scope, dates, source identity and private browser metadata are checked once across disjoint batches',async()=>{
 const inputs=[...routine(32),source('copy',{...routine(1)[0],id:'copy'}),source('late',{date:'2027-01-03'}),source('early',{date:'2026-09-30'}),source('other',{title:'Régularisation',text:'Autre projet'}),source('indirect',{title:'CRF',text:'Nous avons transmis le compte rendu financier.',projectEvidence:{kind:'folder',reference:'ASTER',graphId:'PRIVATE-GRAPH-ID'}})];
 inputs.push(source('italian',{kind:'mail',direction:'sent',title:'Aggiornamento tecnico',text:'Abbiamo partecipato al comitato tecnico.',projectEvidence:{kind:'folder',reference:'ASTER'}}));
 const f=fixture({sources:inputs});await analyzeReportRows(f.options);
 const flat=f.calls.flatMap(input=>input.sources);
 assert.equal(f.calls.length,2);assert.equal(flat.length,34);assert.equal(new Set(flat.map(s=>s.id)).size,34);
 assert.deepEqual(flat.slice(0,2).map(s=>s.id),['indirect','italian']);assert.deepEqual(flat[0].projectEvidence,{kind:'folder',reference:'ASTER'});assert.ok(flat.some(s=>s.direction==='received'));
 assert.doesNotMatch(JSON.stringify(flat),/PRIVATE-|"copy"|"late"|"early"|"other"/);
 for(const call of f.calls){assert.ok(call.sources.length<=30);assert.ok(call.sources.reduce((n,s)=>n+s.text.length,0)<=60_000);}
});

test('distinct dated work with identical short mail bodies keeps its own subject',async()=>{
 const shared={kind:'mail',direction:'sent',text:'Vous trouverez la version validée en pièce jointe.'};
 const f=fixture({sources:[source('logo',{...shared,title:'ASTER — logo du projet'}),source('programme',{...shared,title:'ASTER — programme du séminaire'}),source('copy',{...shared,title:'ASTER — logo du projet'})]});
 await analyzeReportRows(f.options);assert.deepEqual(f.calls[0].sources.map(item=>item.id),['logo','programme']);
});

test('dense long evidence is sent in smaller bounded batches and complete sources preserve their context',async()=>{
 const sources=Array.from({length:34},(_,i)=>source('act-'+i,{text:'Contexte de début. '+('Texte explicatif. '.repeat(205))+'\nNous avons transmis le rapport financier '+i+'.'}));
 const f=fixture({sources});await analyzeReportRows(f.options);
 assert.ok(f.calls.length>=3);assert.equal(f.calls.flatMap(c=>c.sources).length,34);
 for(const {sources:items} of f.calls){assert.ok(items.length<=16);assert.ok(items.reduce((n,s)=>n+s.text.length,0)<=60_000);for(const s of items)assert.equal(s.text,sources.find(v=>v.id===s.id).text);}
});

test('long identity and activity at the end remain contiguous; shifted and indirect evidence always require re-reading',async()=>{
 const target={...scope,project:'UNIT-MAB',terms:['UNIT-MAB']};const tail='Notes fictives. '.repeat(420)+'\nNous avons transmis le dossier CRF du projet UNIT-MAB.';
 const near='x'.repeat(3990)+' UNIT-MAB : rapport transmis. '+'z'.repeat(250);
 const complete=source('complete',{title:'UNIT-MAB',text:'Le rapport de contrôle a été transmis.'});
 const f=fixture({scope:target,rows:[{id:'one',label:'Contrôle documentaire'}],sources:[source('late',{title:'Rapport',text:tail}),source('near',{title:'Rapport',text:near}),complete,
  source('indirect',{title:'Suivi financier',text:'Le dossier financier est finalisé.',projectEvidence:{kind:'folder',reference:'UNIT-MAB'}}),source('rival',{title:'Rapport',text:'Projet UNIT-MAB-2 : nous avons transmis le dossier.'})]});
 const direct=line('Transmission du rapport de contrôle.',['complete'],true),shifted=line('Transmission du dossier CRF.',['late'],true),indirect=line('Finalisation du dossier financier.',['indirect'],true);
 f.options.transport.suggestReportWork=async input=>{f.calls.push(input);return {suggestions:[direct,shifted,indirect]};};await analyzeReportRows(f.options);
 assert.deepEqual(f.results,[['one',[direct,{...shifted,confirmed:false},{...indirect,confirmed:false}]]]);assert.ok(f.calls[0].sources.every(s=>s.id!=='rival'));
 for(const [id,body] of [['late',tail],['near',near]]){const part=f.calls[0].sources.find(s=>s.id===id);assert.ok(body.includes(part.text));assert.ok(part.text.includes('UNIT-MAB'));assert.ok(part.text.length<=4000);}
});

test('empty subject-only replies retain distinct dated topics and unrelated provenance never reaches the proposal card',async()=>{
 const f=fixture({sources:[source('committee',{title:'ASTER COPIL du 15/10/2026',text:''}),source('finance',{title:'ASTER · CRF',text:''}),source('empty',{text:'OK'}),source('other',{date:'2025-11-03'})]});
 const lead={text:'Échanges relatifs au COPIL du 15/10/2026',sourceIds:['committee']};
 f.options.transport.suggestReportWork=async input=>{f.calls.push(input);return {leads:[lead,{text:'Autre piste',sourceIds:['other']}],suggestions:[line('Travail sans source.',['missing'])]};};
 await analyzeReportRows(f.options);assert.deepEqual(f.calls[0].sources.map(s=>s.id),['committee','finance']);assert.deepEqual(f.analyses[0].leads,[lead]);
});

test('a concrete suggestion replaces its covered generic topic while independent topics on the same document are kept',async()=>{
 const f=fixture({rows:[{id:'one',label:'Suivi du projet'}]});
 const bullet=line('Transmission du compte rendu financier.'),extra={text:'Échanges sur les pièces justificatives',sourceIds:['source']};
 f.options.transport.suggestReportWork=async()=>({suggestions:[bullet],leads:[{text:'Échanges sur le compte rendu financier',sourceIds:['source']},extra]});
 await analyzeReportRows(f.options);assert.deepEqual(f.results,[['one',[bullet]]]);assert.deepEqual(f.analyses[0].leads,[extra]);
});

test('evidence-backed rows keep up to six bullets and the remaining work stays available for allocation',async()=>{
 const f=fixture({rows:[{id:'one',label:'Suivi documentaire'}],sources:routine(38)});
 f.options.transport.suggestReportWork=async input=>({suggestions:input.sources.slice(0,6).map(s=>line('Contrôle document '+s.id,[s.id]))});
 await analyzeReportRows(f.options);assert.equal(f.results.at(-1)[1].length,6);assert.equal(f.analyses[1].leads.length,6);
});

test('the first timeout recovers sourced manual leads without waiting for subsequent provider calls',async()=>{
 const f=fixture({sources:[...routine(32),source('committee',{title:'ASTER COPIL du 15/10/2026',text:'Invitation à la réunion.'}),source('foreign',{date:'2025-01-01'})]});
 f.options.transport.suggestReportWork=async input=>{f.calls.push(input);throw new DOMException('signal timed out','TimeoutError');};
 await analyzeReportRows(f.options);assert.equal(f.calls.length,1);assert.equal(f.analyses.length,2);
 assert.deepEqual(f.analyses.flatMap(a=>a.sourceIds),[]);assert.equal(f.analyses.flatMap(a=>a.localSourceIds).length,33);
 assert.deepEqual(f.analyses.flatMap(a=>a.leads||[]),[{text:'Échanges relatifs au COPIL du 15/10/2026',sourceIds:['committee']}]);
 assert.deepEqual(f.results,rows.map(row=>[row.id,[]]));await analyzeReportRows(f.options);assert.equal(f.calls.length,2);
});

test('late edits cannot redirect a subsequent batch and all target hints fit the API length limit',async()=>{
 const d=pending(),longRows=Array.from({length:12},(_,i)=>({id:'row'+i,label:'Prestation longue '.repeat(15)+' fin '+i}));
 const docs=routine(32),f=fixture({rows:longRows,sources:docs});f.options.transport.suggestReportWork=input=>{f.calls.push(input);return f.calls.length===1?d.promise:Promise.resolve({suggestions:[]});};
 const work=analyzeReportRows(f.options);await turn();docs[31].text='Modified';longRows[0].label='Modified';f.options.scope.terms.push('Modified');d.resolve({suggestions:[]});await work;
 assert.equal(f.calls.length,2);assert.equal(f.calls[0].scope.intervention,f.calls[1].scope.intervention);assert.ok(f.calls[0].scope.intervention.length<=300);
 assert.doesNotMatch(JSON.stringify(f.calls),/Modified/);for(let i=0;i<12;i++)assert.ok(f.calls[0].scope.intervention.includes('fin '+i));assert.equal(scope.intervention,'Old scope label');
});

test('successful batches stay published if another batch fails; ordinary failures continue and auth/quota stop immediately',async()=>{
 const run=async status=>{
  const f=fixture({rows:[{id:'one',label:'Suivi du projet'}],sources:routine(62)});
  const error=Object.assign(new Error('Disponibilité fictive'),status?{status}:{});
  f.options.transport.suggestReportWork=async input=>{f.calls.push(input);if(f.calls.length===2)throw error;return {suggestions:[line('Travail '+f.calls.length,[input.sources[0].id])]};};
  const work=analyzeReportRows(f.options);
  if(status){await assert.rejects(work,e=>e===error);assert.equal(f.calls.length,2);assert.equal(f.results.at(-1)[1].length,1);}
  else{await work;assert.equal(f.calls.length,3);assert.equal(f.results.at(-1)[1].length,2);}
  assert.deepEqual(f.errors,[['',error.message]]);
 };
 for(const status of [undefined,401,403,429])await run(status);
});

test('session errors mentioning timeouts never fall back; cancelled requests never publish late results',async()=>{
 const auth=fixture();auth.options.transport.suggestReportWork=async()=>{throw Object.assign(Error('signal timed out'),{status:401});};
 await assert.rejects(analyzeReportRows(auth.options),{status:401});assert.equal(auth.analyses.length,0);
 for(const fail of [true,false]){
  const d=pending(),f=fixture({sources:routine(32)});f.options.transport.suggestReportWork=input=>{f.calls.push(input);return d.promise;};
  const work=analyzeReportRows(f.options);await turn();f.controller.abort();await assert.rejects(work,{name:'AbortError'});
  if(fail)d.reject(new DOMException('signal timed out','TimeoutError'));else d.resolve({suggestions:[line('Résultat tardif')]});await turn();
  assert.equal(f.calls.length,1);assert.deepEqual(f.analyses,[]);assert.deepEqual(f.results,[]);assert.deepEqual(f.errors,[]);assert.deepEqual(f.progress,[[0,2]]);
 }
});

test('blank rows, out-of-scope sources and pre-cancelled work send no requests',async()=>{
 for(const overrides of [{rows:[{id:'blank',label:' '}]},{sources:[source('out',{date:'2026-12-01'})]}]){
  const f=fixture(overrides);await analyzeReportRows(f.options);assert.deepEqual(f.calls,[]);assert.deepEqual(f.progress,[[0,0]]);
 }
 const f=fixture();f.controller.abort();await assert.rejects(analyzeReportRows(f.options),{name:'AbortError'});assert.deepEqual(f.calls,[]);assert.deepEqual(f.progress,[]);
});

test('cancellation from progress or result callbacks suppresses additional work immediately',async()=>{
 const start=fixture();start.options.onProgress=()=>start.controller.abort();await assert.rejects(analyzeReportRows(start.options),{name:'AbortError'});assert.deepEqual(start.calls,[]);
 const f=fixture({rows:[{id:'one',label:'Suivi du projet'}]});f.options.transport.suggestReportWork=async()=>({suggestions:[line('Action documentée') ]});f.options.onResult=()=>f.controller.abort();await assert.rejects(analyzeReportRows(f.options),{name:'AbortError'});assert.deepEqual(f.progress,[[0,1]]);
});

test('the real transport preserves a provider HTTP status as a global search error',async t=>{
 const previousWindow=globalThis.window;globalThis.window={dispatchEvent:()=>true};let requests=0;
 t.mock.method(globalThis,'fetch',async()=>{requests++;return Response.json({error:'Quota fictif atteint'},{status:429});});
 const transport=createBillingTransport({baseUrl:'https://synthetic.test',getSession:async()=>'synthetic-session',isActive:()=>true});
 try{
  const f=fixture({transport});await assert.rejects(analyzeReportRows(f.options),error=>error.status===429);assert.equal(requests,1);assert.deepEqual(f.errors,[['','Quota fictif atteint']]);assert.deepEqual(f.results,[]);
 }finally{transport.dispose();if(previousWindow===undefined)delete globalThis.window;else globalThis.window=previousWindow;}
});
