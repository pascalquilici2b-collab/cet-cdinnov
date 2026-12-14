import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
const {outputFiles}=await build({entryPoints:['platform/billing-engagement-analysis.ts'],bundle:true,format:'esm',platform:'node',write:false});
const {analyzeEngagement,verifyEngagementFacts}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
async function analyze(text,facts){
 // Keep the original negative model-claim assertions independent from the new
 // deterministic recovery of other, genuinely labelled source values.
 return verifyEngagementFacts(text,{facts}).fields;
}
const fact=(field,value,quote=value)=>({field,value,quote});
async function endpoint(text,{facts=[],output,error,missingAI=false,quota=false,partial=false}={}){
 let calls=0,reservations=0;
 const db={prepare(){reservations++;return {bind(){return {async first(){return quota?null:{reserved:1};}};}};}};
 const env=missingAI?{}:{MARKETS_AI:{async run(){calls++;if(error)throw error;return output??{response:JSON.stringify({facts})};}}};
 const response=await analyzeEngagement(new Request('https://local/api/v1/billing/engagement-analysis',{method:'POST',body:JSON.stringify({text,...(partial?{partial:true}:{})})}),db,env,(status,body)=>({status,...body}));
 return {...response,calls,reservations};
}
const frenchOrder='BON DE COMMANDE\nN° du bon de commande : BC-FR-FICTIF-043\nDate de commande : 04/12/2026\nMarché n° : M-UI-FICTIF\nMontant total hors taxes : 12 345,67 EUR\nService destinataire : Service Démonstration\nN° d\'engagement Chorus : ENG-FR-008\nAutre référence : DOSSIER-FR-003';
const frenchFields={reference:'BC-FR-FICTIF-043',date:'2026-12-04',marketReference:'M-UI-FICTIF',amountMinor:1234567,serviceCode:'Service Démonstration',engagement:'ENG-FR-008',otherReference:'DOSSIER-FR-003'};

test('exact but misattributed buyer, object and service quotations do not become market or service references',async()=>{
 const text='Bon de commande fictif.\nAcheteur : Commune Fictive de Démonstration\nObjet : Assistance et entretien du site de démonstration\nService Chorus : SVC-FICTIF-A.\n';
 const fields=await analyze(text,[fact('marketReference','Objet : Assistance et entretien du site de démonstration'),fact('serviceCode','Commune Fictive de Démonstration','Acheteur : Commune Fictive de Démonstration'),fact('marketReference','SVC-FICTIF-A','Service Chorus : SVC-FICTIF-A.')]);
 assert.deepEqual(fields,{});
});

test('bare-value quotes retain qualified market and service references from their actual source lines',async()=>{
 for(const [marketLabel,serviceLabel]of [['Référence du marché :','Service Chorus :'],['Contrat n°','Code service :'],['N° de marché :','Service destinataire :'],['Marché :','Service :'],['Réf. contrat :','Service gestionnaire :']]){
  const text=marketLabel+' MARCHE-FICTIF-26\n'+serviceLabel+' PORT DE PLAISANCE FICTIF\n';
  assert.deepEqual(await analyze(text,[fact('marketReference','MARCHE-FICTIF-26'),fact('serviceCode','PORT DE PLAISANCE FICTIF')]),{marketReference:'MARCHE-FICTIF-26',serviceCode:'PORT DE PLAISANCE FICTIF'});
 }
});

test('a neighboring label or qualified text elsewhere in a multiline quote cannot qualify the wrong row',async()=>{
 const text='Référence du marché : MARCHE-FICTIF-26\nObjet : Assistance fictive\nService Chorus : SVC-FICTIF-01\nAcheteur : Commune Fictive\nContrat :\nM-AUTRE-99\nService destinataire :\nCOMMUNE-AUTRE\n';
 assert.deepEqual(await analyze(text,[fact('marketReference','Assistance fictive',text),fact('serviceCode','Commune Fictive',text),fact('marketReference','M-AUTRE-99'),fact('serviceCode','COMMUNE-AUTRE')]),{});
});

test('cell labels do not qualify unrelated values later on the same row; genuine conflicting service values remain removed',async()=>{
 const text='Acheteur : Commune Fictive\tService Chorus : SVC-FICTIF-01\nObjet : Assistance au Service : AUTRE-COMMUNE\nService Chorus : SVC-FICTIF-A. Service Chorus : SVC-FICTIF-B.\n';
 assert.deepEqual(await analyze(text,[fact('serviceCode','SVC-FICTIF-01'),fact('marketReference','Commune Fictive'),fact('serviceCode','AUTRE-COMMUNE')]),{serviceCode:'SVC-FICTIF-01'});
 assert.deepEqual(await analyze(text,[fact('serviceCode','SVC-FICTIF-A'),fact('serviceCode','SVC-FICTIF-B')]),{});
});

test('PDF.js column separators retain only the immediately preceding qualified label',async()=>{
 for(const separator of [' | ','\t']){
  const text='Référence du marché'+separator+'MARCHE-FICTIF-26\nService Chorus :'+separator+'SVC-FICTIF-01\n';
  assert.deepEqual(await analyze(text,[fact('marketReference','MARCHE-FICTIF-26'),fact('serviceCode','SVC-FICTIF-01')]),{marketReference:'MARCHE-FICTIF-26',serviceCode:'SVC-FICTIF-01'});
  const unrelated='Contrat'+separator+'Objet'+separator+'FAUX-MARCHE\nService Chorus'+separator+'Acheteur'+separator+'COMMUNE-FAUSSE\nService Chorus'+separator+separator+'SVC-LOINTAIN\n';
  assert.deepEqual(await analyze(unrelated,[fact('marketReference','FAUX-MARCHE'),fact('serviceCode','COMMUNE-FAUSSE'),fact('serviceCode','SVC-LOINTAIN')]),{});
 }
});

test('HT amount belongs to its own total, not a neighboring TTC or unit price in an exact quotation',async()=>{
 for(const separator of [' | ','\t',' ; ']){
  const quote='Total HT : 1 000,00 EUR'+separator+'Total TTC : 1 200,00 EUR';
  assert.deepEqual(await analyze('Bon de commande fictif.\n'+quote,[fact('amountMinor',120000,quote)]),{});
  assert.deepEqual(await analyze('Bon de commande fictif.\n'+quote,[fact('amountMinor',100000,quote)]),{amountMinor:100000});
 }
 for(const text of ['Montant total HT : 1 260,00 EUR','Total HT | 1 260,00 EUR','Montant total : 1 260,00 EUR HT','Total hors taxes : 1.260,00 EUR'])assert.deepEqual(await analyze(text,[fact('amountMinor',126000,text)]),{amountMinor:126000});
 for(const text of ['Prix unitaire HT : 1 260,00 EUR','Total HT : 1 260,00 EUR TTC'])assert.deepEqual(await analyze(text,[fact('amountMinor',126000,text)]),{});
 const partial='Total HT : 10000,00 EUR | Prix unitaire HT : 1000 EUR';
 assert.deepEqual(await analyze(partial,[fact('amountMinor',100000,partial)]),{},'a shorter unrelated amount cannot borrow the prefix of the actual total');
});

test('order date and Chorus engagement keep their source role with bare-value quotations',async()=>{
 const text='Bon de commande fictif.\nDate de signature : 01/11/2026\nDate du bon de commande | 07/11/2026\nService Chorus : SVC-FICTIF-01\nN° d’engagement Chorus : ENG-FICTIF-42\n';
 assert.deepEqual(await analyze(text,[fact('date','2026-11-01','Date de signature : 01/11/2026'),fact('engagement','SVC-FICTIF-01','Service Chorus : SVC-FICTIF-01')]),{});
 assert.deepEqual(await analyze(text,[fact('date','2026-11-07','07/11/2026'),fact('engagement','ENG-FICTIF-42')]),{date:'2026-11-07',engagement:'ENG-FICTIF-42'});
 for(const date of ['2026-11-07','7 novembre 2026','07/11/2026']){
  const source='Bon de commande fictif.\nDate : '+date;
  assert.deepEqual(await analyze(source,[fact('date','2026-11-07',date)]),{date:'2026-11-07'});
 }
 const unrelated='Date du bon : 07/11/2026\nDate de livraison : 09/11/2026\nEngagement Chorus | Service | SVC-FICTIF-01';
 assert.deepEqual(await analyze(unrelated,[fact('date','2026-11-09',unrelated),fact('engagement','SVC-FICTIF-01')]),{});
 for(const heading of ['Facture F-FICTIVE-99','Signature','Bon pour accord','Devis DEV-FICTIF-42']){
  const attached='Bon de commande BC-FICTIF-42\nDate du bon : 01/10/2026\n'+heading+'\nDate : 07/11/2026';
  assert.deepEqual(await analyze(attached,[fact('date','2026-11-07','Date : 07/11/2026')]),{},'the closest document/section heading owns a generic date');
 }
 for(const separator of [' | ','\t']){
  const source='Bon de commande BC-FICTIF-42'+separator+'Date : 07/11/2026';
  assert.deepEqual(await analyze(source,[fact('date','2026-11-07','07/11/2026')]),{date:'2026-11-07'});
  for(const heading of ['Facture F-FICTIVE-99','Signature','Devis DEV-FICTIF-42']){
   const unrelated='Bon de commande BC-FICTIF-42\n'+heading+separator+'Date : 07/11/2026';
   assert.deepEqual(await analyze(unrelated,[fact('date','2026-11-07','Date : 07/11/2026')]),{});
  }
 }
});

test('empty, missing, unavailable, malformed and truncated models retain seven uniquely sourced French fields',async()=>{
 for(const options of [{},{missingAI:true},{error:Error('Unavailable')},{output:{response:'{broken'}},{output:{finish_reason:'length',response:'{broken'}},{quota:true}]){
  const result=await endpoint(frenchOrder,options);assert.equal(result.status,200);assert.deepEqual(result.fields,frenchFields);
  if(options.missingAI||options.quota)assert.equal(result.calls,0);
 }
});

test('partial OCR skips whole uncertain rows and never calls or reserves AI',async()=>{
 const text=frenchOrder.replace('BC-FR-FICTIF-043','BC-FR-FICTIF-043 [incertain : fin du numéro]').replace('12 345,67 EUR','12 345,67 EUR [[illisible]]');
 const result=await endpoint(text,{partial:true});assert.equal(result.status,200);assert.equal(result.calls,0);assert.equal(result.reservations,0);
 const expected={...frenchFields};delete expected.reference;delete expected.amountMinor;assert.deepEqual(result.fields,expected);
 for(const text of ['N° de commande : [illisible]\nBC-FICTIF-01','N° de commande [incertain]\nBC-FICTIF-01','Service Chorus | [incertain] SVC-FICTIF-01'])assert.deepEqual((await endpoint(text,{partial:true})).fields,{});
});

test('long readings are fully parsed without truncation, model call or budget mutation',async()=>{
 const result=await endpoint('Texte sans champ.\n'.repeat(1400)+frenchOrder);assert.equal(result.status,200);assert.deepEqual(result.fields,frenchFields);assert.equal(result.calls,0);assert.equal(result.reservations,0);
});

test('a trailing prose sentence does not become part of a purchase reference or veto the exact model quote',async()=>{
 const text='Bon BC-TEST.02. Document fictif pour validation.';
 const facts=[fact('reference','BC-TEST.02','Bon BC-TEST.02.')];
 for(const options of [{facts},{partial:true}]){
  assert.equal((await endpoint(text,options)).fields.reference,'BC-TEST.02');
  assert.equal((await endpoint(text+'\nBon BC-DIFFERENT',options)).fields.reference,undefined);
  assert.equal((await endpoint(text+' [incertain]',options)).fields.reference,undefined);
 }
 assert.equal((await endpoint('Bon BC-TEST.02. Bon BC-DIFFERENT',{facts})).fields.reference,undefined);
});

test('valid model fields are supplemented, while model/source disagreement and raw ambiguity veto the field',async()=>{
 const result=await endpoint(frenchOrder,{facts:[fact('date','2026-12-04','Date de commande : 04/12/2026')]});assert.deepEqual(result.fields,frenchFields);assert.equal(result.calls,1);
 const conflict=frenchOrder+'\nN° de commande : BC-AUTRE-044\nTotal HT : 999,00 EUR\nDate de commande : 05/12/2026';
 const ambiguous=await endpoint(conflict,{facts:[fact('reference','BC-FR-FICTIF-043','N° du bon de commande : BC-FR-FICTIF-043'),fact('amountMinor',1234567,'Montant total hors taxes : 12 345,67 EUR')]});
 assert.equal(ambiguous.fields.reference,undefined);assert.equal(ambiguous.fields.amountMinor,undefined);assert.equal(ambiguous.fields.date,undefined);assert.equal(ambiguous.fields.engagement,'ENG-FR-008');
 const unrelated='Acheteur : CLIENT-FICTIF-01\nFacture : F-CLIENT-001';assert.deepEqual(await analyze(unrelated,[fact('reference','CLIENT-FICTIF-01',unrelated),fact('reference','F-CLIENT-001',unrelated)]),{});
});

test('typical ordinal, date, H.T. and thin-space labels preserve exact source digits',async()=>{
 for(const label of ['N° de commande','Référence bon de commande','Référence du bon de commande','Commande n°','Bon de commande n°'])assert.equal((await endpoint('BON DE COMMANDE\n'+label+' : BC-FICTIF-123',{partial:true})).fields.reference,'BC-FICTIF-123');
 for(const label of ['Date d’émission du bon de commande','Date d\'émission','Date de commande'])assert.equal((await endpoint('BON DE COMMANDE\n'+label+' : 4 décembre 2026',{partial:true})).fields.date,'2026-12-04');
 for(const space of [' ','\u00a0','\u202f','\u2009'])assert.equal((await endpoint('BON DE COMMANDE\nTotal H.T. : 12'+space+'345,67 EUR',{partial:true})).fields.amountMinor,1234567);
 for(const text of ['Total TTC : 120,00 EUR','Prix unitaire HT : 120,00 EUR','Sous-total HT : 120,00 EUR','Total HT : 120,00 EUR TTC','Total HT : 100 EUR ou 120 EUR','Date de commande : 31/02/2026','Facture F-FICTIVE-01\nDate d’émission : 04/12/2026'])assert.deepEqual((await endpoint(text,{partial:true})).fields,{});
});

test('immediate vertical labels and aligned columns work without borrowing unrelated cells',async()=>{
 const vertical='Référence du bon de commande :\nBC-VERTICAL-01\nMontant total HT :\n100,00 EUR';
 assert.deepEqual((await endpoint(vertical,{partial:true})).fields,{reference:'BC-VERTICAL-01',amountMinor:10000});
 const table='BON DE COMMANDE\nN° de commande | Date de commande | Total HT\nBC-TABLE-01 | 04/12/2026 | 100,00 EUR';
 assert.deepEqual((await endpoint(table,{partial:true})).fields,{reference:'BC-TABLE-01',date:'2026-12-04',amountMinor:10000});
 for(const text of ['Service Chorus | | SVC-LOINTAIN','Service Chorus | Acheteur | COMMUNE-FAUSSE','Service Chorus | Objet : Assistance fictive','Service Chorus : SVC-A. Service Chorus : SVC-B.','N° de commande :\nDate de commande :\nBC-LOINTAIN','N° de commande :\n\nBC-LOINTAIN'])assert.deepEqual((await endpoint(text,{partial:true})).fields,{});
});

test('normalized model quotations restore exact source role and never match changed digits',async()=>{
 const text='Montant total HT | 12\u202f345,67 EUR\nDate de commande | 04/12/2026';
 assert.deepEqual(await analyze(text,[fact('amountMinor',1234567,'Montant total HT : 12 345,67 EUR'),fact('date','2026-12-04','Date de commande : 04/12/2026')]),{amountMinor:1234567,date:'2026-12-04'});
 assert.deepEqual(await analyze(text,[fact('amountMinor',1234568,'Montant total HT : 12 345,68 EUR')]),{});
 assert.deepEqual(await analyze('Total HT : 123,00 EUR [incertain]',[fact('amountMinor',12300,'Total HT : 123,00 EUR')]),{});
 const verified=verifyEngagementFacts(text,{facts:[fact('amountMinor',1234567,'Montant total HT : 12 345,67 EUR')]});assert.equal(verified.quotes.amountMinor,'Montant total HT | 12\u202f345,67 EUR');assert.ok(text.includes(verified.quotes.amountMinor));
});
