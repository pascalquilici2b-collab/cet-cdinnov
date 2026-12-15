import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blankDraft,blankDocumentDetails} from './billing-domain.ts';
import {explicitReportDateRanges,hasConflictingReportProject,projectReference,reportActivityScore,reportSubjectHasWorkTopic,reportDatesInText,reportProjectPassages,scoreReportSource,sourceInReportScope,suggestReportScope,validateReportSearchScope} from './billing-report-scope.ts';

const project={id:'project-fict',name:'Projet Éole des îles',code:'EOLE-26',startDate:'2024-03-15',endDate:'2027-06-30',orders:[],archived:false,notes:''};
const context={markets:[{id:'market-fict',projects:[project]}]};
function draft(periods=[]){const value=blankDraft('invoice','2026-12-05');value.references={...value.references,marketId:'market-fict',projectId:project.id,project:project.name};value.title='Accompagnement fictif';value.details={...blankDocumentDetails(),periods};return value;}
const scope={project:project.name,terms:[project.code,'coordination','CRF','dossier','C1N'],start:'2026-01-01',end:'2026-12-31',intervention:'Réunion technique'};

test('Maritime S4 accepts verified aliases and Italian dates, never an adjacent project or a conflicting copied title',()=>{
 const unit={...project,name:'UNIT-MAB',code:'',startDate:'2025-02-01',endDate:'2028-01-31'};
 const other={...unit,id:'different',name:'UNIT-GEOPARKS',code:'IF Marittimo00324'};
 const ctxt={markets:[{id:'market-fict',projects:[unit,other]}]},input=draft(['S4']);
 input.references.project=unit.name;input.title='AMO — Projet "UNIT-MAB" — Semestre 4';
 const selected=suggestReportScope(input,ctxt);
 assert.deepEqual(selected.ranges,[{start:'2026-08-01',end:'2027-01-31'}]);
 for(const name of ['UNITMAB','UNIT_MAB','UNIT MAB','IF Marittimo00283','IF Marittimo 00283'])assert.ok(projectReference(selected.scope,name),name);
 for(const name of ['UNIT-MAB-2','UNITMAB-X','UNIT-GEOPARKS','IF Marittimo00324'])assert.equal(projectReference(selected.scope,name),undefined);
 assert.deepEqual(reportDatesInText('2 agosto 2026, 8 settembre 2026, 12 ottobre 2026, 9 dicembre 2026, 5 gennaio 2027'),['2026-08-02','2026-09-08','2026-10-12','2026-12-09','2027-01-05']);
 for(const name of ['Gruppo di lavoro','Riunione','Réunion','Atelier technique'])assert.ok(reportSubjectHasWorkTopic(name));
 input.title='Mission — Projet "UNIT-GEOPARKS" — Semestre 4';
 const mismatch=suggestReportScope(input,ctxt);assert.ok(mismatch.requiresDates);assert.equal(mismatch.scope.project,'');assert.match(mismatch.warnings[0],/titre/);
 input.title='Mission';other.code='UNITMAB';
 assert.equal(projectReference(suggestReportScope(input,ctxt).scope,'UNITMAB'),undefined);
});

test('semesters are anchored to the linked project, inclusive and bounded by its end',()=>{
 assert.deepEqual(suggestReportScope(draft(['S1']),context).ranges,[{start:'2024-03-15',end:'2024-09-14'}]);
 const value=suggestReportScope(draft(['S7']),context);assert.equal(value.scope.start,'2027-03-15');assert.equal(value.scope.end,'2027-06-30');
 const outside=suggestReportScope(draft(['S8']),context);assert.equal(outside.requiresDates,true);assert.match(outside.warnings.join(' '),/dépasse/);
 const leap={markets:[{id:'market-fict',projects:[{...project,startDate:'2024-02-29',endDate:''}]}]};
 assert.deepEqual(suggestReportScope(draft(['S2']),leap).ranges,[{start:'2024-08-29',end:'2025-02-27'}]);
});

test('no calendar year is inferred from invoice date, S-label, title year or an unrelated project',()=>{
 const noDate={markets:[{id:'market-fict',projects:[{...project,startDate:''}]}]};
 assert.equal(suggestReportScope(draft(['S1']),noDate).scope.start,'');
 const value=draft(['S6']);value.title='SVIARE — Semestre 6 (01/09/2026 – …)';
 assert.equal(suggestReportScope(value,noDate).requiresDates,true);
 value.references.projectId='missing';assert.equal(suggestReportScope(value,context).scope.start,'');
 value.details.periods=[];value.title='EOLE année 2026';assert.equal(suggestReportScope(value,context).scope.start,'');
});

test('adjacent semesters can merge; disjoint selections retain gaps and require explicit dates',()=>{
 assert.deepEqual(suggestReportScope(draft(['S1','S2']),context).ranges,[{start:'2024-03-15',end:'2025-03-14'}]);
 const separated=suggestReportScope(draft(['S1','S3']),context);
 assert.equal(separated.ranges.length,2);assert.equal(separated.scope.start,'');assert.equal(separated.scope.end,'');assert.equal(separated.requiresDates,true);
 assert.match(separated.warnings.join(' '),/disjointes/);
 const emptyReport=suggestReportScope(draft(['S1']),context,{periods:[],title:'Relevé',customPeriod:''});assert.equal(emptyReport.requiresDates,true,'An explicit empty report selection is authoritative');
});

test('full explicit dates in titles or custom details are recognized without supplying missing years',()=>{
 for(const title of ['du 01/01/2026 au 30/06/2026','2026-01-01 – 2026-06-30','du 1er janvier 2026 au 30 juin 2026','01.01.2026 à 30.06.2026']){
  assert.deepEqual(explicitReportDateRanges([title]).ranges,[{start:'2026-01-01',end:'2026-06-30'}],title);
 }
 assert.deepEqual(explicitReportDateRanges(['01/01 au 30/06/2026']).ranges,[]);
 assert.equal(explicitReportDateRanges(['31/02/2026 au 30/06/2026']).warnings.length,1);
 assert.equal(explicitReportDateRanges(['30/06/2026 au 01/01/2026']).warnings.length,1);
 const value=draft();value.details.customPeriod='du 01/01/2026 au 30/06/2026';assert.equal(suggestReportScope(value,context).scope.start,'2026-01-01');
 value.details.customPeriod='';value.title='du 01/01/2026 au 30/06/2026';assert.equal(suggestReportScope(value,context).scope.end,'2026-06-30');
 assert.deepEqual(reportDatesInText('CR Éole 2026-03-02 ; réunion du 2 mars 2026 ; 31/02/2026'),['2026-03-02']);
});

test('contradictory written dates or project bounds are flagged rather than silently trimmed',()=>{
 const value=draft(['S1']);value.title='du 01/01/2026 au 30/06/2026';
 assert.equal(suggestReportScope(value,context).scope.start,'');assert.match(suggestReportScope(value,context).warnings.join(' '),/diffèrent/);
 value.details.periods=[];value.title='du 01/01/2028 au 30/06/2028';assert.equal(suggestReportScope(value,context).requiresDates,true);
 value.title='du 01/01/2026 au 31/01/2026 et du 01/03/2026 au 31/03/2026';assert.equal(suggestReportScope(value,context).ranges.length,2);assert.equal(suggestReportScope(value,context).scope.end,'');
});

test('scope canonicalization rejects guessed labels, invalid bounds and accidental extra data',()=>{
 const normalized=validateReportSearchScope({...scope,project:'  Projet Éole des îles ',terms:['EOLE-26','éole 26','coordination']});
 assert.deepEqual(normalized.terms,['Projet Éole des îles','EOLE-26']);
 for(const patch of [{project:'Projet'},{project:'coordination du projet'},{project:'2026'},{start:'2026-02-30'},{start:'2027-01-01'},{end:''},{start:'2026-1-01'},{privateText:'secret'},{terms:Array(21).fill('EOLE')}])assert.throws(()=>validateReportSearchScope({...scope,...patch}));
 assert.throws(()=>validateReportSearchScope({...scope,project:'00000000-0000-4000-8000-000000000001'}));
});

test('project aliases are drawn only from the linked context and retain accent/code identity',()=>{
 const selected=suggestReportScope(draft(),context);assert.deepEqual(selected.scope.terms,[project.name,project.code]);
 const value=draft();value.references.projectId='';value.references.project='eole 26';assert.deepEqual(suggestReportScope(value,context).scope.terms,[project.name,project.code]);
 const wrongMarket=draft(['S1']);wrongMarket.references.marketId='other';assert.equal(suggestReportScope(wrongMarket,context).scope.start,'');
 const collision={markets:[...context.markets,{id:'other-market',projects:[{...project,id:'other-project',name:'Projet Boréal',code:project.code}]}]};
 assert.deepEqual(suggestReportScope(draft(),collision).scope.terms,[project.name],'A code shared by two project identities is not a justified mail alias');
});

test('historical project contexts may omit or corrupt display aliases without crashing; explicit requests remain strict',()=>{
 for(const code of [undefined,null,42,{invalid:true}]){
  const legacy={markets:[{id:'market-fict',projects:[{...project,code}]}]};
  assert.deepEqual(suggestReportScope(draft(['S1']),legacy).scope.terms,[project.name]);
  const free=draft();free.references.projectId='';assert.deepEqual(suggestReportScope(free,legacy).scope.terms,[project.name]);
 }
 const nameMissing={markets:[{id:'market-fict',projects:[{...project,name:null}]}]};
 assert.deepEqual(suggestReportScope(draft(),nameMissing).scope.terms,[project.code]);
 const bothMissing={markets:[{id:'market-fict',projects:[{...project,name:null,code:undefined}]}]};
 assert.equal(suggestReportScope(draft(),bothMissing).scope.project,'');
 assert.throws(()=>validateReportSearchScope({...scope,project:null}));assert.throws(()=>validateReportSearchScope({...scope,terms:[undefined]}));
});

test('matching requires an exact project name/code in title or text plus inclusive valid source date',()=>{
 const source={title:'CR EOLE 26 — réunion technique',text:'Réunion tenue et compte rendu diffusé.',date:'2026-01-01'};
 assert.equal(sourceInReportScope(scope,source),true);
 assert.equal(sourceInReportScope(scope,{...source,title:'Compte rendu',text:'Suivi du Projet Eole des iles.'}),true);
 assert.equal(sourceInReportScope(scope,{...source,date:'2026-12-31'}),true);
 for(const patch of [{title:'EOLE-260',text:''},{title:'préEOLE-26suffixe',text:''},{title:'CRF coordination dossier C1N',text:'Suivi administratif.'},{date:'2025-12-31'},{date:'2027-01-01'},{date:'2026-02-30'},{date:'2026-01-01T10:00:00Z'}])assert.equal(sourceInReportScope(scope,{...source,...patch}),false,JSON.stringify(patch));
 assert.equal(scoreReportSource(scope,source).score>scoreReportSource(scope,{...source,title:'CR',text:'EOLE-26 : réunion tenue.'}).score,true);
 assert.equal(sourceInReportScope(scope,{...source,title:'Message quelconque',text:'',sender:'EOLE-26'}),false,'Sender metadata never establishes project membership');
});

test('ASCII and Unicode project-code separators preserve exact aliases without accepting attached extensions',()=>{
 const target={project:'UNIT-MAB',terms:['Projet UNIT-MAB'],start:'2026-01-01',end:'2026-12-31',intervention:''};
 const dashes=['-','\u2010','\u2011','\u2012','\u2013','\u2014','\u2015','\u2212','\uff0d','\u00ad'];
 const source=(title,text='Texte de démonstration.')=>({title,text,date:'2026-11-15'});
 for(const title of ['UNIT MAB','UNIT-MAB — Dossier','UNIT-MAB – Dossier','Projet UNIT-MAB : compte rendu','UNIT-MAB.pdf','UNIT-MAB_2026-11-15.txt',...dashes.map(dash=>'UNIT'+dash+'MAB')]){
  assert.equal(sourceInReportScope(target,source(title)),true,title);
 }
 for(const inner of dashes)for(const outer of dashes){
  for(const title of ['UNIT'+inner+'MAB'+outer+'2','UNIT'+inner+'MAB'+outer+'X','X'+outer+'UNIT'+inner+'MAB','2'+outer+'UNIT'+inner+'MAB','Projet UNIT'+inner+'MAB'+outer+'2']){
   assert.equal(sourceInReportScope(target,source(title)),false,title);
   assert.equal(sourceInReportScope(target,source('Compte rendu','Dossier CRF '+title+' transmis.')),false,'Body: '+title);
  }
 }
 for(const title of ['PREUNIT-MAB','UNIT-MAB2','UNIT-MABX','UNIT-MABβ','βUNIT-MAB'])assert.equal(sourceInReportScope(target,source(title)),false,title);
 assert.equal(sourceInReportScope(target,source('Autre code UNIT‑MAB‑2','Travaux du projet UNIT-MAB transmis.')),true,'A separate exact target mention is still usable in mixed source text');
});

test('configured project name or code can verify a contextual link without a literal reference in body',()=>{
 const target=validateReportSearchScope({project:'Unité Marine Appliquée',terms:['UNIT-MAB'],otherTerms:['Projet Boréal','BOR-52'],start:'2026-03-01',end:'2026-06-30',intervention:''});
 assert.equal(projectReference(target,'Réunions · unité marine appliquée / S2'),'Unité Marine Appliquée');
 assert.equal(projectReference(target,'Dossier UNIT‑MAB / Certificat'),'UNIT-MAB');
 assert.equal(projectReference(target,'Dossier UNIT‑MAB‑2 / Certificat'),undefined);
 const aliases={...target,project:'Horizon',terms:['Horizon maritime']};
 assert.equal(projectReference(aliases,'Horizon maritime'),'Horizon maritime');
 assert.equal(projectReference(aliases,'Réunions — Horizon maritime'),'Horizon maritime');
 const source={title:'Suivi des pièces',text:'Nous avons transmis les documents administratifs.',date:'2026-06-30'};
 const direct=scoreReportSource(target,{...source,title:'UNIT-MAB — suivi'}).score;
 for(const kind of ['folder','attachment','conversation','correspondents']){
  const contextual={...source,projectEvidence:{kind,reference:'UNIT-MAB'}};
  assert.equal(sourceInReportScope(target,contextual),true);
  assert.ok(scoreReportSource(target,contextual).score<direct);
  assert.equal(sourceInReportScope(target,{...contextual,date:'2026-07-01'}),false);
  for(const reference of ['UNIT-MAB-2','BOR-52','Dossier UNIT-MAB suivi','un contact']){
   assert.equal(sourceInReportScope(target,{...contextual,projectEvidence:{kind,reference}}),false,reference);
  }
  for(const title of ['BOR-52 — accusé de réception','Projet : Éclair','Travaux du projet Boréal','Dossier UNIT‑MAB‑2']){
   assert.equal(sourceInReportScope(target,{...contextual,title}),false,title);
   assert.equal(hasConflictingReportProject(target,title),true,title);
  }
 }
 assert.equal(hasConflictingReportProject(target,'Travaux du projet terminés.'),false);
 assert.equal(hasConflictingReportProject(target,'Projet unité marine appliquée.'),false);
 assert.equal(sourceInReportScope(target,{...source,sender:'UNIT-MAB',addresses:['correspondant@example.test']}),false);
});

test('linked projects expose other known aliases only as bounded conflicts',()=>{
 const rival={...project,id:'rival',name:'Projet Boréal',code:'BOR-52'};
 const selected=suggestReportScope(draft(),{markets:[{id:'market-fict',projects:[project,rival]}]}).scope;
 assert.deepEqual(selected.otherTerms,['BOR-52','Projet Boréal']);
 const valid=validateReportSearchScope({...scope,otherTerms:['EOLE-26','BOR-52','bor 52','dossier']});
 assert.deepEqual(valid.otherTerms,['BOR-52']);
 assert.throws(()=>validateReportSearchScope({...scope,otherTerms:Array(41).fill('BOR-52')}));
});

test('one project-specific Interreg identifier can extend a linked scope without inheriting shared programme or invoice references',()=>{
 const values=draft(),projectScope=()=>suggestReportScope(values,context).scope;
 values.title='Mission Interreg maritime — Projet Éole des îles — IF Marittimo00283';
 values.references.marketReference='IF Marittimo00999';
 for(const spelling of ['IF Marittimo00283','IF Marittimo 00283']){
  assert.ok(projectReference(projectScope(),spelling),spelling);
 }
 assert.equal(projectReference(projectScope(),'Interreg maritime 2021-2027'),undefined);
 assert.ok(hasConflictingReportProject(projectScope(),'IF Marittimo00999'));
 values.title+=' et IF Marittimo00456';assert.deepEqual(projectScope().terms,[project.name,project.code]);
 values.title='Projet différent. IF Marittimo00456';assert.deepEqual(projectScope().terms,[project.name,project.code]);
 values.references.additionalReferences=[{label:'N° OTP',value:'IF Marittimo00456'},{label:'Identifiant projet Interreg',value:'IF Marittimo00283'}];
 assert.ok(projectReference(projectScope(),'IF Marittimo00283'));
 assert.equal(projectReference(projectScope(),'IF Marittimo00456'),undefined);
 const rival={...project,id:'rival',name:'Projet Boréal',code:'IF Marittimo 00283'};
 assert.deepEqual(suggestReportScope(values,{markets:[{id:'market-fict',projects:[project,rival]}]}).scope.terms,[project.name,project.code]);
});

test('project sections require distinct labelled blocks, preserving role, date and qualification',()=>{
 const input={...scope,otherTerms:['BOR-52']};
 const own='Projet EOLE-26\n02/04/2026 — CDInnov a participé au COPIL. La rédaction du rapport reste à faire.';
 const foreign='Projet BOR-52\nCDInnov a déposé le dossier. Contacts du projet voisin.';
 assert.deepEqual(reportProjectPassages(input,'CR réunions.txt',foreign+'\n'+own),[own]);
 for(const text of [
  'Exemple de formulation à reprendre\n'+own+'\n'+foreign,
  'Le partenaire témoigne de son travail\n'+own+'\n'+foreign,
  'Compte rendu du 31/05/2023\n'+own+'\n'+foreign,
  own.replace('02/04/2026','02/04/2023')+'\n'+foreign,
  'Projet EOLE-26\nCDInnov a participé au COPIL du projet BOR-52.\n'+foreign,
  'Pour EOLE-26 et BOR-52 voici le détail. Le dossier a été déposé.'
 ])assert.deepEqual(reportProjectPassages(input,'CR réunions.txt',text),[],text);
 assert.deepEqual(reportProjectPassages(input,'Relevé AMO_EOLE-26_2026.docx',own),[]);
 assert.deepEqual(reportProjectPassages(input,'Archive.pdf',"Relevé d’intervention relatif à la facture X\n"+own),[]);
 assert.equal(hasConflictingReportProject(input,'Saisie du rapport projet R.1 et suivi auprès du chef de file.'),false);
});

test('completed governance work ranks above ordinary filing and plans in French and Italian',()=>{
 for(const [done,pending] of [
  ['Nous avons animé le COTECH.','Nous n’avons pas animé le COTECH.'],
  ['Nous avons participé au COPIL.','La participation au COPIL est prévue demain.'],
  ['Abbiamo partecipato alla riunione del comitato.','Non abbiamo partecipato alla riunione del comitato.'],
  ['Abbiamo trasmesso il rapporto partner.','Il rapporto partner sarà trasmesso domani.']
 ])assert.ok(reportActivityScore(done)>reportActivityScore(pending),done);
 for(const subject of ['Transmission RP.1','Suivi du rapport partenaire','Rapporto di progetto','Projet pilote — COPIL'])assert.equal(reportSubjectHasWorkTopic(subject),true,subject);
});
