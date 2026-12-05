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

test('a project identity after or across the1950character prefix is retained in an original overlapping excerpt',async()=>{
 const target={project:'UNIT-MAB',terms:['UNIT-MAB'],start:'2026-10-01',end:'2026-10-31',intervention:''};
 const tail='Texte fictif sans nom de projet. '.repeat(80)+'Nous avons transmis le dossier CRF du projet UNIT-MAB.';
 const boundary='x'.repeat(1945)+' UNIT-MAB : dossier CRF transmis. '+ 'y'.repeat(250);
 const lookalike='x'.repeat(1941)+' UNIT-MAB-2 : autre projet.';
 const original=[source('tail',{title:'Compte rendu',text:tail}),source('boundary',{title:'Compte rendu',text:boundary}),source('lookalike',{title:'Compte rendu',text:lookalike}),source('outside',{title:'Compte rendu',text:tail,date:'2026-11-01'})];
 const snapshot=structuredClone(original),f=fixture({scope:target,sources:original});
 await analyzeReportRows(f.config);
 assert.equal(f.calls.length,2,'Each labelled row receives the late-identity sources instead of an empty result without an API call');
 for(const call of f.calls){
  assert.deepEqual(call.sources.map(item=>item.id),['tail','boundary']);
  for(const item of call.sources){const full=original.find(value=>value.id===item.id);assert.ok(item.text.length<=1950);assert.ok(full.text.includes(item.text),'Excerpt is contiguous original text, with no synthetic project identity');assert.match(item.text,/UNIT-MAB/);assert.equal(item.title,full.title);assert.equal(item.date,full.date);}
 }
 assert.deepEqual(original,snapshot,'Window selection never changes the loaded source pool');
});

test('matching original prefixes remain unchanged while fallback windows are ranked for each current intervention',async()=>{
 const target={project:'UNIT-MAB',terms:['UNIT-MAB'],start:'2026-10-01',end:'2026-10-31',intervention:''};
 const first='x'.repeat(1980)+' UNIT-MAB : Transmission CRF. ';
 const second=first+'x'.repeat(3650-first.length)+' UNIT-MAB : Vérification C1N. ';
 const text=second+'x'.repeat(4000-second.length);
 const prefix='UNIT-MAB : texte fictif. '+'x'.repeat(3900),f=fixture({scope:target,rows:[{id:'one',label:'Transmission CRF'},{id:'two',label:'Vérification C1N'}],sources:[source('late',{title:'Compte rendu',text}),source('prefix',{title:'Compte rendu',text:prefix})]});
 await analyzeReportRows(f.config);
 const firstWindow=f.calls[0].sources.find(item=>item.id==='late').text,secondWindow=f.calls[1].sources.find(item=>item.id==='late').text;
 assert.match(firstWindow,/Transmission CRF/);assert.doesNotMatch(firstWindow,/Vérification C1N/);
 assert.match(secondWindow,/Vérification C1N/);assert.doesNotMatch(secondWindow,/Transmission CRF/);
 for(const call of f.calls)assert.equal(call.sources.find(item=>item.id==='prefix').text,prefix.slice(0,1950));
});

test('proposals citing a shifted excerpt require manual confirmation',async()=>{
 const target={...scope,project:'UNIT-MAB',terms:['UNIT-MAB']};
 const tail='Travaux envisagés pour la prochaine réunion.\n'+'Document fictif sans référence. '.repeat(79)+'Dossier CRF du projet UNIT-MAB transmis.';
 const moved=source('tail',{title:'Réunion',text:tail}),complete=source('complete',{title:'UNIT-MAB',text:'Dossier administratif transmis.'});
 const full={text:'Dossier administratif transmis.',sourceIds:[complete.id],confirmed:true};
 const partial={text:'Dossier CRF transmis.',sourceIds:[moved.id,complete.id],confirmed:true};
 const f=fixture({scope:target,sources:[moved,complete],rows:[{id:'one',label:'Contrôle documentaire'}]});
 f.config.transport.suggestReportWork=async()=>({suggestions:[full,partial]});
 await analyzeReportRows(f.config);
 assert.deepEqual(f.results,[['one',[full,{...partial,confirmed:false}]]]);
 assert.equal(partial.confirmed,true);
});

test('a late source with a concrete activity makes the thirty-source batch ahead of routine emails',async()=>{
 const target={...scope,project:'UNIT-MAB',terms:['UNIT-MAB']};
 const routine=Array.from({length:30},(_,index)=>source('mail-'+index,{
  kind:'mail',title:'Projet UNIT-MAB · Contact '+index,text:'Bonjour, merci pour votre message. Référence du contact '+index+'.',direction:'sent'
 }));
 const action='Nous avons transmis le compte rendu financier à l’équipe.';
 const useful=source('completed',{kind:'mail',title:'Suivi administratif',direction:'sent',text:'Historique de l’échange sans action. '.repeat(60)+'\n\n'+action,projectEvidence:{kind:'folder',reference:'UNIT-MAB'}});
 const diagnostics={mode:'evidence',reason:'model_rejected',sources:30,modelAccepted:0,evidenceAccepted:1};
 const analyses=[],f=fixture({scope:target,sources:[...routine,useful],rows:[{id:'one',label:'Comptes rendus financiers'}],onAnalysis:value=>analyses.push(value)});
 f.config.transport.suggestReportWork=async input=>{f.calls.push(input);return {diagnostics,suggestions:[{text:'Transmission du compte rendu financier.',confirmed:true,sourceIds:['completed']}]};};
 await analyzeReportRows(f.config);
 const selected=f.calls[0].sources;
 assert.equal(selected.length,30);
 assert.equal(selected[0].id,'completed');
 assert.ok(selected[0].text.includes(action)&&selected[0].text.length<=1950&&useful.text.includes(selected[0].text));
 assert.deepEqual(analyses,[{sourceIds:selected.map(item=>item.id),diagnostics}]);
 assert.equal(f.results[0][1][0].confirmed,false,'A contextual or shifted excerpt stays manual');
});

test('duplicate messages and empty replies leave room for distinct dated activity',async()=>{
 const duplicate={title:'ASTER suivi',text:'Nous avons transmis le dossier administratif.',direction:'sent'};
 const f=fixture({sources:[source('original',duplicate),source('copy',duplicate),source('later',{...duplicate,date:'2026-10-12'}),source('empty',{text:'OK'})]});
 await analyzeReportRows(f.config);
 for(const {sources} of f.calls)assert.deepEqual(sources.map(item=>item.id),['original','later']);
});

test('precise subjects with an empty reply stay distinct and only scoped draft leads reach the editor',async()=>{
 const target={...scope,project:'UNIT-MAB',terms:['UNIT-MAB'],start:'2026-08-01',end:'2027-01-31'};
 const context={kind:'folder',reference:'UNIT-MAB'};
 const rows=[{id:'one',label:'Conduite de projet'}],analyses=[];
 const f=fixture({scope:target,rows,sources:[
  source('committee',{title:'UNIT-MAB · COPIL et COTECH du 23/11/2026',text:'',date:'2026-11-23',projectEvidence:context}),
  source('finance',{title:'Rendicontazione S4',text:'',date:'2026-11-23',projectEvidence:context}),
  source('generic',{title:'UNIT-MAB · Suite',text:'OK',date:'2026-11-23',projectEvidence:context}),
  source('outside',{title:'UNIT-MAB · COTECH',text:'',date:'2026-05-01',projectEvidence:context})
 ],onAnalysis:value=>analyses.push(value)});
 const lead={text:'Échanges relatifs au COPIL et au COTECH du 23/11/2026',sourceIds:['committee']};
 f.config.transport.suggestReportWork=async input=>{f.calls.push(input);return {suggestions:[],leads:[lead,{text:'Autre piste',sourceIds:['outside']}]};};
 await analyzeReportRows(f.config);
 assert.deepEqual(f.calls[0].sources.map(item=>item.id),['committee','finance']);
 assert.ok(f.calls[0].sources.every(item=>item.text===''));
 assert.deepEqual(analyses[0].leads,[lead]);
 assert.deepEqual(f.results,[['one',[]]]);
});

test('one analysis timeout recovers only scoped manual leads and avoids further network waits until the next search',async()=>{
 const analyses=[];
 const f=fixture({rows:['one','two','three','four'].map(id=>({id,label:'Suivi'})),sources:[
  source('committee',{title:'ASTER COPIL du 15/10/2026',text:'Invitation à la réunion.'}),
  source('outside',{title:'ASTER COTECH',date:'2025-10-10'}),
  source('unrelated',{title:'Autre client',text:'CRF transmis.'})
 ],onAnalysis:value=>analyses.push(value)});
 f.config.transport.suggestReportWork=async input=>{f.calls.push(input);throw new DOMException('signal timed out','TimeoutError');};
 await analyzeReportRows(f.config);
 assert.equal(f.calls.length,1);assert.equal(analyses.length,4);assert.deepEqual(f.errors,[]);
 for(const {sourceIds,leads,localSourceIds} of analyses){
  assert.deepEqual(sourceIds,[]);assert.deepEqual(localSourceIds,['committee']);
  assert.deepEqual(leads,[{text:'Échanges relatifs au COPIL du 15/10/2026',sourceIds:['committee']}]);
 }
 assert.deepEqual(f.results.map(([,items])=>items),[[],[],[],[]]);
 await analyzeReportRows(f.config);assert.equal(f.calls.length,2);
});

test('a session error mentioning timeout is never turned into a local suggestion',async()=>{
 const analyses=[],f=fixture({onAnalysis:entry=>analyses.push(entry)});
 f.config.transport.suggestReportWork=async()=>{throw Object.assign(new Error('signal timed out'),{status:401});};
 await assert.rejects(analyzeReportRows(f.config),{status:401});assert.deepEqual(analyses,[]);assert.deepEqual(f.results,[]);
});

test('cancellation while waiting for an analysis timeout suppresses the local fallback',async()=>{
 const pendingRequest=pending(),analyses=[];
 const f=fixture({onAnalysis:entry=>analyses.push(entry)});
 f.config.transport.suggestReportWork=()=>pendingRequest.promise;
 const work=analyzeReportRows(f.config);
 await turn();f.controller.abort();pendingRequest.reject(new DOMException('signal timed out','TimeoutError'));
 await assert.rejects(work,{name:'AbortError'});
 assert.deepEqual(analyses,[]);assert.deepEqual(f.results,[]);
});

test('indirect project references are preserved without private metadata and prevent preselection even from an older response',async()=>{
 const indirect=source('indirect',{title:'Suivi administratif',text:'Dossier CRF transmis.',kind:'mail',direction:'sent',projectEvidence:{kind:'folder',reference:'ASTER',graphId:'PRIVATE-GRAPH-ID'}}),direct=source('direct');
 const full={text:'Dossier CRF transmis.',sourceIds:[direct.id],confirmed:true},contextual={...full,sourceIds:[indirect.id]},mixed={...full,sourceIds:[direct.id,indirect.id]};
 const f=fixture({rows:[{id:'one',label:'Transmission du dossier'}],sources:[indirect,direct]});
 f.config.transport.suggestReportWork=async input=>{f.calls.push(input);return {suggestions:[full,contextual,mixed]};};
 await analyzeReportRows(f.config);
 assert.equal(f.calls[0].sources.length,2);const sent=f.calls[0].sources.find(s=>s.id===indirect.id);assert.deepEqual(sent.projectEvidence,{kind:'folder',reference:'ASTER'});assert.equal(sent.direction,'sent');assert.equal(sent.text,indirect.text);
 assert.doesNotMatch(JSON.stringify(f.calls[0]),/PRIVATE-SENDER|PRIVATE-TIMESTAMP|PRIVATE-GRAPH-ID/);
 assert.deepEqual(f.results,[['one',[full,{...contextual,confirmed:false},{...mixed,confirmed:false}]]]);assert.equal(contextual.confirmed,true);
 const bad=fixture({sources:[source('rival',{title:'Projet BETA',text:'Dossier CRF transmis.',projectEvidence:{kind:'conversation',reference:'ASTER'}}),source('wrong',{title:'Suivi',text:'Dossier CRF transmis.',projectEvidence:{kind:'attachment',reference:'BETA'}})]});await analyzeReportRows(bad.config);assert.equal(bad.calls.length,0);
});

test('indirect context is snapshotted for the entire batch and never prepended as an activity quote',async()=>{
 const first=pending(),contextual=source('indirect',{title:'Suivi administratif',text:'Dossier CRF transmis.',projectEvidence:{kind:'correspondents',reference:'ASTER'}}),f=fixture({sources:[contextual]});
 f.config.transport.suggestReportWork=input=>{f.calls.push(input);return f.calls.length===1?first.promise:Promise.resolve({suggestions:[]});};
 const work=analyzeReportRows(f.config);await turn();contextual.projectEvidence.reference='BETA';contextual.projectEvidence.kind='folder';contextual.text='Changed private content';first.resolve({suggestions:[]});await work;
 assert.equal(f.calls.length,2);for(const call of f.calls){assert.deepEqual(call.sources[0].projectEvidence,{kind:'correspondents',reference:'ASTER'});assert.equal(call.sources[0].text,'Dossier CRF transmis.');}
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
