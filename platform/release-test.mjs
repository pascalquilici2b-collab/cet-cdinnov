import assert from 'node:assert/strict';
import {release,smoke} from './release.mjs';
import {requiredTables,requiredBindings} from './release-requirements.mjs';
// Cloudflare entièrement simulé : aucune requête réelle.
function fake({bindings=requiredBindings,tables=requiredTables,checks=[],pagesFail=false,lose=false}={}){
  const calls=[],state={worker:'v1',page:'p1'};let n=0;
  const api=async(method,route)=>{
    calls.push(method+' '+route);
    if(route.endsWith('/settings'))return {bindings:(lose&&state.worker==='v2'?bindings.slice(1):bindings).map(name=>({name}))};
    if(route.endsWith('/query'))return [{results:tables.map(name=>({name}))}];
    if(route.endsWith('/content')){state.worker='v2';return {};}
    if(route.endsWith('/rollback')){state.page='p1';return {};}
    if(route.endsWith('/deployments')){if(method==='POST'){state.worker='v1';return {};}return {deployments:[{versions:[{version_id:'v1',percentage:100}]}]};}
    return {canonical_deployment:{id:state.page}};
  };
  const args={api,script:'s',pages:'p',database:'d',worker:'x',index:'i',files:{},log(){},
    check:async()=>{if(checks[n++])throw Error('contrôle '+n);},
    publishPages:async()=>{if(pagesFail)throw Error('envoi');state.page='p2';}};
  return {calls,state,args};
}
let f=fake();await release(f.args);assert.deepEqual(f.state,{worker:'v2',page:'p2'});
for(const options of [{bindings:requiredBindings.slice(1)},{tables:[]},{checks:[1]}]){
  f=fake(options);await assert.rejects(release(f.args));
  assert.ok(!f.calls.some(call=>/^PUT|rollback|POST .*deployments/.test(call)),'Rien ne change si un prérequis manque');
}
for(const options of [{checks:[0,1]},{checks:[0,0,1]},{pagesFail:true},{lose:true}]){
  f=fake(options);await assert.rejects(release(f.args),/Versions précédentes restaurées/);
  assert.deepEqual(f.state,{worker:'v1',page:'p1'});
}
f=fake({checks:[0,1,1]});await assert.rejects(release(f.args),/INCOMPLET/);

const site=(over={})=>async url=>{
  const route=new URL(url).pathname;
  const [status,body]=over[route]||(route==='/'?[200,'CDI_PORTAL_START']:route.startsWith('/api')?[401,'{}']:[200,'a']);
  return new Response(body,{status,headers:{'Content-Security-Policy':'x'}});
};
const probe=(over,extra)=>smoke({site:'https://x.invalid',fetcher:site(over),attempts:1,...extra});
await probe({},{index:'CDI_PORTAL_START',files:{'a.js':'a'}});
await assert.rejects(probe({},{index:'autre'}),/livrable/);
await assert.rejects(probe({},{files:{'a.js':'b'}}),/a\.js/);
await assert.rejects(probe({'/api/v1/billing':[503,'{}']}),/503/);
await assert.rejects(probe({'/api/v1/billing':[200,'{}']}),/200/);
console.log('Publication : prérequis, contrôle et retour arrière vérifiés.');
