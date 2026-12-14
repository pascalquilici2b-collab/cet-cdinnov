import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({entryPoints:['platform/stamping-layout-ai.ts'],bundle:true,format:'esm',platform:'node',write:false});
const {paymentLayoutSuggestions,safeLayoutSamples}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const bank='FR7600000000000000000000000',nir='1-00-01-2A-000-000-00';
const candidates=[{sheet:'Paie',rows:3,columns:5,cells:[{cell:'A1',row:0,column:0,text:'Projet ALPHA',kind:'text'},{cell:'B1',row:0,column:1,text:'IBAN '+bank,kind:'text'},{cell:'C1',row:0,column:2,text:'Agent '+nir,kind:'text'},{cell:'A2',row:1,column:0,text:'[nombre]',kind:'number'}]}];
assert.ok(!JSON.stringify(safeLayoutSamples(candidates)).includes(bank));assert.ok(!JSON.stringify(safeLayoutSamples(candidates)).includes(nir));
const [layout]=safeLayoutSamples([{...candidates[0],cells:[
 {cell:'A1',row:0,column:0,text:'Salaire brut chargé',kind:'text'},
 {cell:'B1',row:0,column:1,text:'Projet ALPHA – 1 056,38 EUR',kind:'text'},
 {cell:'C1',row:0,column:2,text:'Période : 2026-01',kind:'text'},
 {cell:'D1',row:0,column:3,text:'contact@example.invalid',kind:'text'},
]}]);
assert.deepEqual(layout.cells.map(c=>c.text),['Salaire brut chargé','Projet ALPHA – [nombre]','Période : 2026-01']);
let reservations=0,calls=0,answer={plans:[]};
const db={prepare(){return {bind(){return {async first(){reservations++;return {reserved:1};}};}};}};
const env={MARKETS_AI:{async run(_model,input){calls++;assert.ok(input.messages[0].content.includes('coût employeur'));assert.ok(!JSON.stringify(input).includes(bank));return {response:JSON.stringify(answer)};}}};
assert.equal((await paymentLayoutSuggestions(db,env,candidates,'RH')).status,'completed');
answer={plans:[{sheet:'table-1',orientation:'rows',header:0,mapping:{},fixed:{project_name:{cell:'A1',quote:'ALPHA'}}}]};
const restored=await paymentLayoutSuggestions(db,env,candidates,'RH');assert.equal(restored.plans.length,1);assert.equal(restored.plans[0].sheet,'Paie');
answer.plans[0].fixed.project_name.quote='Invented';
assert.equal((await paymentLayoutSuggestions(db,env,candidates,'RH')).status,'failed');
answer={plans:[{sheet:'table-1',amount:99999}]};
assert.equal((await paymentLayoutSuggestions(db,env,candidates,'RH')).status,'failed');
const quota={prepare(){return {bind(){return {async first(){return null;}};}};}};
assert.equal((await paymentLayoutSuggestions(quota,env,candidates,'RH')).status,'quota');
assert.equal(calls,4);assert.equal(reservations,4);
assert.equal((await paymentLayoutSuggestions(db,{},candidates,'RH')).status,'unavailable');
console.log('OK semantic layout: grounded references, no numeric output, sensitive identifier filtering, quota and unavailable fallback.');
