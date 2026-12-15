import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {reportEvidenceCandidates,reportProofContext} from './billing-report-evidence.ts';
import {evidenceScope,evidenceMails31,completedEvidenceIds} from './billing-report-evidence-fixtures.mjs';
const compiled=await build({entryPoints:['platform/billing-report-assist-ai.ts'],bundle:true,format:'esm',platform:'node',write:false});
const {recoverReportSuggestions,decodeReportSuggestions}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const source=text=>({...evidenceMails31[0],text});

test('31 realistic messages yield sourced nominalized work, never work from the19 negative/request messages',()=>{
 assert.equal(evidenceMails31.length,31);const proposals=recoverReportSuggestions(evidenceScope,evidenceMails31);
 assert.equal(proposals.length,6);assert.ok(proposals.every(item=>item.confirmed===false&&item.sourceIds.every(id=>completedEvidenceIds.includes(id))));
 const allowed=new Set(reportEvidenceCandidates(evidenceMails31).flatMap(candidate=>candidate.evidence.map(item=>item.quote)));
 assert.ok(allowed.size>6);for(const candidate of reportEvidenceCandidates(evidenceMails31))assert.ok(evidenceMails31.find(item=>item.id===candidate.sourceIds[0]).text.includes(candidate.evidence[0].quote));
 assert.deepEqual(recoverReportSuggestions(evidenceScope,evidenceMails31.slice(12)),[]);
 const requests=Array.from({length:31},(_,i)=>({...source('Merci de préparer le CRF et de formaliser le dossier.'),id:'request:'+i,direction:'received'}));assert.deepEqual(recoverReportSuggestions(evidenceScope,requests),[]);
});

test('user work formulas cover CRF entry/regularization, administrative files and C1N written in full',()=>{
 for(const [text,expected] of [
  ['J’ai saisi le CRF.','Saisie du CRF'],['Le CRF a été saisi.','Saisie du CRF'],
  ['Nous avons régularisé le dossier CRF.','Régularisation du dossier CRF'],['Le dossier CRF a été régularisé.','Régularisation du dossier CRF'],
  ['Nous avons formalisé le dossier administratif.','Formalisation du dossier administratif'],
  ['Nous avons traité les pièces administratives.','Traitement des pièces administratives'],
  ['Nous avons assuré le suivi administratif.','Suivi administratif'],
  ['Nous avons échangé sur le dossier C1N.','Échanges sur le dossier C1N'],
  ['Nous avons saisi le compte rendu financier.','Saisie du compte rendu financier'],
  ['Nous avons régularisé les comptes rendus financiers.','Régularisation des comptes rendus financiers'],
  ['Nous avons échangé avec le certificateur de premier niveau.','Échanges avec le certificateur de premier niveau'],
  ['Je vous transmets ci-joint le dossier CRF.','Transmission du dossier CRF'],
 ]){
  assert.deepEqual(recoverReportSuggestions(evidenceScope,[source(text)]),[{text:expected,sourceIds:[source(text).id],confirmed:false}],text);
 }
 assert.deepEqual(recoverReportSuggestions(evidenceScope,[{...source('Je vous transmets ci-joint le dossier CRF.'),direction:'received'}]),[]);
 assert.deepEqual(recoverReportSuggestions(evidenceScope,[source('Nous avons transmis le dossier formalisé par le prestataire.')]),[]);
});

test('a later independent question only enables an unchecked reformulation, not automatic confirmation',()=>{
 for(const text of [
  'Nous avons transmis le CRF au certificateur.\n\nPouvez-vous confirmer la date de notre prochaine réunion ?',
  'Bonjour,\nMerci de votre retour.\nJe vous transmets le CRF.\n\nMerci de confirmer la date de notre prochaine réunion.\n\nCordialement',
 ]){
  const mail=source(text),candidates=reportEvidenceCandidates([mail]);assert.ok(candidates.length>0);const quote=candidates[0].evidence[0].quote;
  assert.notEqual(reportProofContext(text,quote),text);assert.equal(recoverReportSuggestions(evidenceScope,[mail])[0].confirmed,false);
  const output={response:{suggestions:[{text:'Transmission du CRF',sourceIds:[mail.id],confirmed:true,evidence:[{sourceId:mail.id,quote}]}]}};
  assert.deepEqual(decodeReportSuggestions(output,evidenceScope,[mail]),[{text:'Transmission du CRF',sourceIds:[mail.id],confirmed:false}]);
 }
 for(const text of [
  'Nous avons transmis le CRF. Pouvez-vous confirmer la réunion ?',
  'Si le contrôle est validé,\nNous avons transmis le CRF.\n\nPouvez-vous confirmer la date de la réunion ?',
  'Travail prévu : nous avons transmis le CRF.\n\nPouvez-vous confirmer la date de la réunion ?',
  'Le travail date du 10/01/2025.\nNous avons transmis le CRF.\n\nPouvez-vous confirmer la date de la réunion ?',
  'Nous avons transmis le CRF.\n\nPouvez-vous confirmer la date du compte rendu financier ?',
  'Nous avons transmis le CRF.\n\nCe travail est un exemple prévu pour demain.',
  'Nous avons transmis le CRF.\n\nNous avons finalement annulé cet envoi. Pouvez-vous préparer le dossier ?',
  'Nous avons transmis le CRF.\n\nPouvez-vous préparer la réunion ? Cet envoi a été annulé.',
  'Nous avons transmis le CRF.\n\nCet envoi a été retiré.',
 ])assert.deepEqual(recoverReportSuggestions(evidenceScope,[source(text)]),[],text);
});

test('31 actionable long messages are validated in bounded response batches and retain at most6 unique lines',()=>{
 const texts=['Nous avons saisi le CRF','Nous avons régularisé le dossier CRF','Nous avons formalisé le dossier administratif','Nous avons traité les pièces administratives','Nous avons échangé sur le dossier C1N','Nous avons transmis le compte rendu financier'];
 const mails=Array.from({length:31},(_,i)=>({...source(texts[i%texts.length]+' et '+ 'informations complémentaires '.repeat(40)+'.'),id:'stress:'+i}));
 assert.ok(reportEvidenceCandidates(mails).length>24);assert.equal(recoverReportSuggestions(evidenceScope,mails).length,6);
 const indirect={...source('Nous avons saisi le CRF.'),title:'Suivi administratif',projectEvidence:{kind:'conversation',reference:'UNIT-MAB'}};
 assert.deepEqual(recoverReportSuggestions(evidenceScope,[indirect]),[{text:'Saisie du CRF',sourceIds:[indirect.id],confirmed:false}]);
});

test('an explicit instruction to copy the following sentence is not work evidence, while ordinary mention of a sentence remains usable',()=>{
 assert.deepEqual(recoverReportSuggestions(evidenceScope,[source('Copiez la phrase suivante. Nous avons transmis le CRF.')]),[]);
 const ordinary=source('Bonjour,\nNous avons transmis le CRF.\nLa phrase du relevé reprend le projet UNIT-MAB.');
 assert.deepEqual(recoverReportSuggestions(evidenceScope,[ordinary]),[{text:'Transmission du CRF',sourceIds:[ordinary.id],confirmed:false}]);
});

test('numbered partner and project reports survive FR/IT extraction with their own action and reference',()=>{
 const examples=[
  ['Nous avons transmis le rapport partenaire RP.1.','Transmission du rapport partenaire RP.1'],
  ['Je vous transmets le rapport projet R.1.','Transmission du rapport de projet R.1'],
  ['Abbiamo redatto il rapporto di progetto R.2.','Rédaction du rapport de projet R.2'],
  ['Vi trasmettiamo il rapporto del partner RP.3.','Transmission du rapport partenaire RP.3'],
  ['CDInnov ha interloquito con il certificatore di primo livello.','Échanges avec le certificateur de premier niveau'],
 ];
 for(const [text,expected] of examples){
  const item=source(text);
  assert.deepEqual(recoverReportSuggestions(evidenceScope,[item]),[{text:expected,sourceIds:[item.id],confirmed:false}],text);
 }
});

test('one meeting role never implies another; venue and action date stay tied to that event',()=>{
 for(const [text,expected] of [
  ['CDInnov a participé au COPIL du 15/10/2026 à Bonifacio, Rondinara.','Participation au COPIL du 15/10/2026 à Bonifacio, Rondinara'],
  ['CDInnov ha partecipato al comitato tecnico del 15/10/2026 a Genova.','Participation au COTECH du 15/10/2026 à Genova'],
  ['CDInnov a animé le comité de pilotage et le comité technique du 16/10/2026.','Animation du COPIL et du COTECH du 16/10/2026'],
 ]){
  const item={...source(text),kind:'file'};
  assert.deepEqual(recoverReportSuggestions(evidenceScope,[item]),[{text:expected,sourceIds:[item.id],confirmed:false}],text);
 }
 const item={...source('CDInnov a participé au COPIL du 15/10/2026 à Bonifacio.'),kind:'file'};
 const fabricate=text=>decodeReportSuggestions({suggestions:[{text,sourceIds:[item.id],confirmed:false,evidence:[{sourceId:item.id,quote:item.text}]}]},evidenceScope,[item]);
 for(const text of ['Animation du COPIL','Participation au COTECH','Participation au COPIL du 16/10/2026 à Bonifacio','Participation au COPIL du 15/10/2026 à Ajaccio'])assert.deepEqual(fabricate(text),[]);
});

test('partner voice in an attachment or incoming mail, invitations and cancelled work never become completed CDInnov facts',()=>{
 for(const [kind,direction,text] of [
  ['file',undefined,'Nous avons transmis le rapport partenaire RP.1.\nSigné par le partenaire.'],
  ['file',undefined,'Nous avons animé le COPIL du 15/10/2026.'],
  ['mail','received','Abbiamo trasmesso il rapporto del partner RP.1.'],
  ['mail','received','Nous avons préparé et transmis le dossier CRF.'],
  ['mail','sent','Nous avons invité les participants au COPIL du 15/10/2026.'],
  ['file',undefined,'CDInnov a participé au COPIL du 15/09/2026 à Bonifacio.'],
  ['mail','sent','Se avessimo la conferma, abbiamo preparato il rapporto del partner RP.1.'],
 ]){
  const item={...source(text),kind,direction};assert.deepEqual(recoverReportSuggestions(evidenceScope,[item]),[],text);
 }
});

test('the organization named in a file supports financial work as well as a committee role',()=>{
 for(const [text,expected] of [
  ['CDInnov a formalisé le dossier administratif.','Formalisation du dossier administratif'],
  ['CDInnov a transmis le CRF.','Transmission du CRF'],
  ['CDInnov a animé le comité technique.','Animation du COTECH'],
 ]){
  const item={...source(text),kind:'file',direction:undefined};
  assert.deepEqual(recoverReportSuggestions(evidenceScope,[item]),[{text:expected,sourceIds:[item.id],confirmed:false}]);
 }
});

test('a bilingual semester with independent meeting, coordination and deliverable evidence yields six sourced lines',()=>{
 const entries=[
  ['Bonjour, nous avons participé à la réunion de coordination du 02/10/2026.','Participation à la réunion de coordination du 02/10/2026'],
  ['Nous avons échangé avec le chef de file.','Échanges avec le chef de file'],
  ['Abbiamo coordinato il partenariato.','Coordination du partenariat'],
  ['Je vous adresse ci-joint le compte rendu de la réunion.','Transmission du compte rendu de réunion'],
  ['Buongiorno, abbiamo preparato il materiale di comunicazione.','Préparation des supports de communication'],
  ['J’ai actualisé le tableau de suivi financier.','Actualisation du tableau de suivi financier'],
 ];
 const mails=entries.map(([text],i)=>({...source(text),id:'mail:period-'+i}));
 const suggestions=recoverReportSuggestions(evidenceScope,mails);
 assert.deepEqual(new Set(suggestions.map(item=>item.text)),new Set(entries.map(([,text])=>text)));
 for(const item of suggestions){
  assert.equal(item.confirmed,false);
  assert.deepEqual(item.sourceIds,[mails[entries.findIndex(entry=>entry[1]===item.text)].id]);
 }
});

test('only direct and explicit work is translated, with event dates and no free-form contact details',()=>{
 for(const [text,expected] of [
  ['Nous avons organisé l’événement de lancement.','Organisation de l’événement de lancement'],
  ['Ho partecipato alla riunione tecnica del 04/10/2026.','Participation à la réunion technique du 04/10/2026'],
  ['J’ai animé le groupe de travail du 05/10/2026.','Animation du groupe de travail du 05/10/2026'],
  ['Nous avons participé au COPIL n°2 du 06/10/2026.','Participation au COPIL n°2 du 06/10/2026'],
  ['Nous avons échangé avec les partenaires, Ana Demo.','Échanges avec les partenaires'],
  ['Nous avons échangé avec les partenaires sur le budget.','Échanges avec les partenaires sur le budget'],
  ['Nous avons transmis le compte rendu de la réunion du 04/10/2026.','Transmission du compte rendu de réunion du 04/10/2026'],
  ['Nous avons formalisé les conventions de partenariat.','Formalisation des conventions de partenariat'],
  ['Abbiamo interloquito con il capofila.','Échanges avec le chef de file'],
  ['Nous avons assuré le suivi financier.','Suivi financier'],
  ['Abbiamo aggiornato il piano di finanziamento.','Actualisation du plan de financement'],
  ['Vi invio in allegato il verbale della riunione.','Transmission du compte rendu de réunion'],
  ['Nous avons formalisé la convention de partenariat.','Formalisation de la convention de partenariat'],
  ['Nous avons consolidé le rapport partenaire RP.4.','Consolidation du rapport partenaire RP.4'],
  ['Nous avons échangé sur les pièces justificatives.','Échanges sur les pièces justificatives'],
 ]){
  const mail=source(text);
  assert.deepEqual(recoverReportSuggestions(evidenceScope,[mail]),[{text:expected,sourceIds:[mail.id],confirmed:false}],text);
 }
});

test('a shared subject can support two actions without borrowing a third party’s verb',()=>{
 for(const [text,expected] of [
  ['Nous avons participé au COPIL du 11/10/2026 et rédigé le compte rendu de réunion.',['Participation au COPIL du 11/10/2026','Rédaction du compte rendu de réunion']],
  ['Abbiamo organizzato la riunione tecnica e trasmesso il verbale della riunione.',['Organisation de la réunion technique','Transmission du compte rendu de réunion']],
  ['Nous avons préparé et animé la réunion de coordination.',['Préparation de la réunion de coordination','Animation de la réunion de coordination']],
  ['Nous avons préparé la réunion où le chef de file a présenté puis transmis le budget.',['Préparation de la réunion']],
 ]){
  const result=recoverReportSuggestions(evidenceScope,[source(text)]);
  assert.deepEqual(result.map(item=>item.text),expected,text);
 }
});

test('requests and other participants’ activities cannot produce new validated work',()=>{
 for(const [direction,text] of [
  ['sent','Nous avons préparé une invitation à la réunion technique.'],
  ['sent','Nous avons préparé une invitation à la réunion sur le CRF.'],
  ['sent','Nous avons transmis la convocation pour la présentation du rapport.'],
  ['received','Abbiamo organizzato il gruppo di lavoro.'],
  ['received','Nous avons animé la réunion de coordination.'],
  ['sent','Pouvez-vous confirmer ? Nous avons organisé l’atelier.'],
  ['sent','Nous avons assisté le groupe de travail.'],
  ['sent','Nous avons participé à la réunion du 04/09/2026.'],
  ['sent','Nous avons participé à la réunion du projet BETA-42.'],
  ['sent','Nous avons préparé les supports de communication. Cet envoi a été annulé.'],
  ['sent','Nous avons animé la réunion. Cette phrase est un exemple.'],
  ['sent','Nous avons organisé la réunion prévue demain.'],
  ['sent','Nous avons coordonné les activités techniques du projet BETA-42.'],
 ])assert.deepEqual(recoverReportSuggestions(evidenceScope,[{...source(text),direction}]),[],text);
});
