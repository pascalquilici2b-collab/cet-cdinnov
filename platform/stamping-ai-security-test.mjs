import assert from 'node:assert/strict';
import {build} from 'esbuild';

const bundle=await build({entryPoints:['platform/stamping-ai.ts'],bundle:true,format:'esm',platform:'node',write:false});
const {stampingSuggestions}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const syntheticBank='FR7600000000000000000000000',syntheticNir='1-00-01-2A-000-000-00';
let prompts=[],reservations=0;
const db={prepare(){return {bind(){return {async first(){reservations++;return {reserved:1};}};}};}};
const env={MARKETS_AI:{async run(model,input){prompts.push(input);return {response:JSON.stringify({suggestions:[
 {field:'employee_ref',value:'SAL-TEST',quote:'Matricule : SAL-TEST'},
 {field:'period',value:'2026-01',quote:'Période : 2026-01'},
 {field:'employee_ref',value:'[identifiant retiré]',quote:'[identifiant retiré]'},
 {field:'supplier_ref',value:'nombre',quote:'nombre'},
 {field:'invoice_number',value:'F-HORS-LIMITE',quote:'Facture : F-HORS-LIMITE'},
 {field:'document_ref',value:'',quote:'Matricule : SAL-TEST'},
 {field:'supplier_ref',value:syntheticBank,quote:'Fournisseur : '+syntheticBank},
 {field:'allocation_amount',value:'999',quote:'Matricule : SAL-TEST'},
]})};}}};
const evidence=[
 {line:0,text:'Fournisseur : '+syntheticBank},
 {line:1,text:'Matricule : SAL-TEST '+syntheticNir},
 {line:2,text:'IBAN : '+syntheticBank},
 {line:3,text:'Total versé par l’employeur : 7 177,10 EUR'},
 {line:4,text:'Salaire brut chargé : 6241,43'},
 {line:5,text:'Période : 2026-01 — Coût employeur 5 321,99 €'},
 {line:6,text:'Fournisseur : DÉMO <test@example.invalid> +33 6 00 01 02 03'},
 {line:7,text:'Nom : FICTIF 04.00.01.02.03'},
 {line:8,text:'Salarié : Camille Fictive | Salaire brut chargé : 7812,63'},
 ...Array.from({length:38},(_,i)=>({line:9+i,text:'Période : 2026-01 '+'.'.repeat(200)})),
 {line:47,text:'Facture : F-HORS-LIMITE'},
];
const original=structuredClone(evidence);
const result=await stampingSuggestions(db,env,evidence);
assert.deepEqual(evidence,original);
assert.equal(result.status,'completed');
assert.deepEqual(result.suggestions,[{field:'employee_ref',value:'SAL-TEST',quote:'Matricule : SAL-TEST'},{field:'period',value:'2026-01',quote:'Période : 2026-01'}]);
const sent=JSON.stringify(prompts);
assert.ok(!sent.includes(syntheticBank)&&!sent.includes(syntheticNir));
assert.ok(sent.includes('SAL-TEST')&&sent.includes('[identifiant retiré]'));
assert.ok(sent.includes('Fournisseur : DÉMO')&&sent.includes('Période : 2026-01')&&sent.includes('Camille Fictive'));
for(const privateText of ['7 177,10','6241,43','321,99','7812,63','test@example.invalid','6 00 01 02 03','04.00.01.02.03','F-HORS-LIMITE'])assert.ok(!sent.includes(privateText));
const empty=await stampingSuggestions(db,env,[evidence[0],evidence[3],evidence[4]]);
assert.equal(empty.status,'unavailable');assert.equal(prompts.length,1);assert.equal(reservations,1);
console.log('AI egress: cached bank/social identifiers removed, useful evidence preserved, unsupported/ungrounded output rejected, no call for fully filtered input: PASS');
