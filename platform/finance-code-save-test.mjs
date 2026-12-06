import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('async function saveCodeAffaire('),html.indexOf('function delCodeAffaire('));
assert.ok(source.startsWith('async function saveCodeAffaire('));
const input={code1:26,code2:901,pilote:'QA',label:'Affaire fictive',client:'Client fictif',montantHT:4321.09,progress:17};
const selection={id:'8b44e8a7-b2a3-4f4f-9f62-dea172cd8f0b',invoices:[{key:'native:invoice-fictitious',revision:'invoice-version'}]};
function fixture(){
  const calls=[],codes=[],scope={alive:true},state={persisted:true,failPost:false,accepted:null};
  const api=async(path,request={})=>{
    calls.push({path,method:request.method||'GET',body:request.body&&JSON.parse(request.body)});
    if(request.method==='POST'){
      if(state.failPost)throw Object.assign(new Error('Cette facture a été modifiée.'),{status:409});
      return {attached:selection.invoices};
    }
    return {code:{id:'code-fictitious',revision:'accepted-code-version',record:state.accepted||codes.find(code=>code.id==='code-fictitious')},items:[]};
  };
  const context={codesAff:()=>codes,facturierAdmin:()=>true,uid:()=>{throw Error('Stable identifier required');},save:()=>calls.push({action:'save'}),cloudPush:async()=>state.persisted,financeCodeInvoiceRequest:api,closeModal:()=>calls.push({action:'close'}),toastSaved:()=>{},renderFacturier:()=>{},console};
  runInNewContext(source+'\nglobalThis.run=saveCodeAffaire;',context);
  const options={selection,guard:()=>{if(!scope.alive)throw Error('La session ou le formulaire a changé.');}};
  return {calls,codes,state,scope,context,options,run:context.run};
}
test('named code without invoice selection keeps its amount and closes normally',async()=>{
  const h=fixture();
  await h.run('code-fictitious',{...input,code1:null,code2:null},{guard:h.options.guard});
  assert.equal(h.codes.length,1);assert.equal(h.codes[0].montantHT,input.montantHT);
  assert.deepEqual(h.calls.map(call=>call.action||call.method),['save','close']);
});
test('selected invoices require a code part before any persistence',async()=>{
  const h=fixture();
  await assert.rejects(h.run('code-fictitious',{...input,code1:null,code2:null},h.options),/au moins une partie/);
  assert.equal(h.codes.length,0);assert.equal(h.calls.length,0);
});
test('server acknowledgement of the exact code is required before attaching',async()=>{
  const h=fixture();h.state.accepted={id:'code-fictitious',...input,montantHT:99};
  await assert.rejects(h.run('code-fictitious',input,h.options),/n’a pas été confirmé/);
  assert.equal(h.calls.filter(call=>call.method==='POST').length,0);
  assert.equal(h.calls.filter(call=>call.action==='close').length,0);
});
test('failed portal persistence never attaches and retries the same local code',async()=>{
  const h=fixture();h.state.persisted=false;
  await assert.rejects(h.run('code-fictitious',input,h.options),/n’a pas pu être enregistré/);
  assert.equal(h.calls.filter(call=>call.method).length,0);
  h.state.persisted=true;
  await h.run('code-fictitious',input,h.options);
  assert.equal(h.codes.length,1);assert.equal(h.codes[0].id,'code-fictitious');
});
test('partial attachment failure preserves the code and retry uses exact revisions and idempotence',async()=>{
  const h=fixture();h.codes.push({id:'code-fictitious',...input,unknown:{keep:true}});h.state.failPost=true;
  await assert.rejects(h.run('code-fictitious',input,{...h.options,existing:true}),/code affaire est enregistré.*sélection est conservée/);
  assert.equal(h.calls.filter(call=>call.action==='close').length,0);
  assert.equal(h.codes[0].montantHT,input.montantHT);assert.equal(h.codes[0].unknown.keep,true);
  h.state.failPost=false;await h.run('code-fictitious',input,{...h.options,existing:true});
  const bodies=h.calls.filter(call=>call.method==='POST').map(call=>call.body);
  assert.deepEqual(bodies,[{...selection,codeRevision:'accepted-code-version'},{...selection,codeRevision:'accepted-code-version'}]);
  assert.equal(h.codes.length,1);assert.equal(h.calls.filter(call=>call.action==='close').length,1);
});
test('closing or changing the session during persistence blocks all attachment requests',async()=>{
  const h=fixture();h.context.cloudPush=async()=>{h.scope.alive=false;return true;};
  await assert.rejects(h.run('code-fictitious',input,h.options),/session ou le formulaire a changé/);
  assert.equal(h.calls.filter(call=>call.method).length,0);assert.equal(h.calls.filter(call=>call.action==='close').length,0);
});
