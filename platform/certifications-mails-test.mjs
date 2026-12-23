// Lecture des demandes du pôle : textes, projets et personnes entièrement inventés.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
const bundle=await build({stdin:{contents:"export * from './certifications-mails';export * from './certifications-domain';",resolveDir:fileURLToPath(new URL('.',import.meta.url))},bundle:true,format:'esm',platform:'node',write:false});
const m=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const day='2026-12-22';let serial=0;
const mail=(subject,body,extra={})=>({id:'m-'+ ++serial,conversation:'c-'+serial,subject,name:'FICTIVE Livia',address:'livia.fictive@isula.corsica',others:['equipe@exemple.invalid'],receivedAt:day+'T09:00:00Z',body,unique:'',link:'https://outlook.office365.com/owa/?ItemID='+serial,...extra});
const dossier=(id,projet,client,rapport,extra={})=>({...m.validateDossier({projet,client,rapport,statut:'controle',...extra}),id,version:1,updatedAt:'',updatedBy:''});
const read=(mails,dossiers=[],replies=[])=>m.readRequests([mails].flat(),replies,dossiers),one=(...a)=>{const r=read(...a).requests;assert.equal(r.length,1,JSON.stringify(r.map(x=>x.objet)));return r[0];};
const ask='Bonjour,\n\nAprès examen des dépenses, merci de bien vouloir répondre à la demande d’intégration ci-après :\n\n- Facture Hôtel Mirage : joindre la preuve de paiement\n\nMerci de nous transmettre ces éléments sous 15 jours calendaires soit pour le 6 janvier 2027 au plus tard.\n\nCordialement,\nLivia FICTIVE';
const who=(subject,body=ask,projects=[])=>{const i=m.identify(subject,body,projects);return [i.projet,i.client,i.periodes.join(),i.numeros.join()];};

test('formes d’objet',()=>{
 for(const [subject,expected] of [
  ['ALFAMARE - Agence test - P5',['ALFAMARE','Agence test','5','']],
  ['RE: Demande d’intégration - BOREA+ - Agence test - P 2',['BOREA+','Agence test','2','']],
  ['Demande d’intégration - ALFAMARE - P5 et finale',['ALFAMARE','','5','']],
  ['ALFAMARE - Agence test-P4',['ALFAMARE','Agence test','4','']],
  ['INTERREG MARITTIME 2021-2027_PROJET VELA BLU_Agence test_R.2',['VELA BLU','Agence test','','2']],
  ['Interreg Marittimo 2021-2027_Projet ALFAMARE_R.2_Partenaire Office fictif',['ALFAMARE','Office fictif','','2']],
  ['ALFAMARE_Agence test_R.5',['ALFAMARE','Agence test','','5']],
  ['CERTIFICATION R5 SUR P4 _ ALFAMARE',['ALFAMARE','','4','5']],
  ['MARITTIME 2021-2027 _ PROJET ALFAMARE _ R3 & R4 _ Agence test',['ALFAMARE','Agence test','','3,4']],
  ['RE: CERTIF R.2 - PROJET ALFAMARE - Agence test',['ALFAMARE','Agence test','','2']],
  ['PROJET VELA BLU CLIENT Agence test',['VELA BLU','Agence test','','']],
  ['TR: ALFAMARE – Office fictif de l’environnement – Période 3',['ALFAMARE','Office fictif de l’environnement','3','']],
 ])assert.deepEqual(who(subject),expected,subject);
 // Sans séparateur : seuls les projets suivis permettent de séparer.
 assert.deepEqual(who('RE: VELA BLU Agence test',ask,['VELA.BLU']),['VELA BLU','Agence test','','']);
 assert.match(m.identify('RE: VELA BLU Agence test',ask).doutes[0],/séparer/);
});
test('phrases d’introduction, ligne de dépense et programme',()=>{
 assert.deepEqual(who('Dépenses','Après examen des dépenses de l’Agence test pour la période 5 du projet ALFAMARE, merci de répondre.'),['ALFAMARE','Agence test','5','']);
 assert.deepEqual(who('Dépenses','Après examen des dépenses relatives au semestre 2 du projet VELA BLU pour la Collectivité démo, merci de compléter.'),['VELA BLU','Collectivité démo','2','']);
 assert.deepEqual(who('Dépenses','Nous avons examiné les dépenses du rapport 4 du projet ALFAMARE pour le partenaire Office fictif de l’environnement et du développement et avons réouvert le rapport.'),['ALFAMARE','Office fictif de l’environnement et du développement','','4']);
 assert.deepEqual(who('Dépenses','Les dépenses du rapport N°2 du projet ALFAMARE pour la Collectivité démo ont été examinées et le rapport a été réouvert.'),['ALFAMARE','Collectivité démo','','2']);
 assert.deepEqual(who('ALFAMARE - Agence test','Veuillez trouver ci-dessous des demandes complémentaires concernant le projet ALFAMARE pour le partenaire Agence test : R2.22 IMPRIMERIE X'),['ALFAMARE','Agence test','',''],'R2.22 n’est pas un rapport');
 const clash=m.identify('ALFAMARE - Agence test - P4','Après examen des dépenses de la période 5 du projet ALFAMARE.');assert.deepEqual(clash.periodes,[]);assert.match(clash.doutes[0],/P4 dans l’objet, P5 dans le texte/);
 const other=m.identify('ALFAMARE - Agence test - P4','Examen des dépenses de la période 4 du projet TRAMONTANA.');assert.equal(other.projet,'');assert.equal(other.doutes.length,1);
});
test('échéances françaises',()=>{
 for(const [text,date] of [
  ['Merci de répondre sous 15 jours calendaires soit pour le 6 janvier 2027 au plus tard.','2027-01-06'],['Réponse attendue avant le 1er février 2027.','2027-02-01'],['Merci de transmettre ces pièces d’ici le 06/01/2027.','2027-01-06'],['Merci de répondre pour le mercredi 6 janvier.','2027-01-06'],['Date limite : 28.02.27','2027-02-28'],
  ['Merci de répondre sous 15 jours.',''],['Merci de fournir la facture payée avant le 30 juin 2026.',''],['La réunion est prévue pour le 6 janvier 2027.',''],['Merci de répondre avant le 31 février 2027.',''],
 ])assert.equal(m.deadline(text,day).date,date,text);
 assert.deepEqual(m.deadline('Réponse au plus tard le 6 janvier 2027. Annexe au plus tard le 9 janvier 2027.',day),{date:'',several:['2027-01-06','2027-01-09']});
});
test('demandes reconnues',()=>{
 const texts={
  classique:ask,
  semestre:'Bonjour,\nAprès examen des dépenses relatives au semestre 2 du projet ALFAMARE pour la Collectivité démo, merci de compléter les pièces suivantes :\n- fiche de temps signée',
  rouvert:'Nous avons examiné les dépenses du R.5 du projet ALFAMARE pour le partenaire Agence test et avons réouvert le rapport pour vous permettre de procéder aux intégrations suivantes :\n- contrat signé',
  lignes:'Veuillez trouver ci-dessous des demandes complémentaires concernant le projet ALFAMARE pour le partenaire Agence test : R2.22 IMPRIMERIE X facture illisible',
  observations:'Suite à l’examen des dépenses, voici nos observations :\n\nLa facture 12 n’est pas signée.',
  suite:'Bonjour, il nous manque la photo n°3.',
  statut:'Le rapport est en statut « rouvert » afin de vous permettre d’insérer le contrat signé.',
  blocage:'Sans la preuve de paiement de la facture 12, nous ne pouvons pas certifier les dépenses.',
 };
 for(const [name,text] of Object.entries(texts)){const r=one(mail('ALFAMARE - Agence test - P5',text));assert.ok(r.sure,name);assert.ok(r.points.length,name+' : points');}
 for(const name of ['rouvert','statut'])assert.ok(one(mail('ALFAMARE - Agence test - P5',texts[name])).rouvert,name);assert.ok(!one(mail('ALFAMARE - Agence test - P5',ask)).rouvert);
 // L'adresse commune du pôle suffit à lever le doute, mais ne donne pas le nom du certificateur.
 const shared=one(mail('ALFAMARE - Agence test - P5','Merci de joindre le contrat.',{name:'Pôle certification',address:'Pole-Certification@isula.corsica'}));assert.ok(shared.sure);assert.deepEqual([shared.certificateur,shared.expediteur],['','Pôle certification']);
});
test('messages qui ne sont pas des demandes',()=>{
 const none=(subject,body,extra)=>assert.deepEqual(read(mail(subject,body,extra)).requests,[],subject);
 none('ALFAMARE - Agence test - P2','Je vous informe que les dépenses de la P2 du projet ALFAMARE sont certifiées.\n\nToutefois, la facture 3 reste à surveiller.\n\nDe : Livia FICTIVE\nEnvoyé : lundi 7 décembre 2026 10:00\nÀ : Équipe\nObjet : Demande d’intégration - ALFAMARE - P2\n\n'+ask);
 none('ALFAMARE - Agence test - P2','Bonjour,\nles dépenses du rapport 2 ont été certifiées.');
 none('Invitation au comité de pilotage','Merci de vous inscrire avant le 6 janvier 2027 au plus tard.');none('Contrôle sur place ALFAMARE','Je vous propose un rendez-vous pour le contrôle sur place, merci de confirmer votre présence.');
 none('Atelier littoral','Vous trouverez les documents complémentaires pour l’atelier du 12 janvier 2027.');none('RE: Question','Les frais de restauration sont éligibles dans la limite du barème.');none('RE: ALFAMARE','Oui, bien reçu !');
 none('Réponse automatique : ALFAMARE - P5','Je suis absente. En cas d’urgence, merci de contacter le pôle avant le 6 janvier 2027.');none('ALFAMARE - Agence test - P5',ask,{event:true});
 none('ALFAMARE - Agence test - P5',ask,{address:'livia@isula.corsica.exemple.invalid'});none('ALFAMARE - Agence test - P5',ask,{address:'livia@autre.invalid'});
 // Dans le doute, le message est montré à part.
 for(const text of ['Les dépenses de personnel sont certifiées. Merci de compléter la demande d’intégration avant le 6 janvier 2027.','Merci de joindre le contrat.'])assert.equal(one(mail('ALFAMARE - Agence test - P5',text)).sure,false,text);
 for(const text of ['Lorsque les dépenses sont certifiées, le certificat est émis. Merci de compléter la demande d’intégration ci-dessous : contrat signé.','Les dépenses ne sont pas certifiées : il manque le contrat signé.'])assert.equal(one(mail('ALFAMARE - Agence test - P5',text)).sure,true,text);
});
test('partie propre du message',()=>{
 const quotes=['De : A\nEnvoyé : lundi\nÀ : B\nObjet : C\nANCIEN','*De :* A <a@b.invalid>\n*Envoyé :* lundi\nANCIEN','-----Message d’origine-----\nANCIEN','Le lun. 7 déc. 2026 à 10:12, Livia FICTIVE <livia.fictive@isula.corsica>\na écrit :\n> ANCIEN','> ANCIEN','________________________________\nDe : A\nEnvoyé : lundi\nANCIEN'];
 for(const q of quotes)assert.equal(m.ownText({subject:'RE: X',body:'Nouveau texte.\n\n'+q,unique:''}),'Nouveau texte.',q);
 assert.equal(m.ownText({subject:'RE: X',body:'Nouveau.\nAncien sans repère',unique:'Nouveau.'}),'Nouveau.');assert.equal(m.ownText({subject:'X',body:'Tout le texte.\nLa suite.',unique:'Tout'}),'Tout le texte.\nLa suite.');
 assert.equal(m.ownText({subject:'X',html:true,unique:'',body:'<style>x</style><p>Pi&egrave;ces&nbsp;:</p><ul><li>une</li><li>deux</li></ul>'}),'Pièces :\n\n- une\n- deux');
 assert.equal(m.ownText({subject:'X',unique:'',body:'Voir le site<https://exemple.invalid/x> [cid:image001.png@01]'}),'Voir le site');
});
test('points demandés',()=>{
 const points=(text,name='')=>m.requestedPoints(text,day,name);
 assert.deepEqual(points(ask),['Facture Hôtel Mirage : joindre la preuve de paiement']);
 assert.deepEqual(points('Bonjour Madame,\n\nVoici nos observations sur les dépenses.\n\nFrais de personnel : OK\n\nLa facture 12 n’est pas signée. Merci de la remplacer.\n\nFacture 14 non conforme\n\nMissions :\n- billet du 3 mars\n- RAS\n2) ordre de mission\nsigné\n\nJe reste à votre disposition.\n\nBien cordialement\nLivia FICTIVE\nPôle fictif - 04 00 00 00 00'),
  ['La facture 12 n’est pas signée. Merci de la remplacer.','Facture 14 non conforme','Missions : billet du 3 mars','Missions : ordre de mission signé']);
 assert.deepEqual(points('Veuillez trouver ci-dessous des demandes complémentaires concernant le projet ALFAMARE : R2.22 IMPRIMERIE X facture illisible ; R2.23 HÔTEL Y preuve de paiement\nR2.24 TRAITEUR Z : OK'),['R2.22 IMPRIMERIE X facture illisible','R2.23 HÔTEL Y preuve de paiement']);
 assert.deepEqual(points('Merci de transmettre le contrat signé avant le 6 janvier 2027.\n\nFICTIVE Livia\nContrôleuse','Livia FICTIVE'),['Merci de transmettre le contrat signé avant le 6 janvier 2027.']);
 assert.deepEqual(points('Bonjour,\nMerci pour ces éléments. Il nous manque la photo n°3.'),['Il nous manque la photo n°3.']);assert.deepEqual(points('FRAIS DE PERSONNEL\n\nFiche de temps à signer\n\nDÉPLACEMENTS\n\nBillet à joindre'),['Fiche de temps à signer','Billet à joindre']);
});
test('rapprochement : nom exact, autre nom, même rapport, jamais de choix arbitraire',()=>{
 const list=[dossier('a','VELA.BL.U.','CCIC','P5'),dossier('b','VELA.BL.U.','EPCIC','P8'),dossier('c','TRAMONTANA','CCIC','P2'),dossier('d','TRAMONTANA','EPCIC','P2'),dossier('e','ALFAMARE','Département du Var','P3',{numero:'2'}),dossier('f','ALFAMARE','CCI fictive du Var','P3'),dossier('g','BOREA PLUS','Office Fictif de l’Environnement','R4')];
 const match=(projet,client,periode,numero=null,clients=[client])=>m.matchRequest({projet,clients,periode,numero},list)?.id??null;
 assert.equal(match('VELA BLU','EPCI de Corse',5),'a','même organisme, seul dossier de cette période');assert.equal(match('VELA BLU','CCI',8),'b');assert.equal(match('TRAMONTANA','EPCIC',2),'d','nom exact d’abord');assert.equal(match('TRAMONTANA','CCI Corse',2),null,'deux dossiers possibles');
 assert.equal(match('ALFAMARE','CD83',3),'e');assert.equal(match('ALFAMARE','CD Var',null,2),'e','numéro du rapport');assert.equal(match('ALFAMARE','CD Var',3,9),null,'numéro contradictoire');assert.equal(match('ALFAMARE','CCI',3),null,'une autre chambre n’est pas la même');
 assert.equal(match('BOREA+','OFE',null,4),'g');assert.equal(match('BOREA','Office fictif de l’environnement',null,4),null,'le + distingue deux projets');assert.equal(match('ALFAMARE','CD83',null),null,'rapport inconnu');assert.equal(match('INCONNU','CCIC',5),null);
 assert.equal(m.sameClient('EPCIC','CCIC'),false,'le contrôle JEMS n’est pas modifié');
});
test('plusieurs rapports, conversation, réponse, relance et certification ultérieure',()=>{
 const two=read(mail('PROJET ALFAMARE _ R3 & R4 _ Agence test','Merci de compléter la demande d’intégration ci-dessous :\n- R3.1 contrat\n- R4.7 facture\n- attestation générale')).requests;
 assert.deepEqual(two.map(r=>[r.numero,r.points,r.doutes.length]),[[3,['R3.1 contrat','attestation générale'],1],[4,['R4.7 facture','attestation générale'],1]]);
 const conversation='fil',at=(d,h='09')=>`2026-12-${d}T${h}:00:00Z`;
 const thread=[mail('ALFAMARE - Agence test - P5',ask,{conversation,receivedAt:at('01')}),mail('RE: Dépenses','Il nous manque aussi la photo n°3 de la facture.',{conversation,receivedAt:at('05')}),mail('RE: ALFAMARE - Agence test - P5','Je me permets de vous relancer concernant ma demande d’intégration du 1er décembre. À ce jour, le rapport est toujours rouvert.',{conversation,receivedAt:at('10')})];
 const [again,short,first]=read(thread,[],[{conversation,at:at('02')},{conversation,at:at('03')},{conversation,at:at('11')},{conversation:'autre',at:at('12')}]).requests;
 assert.deepEqual([first.reponseLe,short.reponseLe,again.reponseLe],['2026-12-03','','2026-12-11']);assert.deepEqual([short.projet,short.client,short.periode],['ALFAMARE','Agence test',5]);assert.ok(again.relance&&!first.relance);assert.deepEqual(again.points,[]);
 const closing=mail('ALFAMARE - Agence test','Les dépenses de la période 5 du projet ALFAMARE sont certifiées.',{receivedAt:at('20')}),other=mail('ALFAMARE - Agence test','Les dépenses de la période 4 du projet ALFAMARE sont certifiées.',{receivedAt:at('20')});
 assert.equal(one([thread[0],closing]).closLe,'2026-12-20');assert.equal(one([thread[0],other]).closLe,'');assert.equal(one([thread[0],{...closing,receivedAt:'2026-11-20T09:00:00Z'}]).closLe,'');
 const byNumber=mail('ALFAMARE - Agence test','Les dépenses du rapport 4 du projet ALFAMARE ont été certifiées.',{receivedAt:at('20')});assert.equal(one([thread[0],byNumber]).closLe,'');assert.equal(one([thread[0],byNumber],[dossier('a','ALFAMARE','Agence test','P5',{numero:'4'})]).closLe,'2026-12-20','période et numéro reliés par le dossier');
 assert.equal(read([thread[0],{...thread[0],id:'copie'}]).requests.length,1,'même mail rangé deux fois');
});
test('mail déjà enregistré, y compris depuis l’autre boîte',()=>{
 const d=dossier('a','ALFAMARE','Agence test','P5'),r=one(mail('ALFAMARE - Agence test - P5',ask),[d]);assert.equal(m.alreadyRecorded(r,[d]),false);
 const saved={...d,...m.recordRequests(d,[{request:r,answered:false}]).dossier},copy=one(mail('RE: ALFAMARE - Agence test - P5',ask.replaceAll('\n\n','\n \n'),{name:'Livia Fictive',link:'https://outlook.office365.com/owa/?ItemID=autre',receivedAt:day+'T09:00:07Z'}));
 assert.ok(m.alreadyRecorded(copy,[saved]));assert.ok(!m.alreadyRecorded(one(mail('TRAMONTANA - Agence test - P5',ask)),[saved]),'même texte, autre projet');assert.ok(!m.alreadyRecorded(one(mail('ALFAMARE - Agence test - P5',ask,{receivedAt:'2026-12-24T09:00:00Z'})),[saved]));
 const midnight=one(mail('ALFAMARE - Agence test - P5',ask,{receivedAt:'2026-12-22T23:00:03Z'})),late={...d,...m.recordRequests(d,[{request:one(mail('ALFAMARE - Agence test - P5',ask,{receivedAt:'2026-12-22T22:59:58Z'})),answered:false}]).dossier};assert.equal(midnight.recuLe,'2026-12-23');assert.ok(m.alreadyRecorded(midnight,[late]));
 const pair=read(mail('PROJET ALFAMARE _ R3 & R4 _ Agence test',ask)).requests,r3=dossier('r3','ALFAMARE','Agence test','R3'),r4=dossier('r4','ALFAMARE','Agence test','R4'),half={...r3,...m.recordRequests(r3,[{request:pair[0],answered:false}]).dossier};
 assert.deepEqual(pair.map(x=>m.alreadyRecorded(x,[half,r4])),[true,false],'le second rapport reste proposé');
});
test('enregistrement : rien d’effacé, demandes dans l’ordre, limites annoncées',()=>{
 const d=dossier('a','ALFAMARE','Agence test','P5',{note:'ma note',prochaineAction:'mon action',statut:'rouvert',transmisLe:'2026-11-01',pointsDemandes:['Ancien point']}),at=(n,text=ask,extra={})=>one(mail('ALFAMARE - Agence test - P5',text,{receivedAt:`2026-12-${n}T09:00:00Z`,...extra}));
 const late=at('20','Merci de compléter la demande d’intégration ci-dessous :\n- ancien POINT\n- nouvelle pièce'),early=at('05'),{dossier:next,notes}=m.recordRequests(d,[{request:late,answered:false},{request:early,answered:false}]);
 assert.deepEqual([next.demandeLe,next.echeance,next.certificateur],['2026-12-20','2027-01-06','FICTIVE Livia']);assert.deepEqual(next.historique.map(e=>e.date),['2026-12-05','2026-12-20']);assert.deepEqual(next.pointsDemandes,['Ancien point','Facture Hôtel Mirage : joindre la preuve de paiement','nouvelle pièce']);assert.deepEqual(notes,[]);
 for(const k of ['note','prochaineAction','statut','transmisLe','certifieLe','jemsRef','reponduLe'])assert.equal(next[k],d[k],k);assert.ok(m.openRequest(next));assert.deepEqual(m.validateDossier(next).historique,next.historique);assert.equal(m.recordRequests(next,[{request:early,answered:false}]).dossier.historique.length,2,'pas de doublon');
 const older=m.recordRequests({...d,demandeLe:'2026-12-15',echeance:'2026-12-30'},[{request:early,answered:false}]).dossier;assert.deepEqual([older.demandeLe,older.echeance,older.historique.length],['2026-12-15','2026-12-30',1]);
 assert.equal(m.recordRequests({...d,demandeLe:'2026-12-01',echeance:'2026-12-10'},[{request:late,answered:false}]).dossier.echeance,'','échéance dépassée d’une demande précédente');
 // La relance garde la demande d'origine, sauf si elle avait déjà reçu une réponse.
 const again=at('21','Je me permets de vous relancer concernant ma demande d’intégration du 5 décembre, réponse attendue pour le 28 décembre 2026 au plus tard.'),kept=m.recordRequests({...d,demandeLe:'2026-12-05',echeance:'2026-12-20',certificateur:'Autre'},[{request:again,answered:false}]).dossier;assert.deepEqual([kept.demandeLe,kept.echeance,kept.certificateur,kept.historique.length],['2026-12-05','2026-12-28','Autre',1]);
 assert.equal(m.recordRequests({...d,demandeLe:'2026-12-05',reponduLe:'2026-12-08'},[{request:again,answered:false}]).dossier.demandeLe,'2026-12-21');
 // Réponse cochée : jamais au détriment d'une demande plus récente.
 const replied={...early,reponseLe:'2026-12-22'};assert.equal(m.openRequest(m.recordRequests(d,[{request:replied,answered:true}]).dossier),false);const both=m.recordRequests(d,[{request:replied,answered:true},{request:late,answered:false}]);assert.ok(m.openRequest(both.dossier));assert.match(both.notes[0],/non notée/);
 const long='Merci de compléter la demande d’intégration ci-dessous :\n'+Array.from({length:230},(_,i)=>'- point '+i+' '+'mot '.repeat(i?40:700)).join('\n'),big=m.recordRequests(d,[{request:at('22',long),answered:false}]);
 assert.equal(big.dossier.pointsDemandes.length,200);assert.ok(big.notes.some(n=>/3\d points non ajoutés/.test(n)));assert.ok(big.dossier.historique.length>1);assert.equal(big.dossier.historique.map(e=>e.texte.split('\n').slice(3).join('\n')).join('').replace(/\s/g,''),long.replace(/\s/g,''));assert.doesNotThrow(()=>m.validateDossier(big.dossier));
 assert.throws(()=>m.recordRequests({...d,historique:Array.from({length:500},()=>({date:'',qui:'',texte:'x'}))},[{request:early,answered:false}]),/500 échanges/);
 const made=m.newDossier({projet:'ZEPHYR',client:'Agence test',rapport:'P5'},[early]);assert.equal(made.statut,'controle');assert.equal(m.newDossier({projet:'ZEPHYR',client:'Agence test',rapport:'R2'},[{...early,periode:null,numero:2,rouvert:true}]).statut,'rouvert');assert.throws(()=>m.newDossier({projet:'',client:'x',rapport:'P5'},[early]),/projet/);
});
test('référence, date et heure du mail',()=>{
 const r=one(mail('ALFAMARE - Agence test - P5',ask)),d=m.recordRequests(dossier('d','ALFAMARE','Agence test','P5'),[{request:r,answered:false}]).dossier,[e]=m.validateDossier(d).historique;
 assert.equal(m.parisTime('2026-12-22T13:05:00Z'),'14:05');assert.equal(m.parisTime('2026-07-22T22:05:00Z'),'00:05');assert.equal(e.heure,m.parisTime(r.recuA));assert.equal(m.mailOf(e).objet,r.objet);assert.equal(m.mailOf(e).texte,r.texte);assert.equal(m.mailOf({date:'',qui:'',texte:'Appel du pôle'}),null);
 for(const heure of ['25:00','9:00',12])assert.ok(!('heure' in m.validateDossier({...d,historique:[{...e,heure}]}).historique[0]));
});
test('liens',()=>{for(const link of ['javascript:alert(1)','https://exemple.invalid/mail','http://outlook.office365.com/x'])assert.equal(one(mail('ALFAMARE - P5',ask,{link})).lien,'',link);assert.ok(one(mail('ALFAMARE - P5',ask)).lien);});
