import assert from 'node:assert/strict';
import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from 'node:crypto';
import {testEnvironment,users} from '../marches/test.mjs';
import {migrateCertifications as migrateTracking} from './certifications-schema.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {seedBusinessDocument} from './business-migration.mjs';
import {classify,sameBody} from './certifications-clients.ts';
import {abandoned,applyReport,expectedReports,fresh,sameReport,openRequest,toWrite,upcoming,urgency,matchReport,matchReports,reportKey,sameClient,sameProject,validateDossier} from './certifications-domain.ts';

delete process.env.MARCHES_TEST_WORKER;process.env.MARCHES_TEST_COMPATIBILITY_DATE='2026-06-09';
// La rubrique lit aussi la base clients et les affaires, installées avant elle.
const migrateCertifications=async db=>{await migrateBilling(db);await migrateTracking(db);};
let checks=0;const check=async(name,fn)=>{await fn();console.log('OK '+name);checks++;};
const base={projet:'Alpha',client:'Client Démo',rapport:'P3',statut:'envoye',transmisLe:'2026-10-01'};
const report={ref:'10/20/30',projet:'ALPHA',client:'Client Demo',numero:2,periode:3,statut:'certifie',envoyeLe:'2026-10-02',certifieLe:'2026-11-05'};
await check('Validation des dossiers',()=>{
 const d=validateDossier({...base,historique:[{date:'2026-10-02',qui:'Pôle',texte:'x',lien:'javascript:alert(1)'}]});assert.equal(d.historique[0].lien,undefined);
 for(const bad of [null,[],{},{...base,projet:''},{...base,statut:'constructor'},{...base,transmisLe:'2026-02-30'},{...base,note:'a'.repeat(5001)},{...base,statut:'transmis'}])assert.throws(()=>validateDossier(bad));
});
await check('Rapprochement sans supposition',()=>{
 const d={...validateDossier(base),id:'a',version:1,updatedAt:'',updatedBy:''};
 assert.deepEqual(reportKey('P3'),{kind:'P',number:3});assert.deepEqual(reportKey('R.2 final'),{kind:'R',number:2});assert.equal(reportKey('rapport final'),null);
 assert.ok(sameProject('ALPHA 2','alpha-2'));assert.ok(!sameProject('',''));assert.ok(sameClient('OEC','Office Environnement Corse'));assert.ok(!sameClient('CDC','Client Démo'));
 assert.equal(matchReport(report,[d])?.id,'a');assert.equal(matchReport(report,[d,{...d,id:'b'}]),null);assert.equal(matchReport({...report,periode:4},[d]),null);
 assert.equal(matchReport({...report,periode:null},[d]),null);assert.equal(matchReport(report,[{...d,jemsRef:'autre'}]),null);
 assert.deepEqual(matchReports([report,{...report,ref:'x',numero:3}],[d]).map(m=>m.dossier),[null,null]);
});
await check('Jems fait foi pour le statut, le reste est conservé',()=>{
 const d=validateDossier({...base,note:'à garder',demandeLe:'2026-10-20'});assert.ok(openRequest(d));
 const seen=applyReport(d,report,'2026-12-22T00:00:00Z',users[0],'x@jems.invalid');assert.equal(seen.statut,'certifie');assert.equal(seen.certifieLe,'2026-11-05');assert.equal(seen.note,'à garder');assert.equal(seen.demandeLe,'2026-10-20');assert.equal(seen.jemsCompte,'x@jems.invalid');assert.ok(!openRequest(seen));
 const back=applyReport(seen,{...report,statut:'rouvert'},'x',users[0],'y');assert.equal(back.statut,'rouvert');assert.equal(back.certifieLe,'');assert.ok(openRequest(back));
});

await check('Clients reconnus malgré les sigles, sans confondre deux organismes',()=>{
 for(const [a,b] of [['OER','OER - OFFICE DES EAUX DE LA ROCHE'],['ES PACA','EMPLOI SERVICE PACA'],['CD Nord','Conseil Départemental du Nord'],['PP6 EPXYZ','EPXYZ'],['CCI V','CCI Vallée'],['CCI de VALLEE','CCI Vallée'],['ABRI Ville','PRESTATAIRE/CENTRALE ABRI VILLE']])assert.ok(sameBody(a,b),a+' = '+b);
 for(const [a,b] of [['CD 07','CD Nord'],['CD Nord','CCI du Nord'],['PN ALTO','PN BASSO'],['','x'],['de la','de la']])assert.ok(!sameBody(a,b),a+' ≠ '+b);
 assert.ok(sameBody('RVS','ROUGE VERT SAS'));assert.ok(!sameBody('RVS','ROUGE VERT SAS',false),'un sigle seul ne suffit pas');
});
await check('Chef de file : seuls les clients sont suivis, projet par projet',()=>{
 const p=(id,projet,client,saisi)=>({owner:`1/${id}/`,projet,client,saisi}),clients=[{names:['Office des eaux','ODE']},{names:['Département du Nord','Conseil départemental du Nord']},{names:['Chambre du littoral','CDL','Établissement du littoral','EDL']}],deals=[{client:'ODE - OFFICE DES EAUX',text:'AMO PROJ-MAB'},{client:'CABINET/CENTRALE CD NORD',text:'AMO PROJ GEO'},{client:'OFFICE DES EAUX - PROJ GEO',text:''},{client:'EMPLOI SERVICE SUD',text:'MISSION'}];
 const see=(rows,choices=new Map(),c=clients)=>classify(rows,c,deals,choices).map(x=>x.etat);
 assert.deepEqual(see([p(1,'PROJ-MAB','ODE'),p(2,'PROJ-MAB','CD Nord'),p(3,'PROJ-MAB','PARCO ALTO'),p(4,'PROJ-GEO','CD Nord'),p(5,'Proj.Geo','ODE'),p(6,'PROJ-GEO','GEOPARCO')]),['suivi','verifier','masque','suivi','suivi','masque']);
 // Aucun partenaire du projet n'a de trace : un client reste suivi. Deux noms du même client ne s'opposent pas.
 assert.deepEqual(see([p(1,'NEUF','CDL'),p(2,'NEUF','EDL'),p(3,'NEUF','ES Sud'),p(4,'NEUF','INCONNU')]),['suivi','suivi','suivi','masque']);
 // Mêmes initiales qu'une affaire sans rapport : ce n'est pas un client.
 assert.deepEqual(classify([p(1,'PROJ-MAB','RVS')],clients,[{client:'ROUGE VERT SAS',text:'AMO'}],new Map()).map(x=>x.etat),['masque']);
 assert.deepEqual(see([p(1,'PROJ-MAB','PARCO ALTO',true)]),['verifier'],'déjà annoté : jamais masqué sans demander');
 assert.deepEqual(see([p(1,'PROJ-MAB','ODE'),p(2,'PROJ-MAB','PARCO ALTO')],new Map([['1/1/',false],['1/2/',true]])),['masque','suivi']);
});

await check('Rapports attendus d’après le calendrier du projet',()=>{
 const c=(periode,fin,limite,closed=false)=>({periode,fin,limite,closed}),plan=[c(1,'2025-07-31','2025-10-14',true),c(2,'2026-01-31','2026-06-08',true),c(3,'2026-07-31','2026-10-14'),c(4,'2027-01-31','2027-04-16'),c(5,'2027-07-31','2027-10-14')];
 const see=(reports,today='2026-12-22')=>expectedReports(plan,reports,today).map(x=>[x.numero,x.deadline.periode]);
 assert.deepEqual(see([{numero:1,periode:2}]),[[2,3],[3,4]]);assert.deepEqual(see([]),[[1,3],[2,4]]);assert.deepEqual(see([{numero:1,periode:2},{numero:2,periode:3}]),[[3,4]]);
 assert.deepEqual(see([{numero:1,periode:2},{numero:2,periode:null}]),[[3,4]],'un brouillon sans période occupe la place');assert.deepEqual(see([{numero:9,periode:5}]),[]);assert.deepEqual(expectedReports([c(2,'2026-01-31','2026-04-14'),c(4,'2027-01-31','2027-04-16')],[{numero:1,periode:3}],'2026-12-22'),[],'ligne couvrant deux périodes');
 const d=validateDossier({...base,statut:'a_creer',finPeriode:'2027-01-31',dateLimite:'2027-04-16'});
 assert.ok(upcoming(d,'2027-01-31'));assert.ok(!toWrite(d,'2027-01-31'));assert.ok(toWrite(d,'2027-02-01'));
 assert.deepEqual(['2027-01-31','2027-02-01','2027-03-05','2027-04-05','2027-05-01'].map(t=>urgency(d,t)),[null,'calm','warn','critical','critical']);assert.throws(()=>validateDossier({...base,numero:'x'}));
});

await check('Brouillons dépassés : écartés seulement quand un rapport plus récent est déposé',()=>{
 const d=(id,projet,client,partenaire,statut,numero,finPeriode='',more={})=>({...validateDossier({projet,client,statut,numero,finPeriode,rapport:'R'+numero,...more}),jemsRef:partenaire&&`9/${partenaire}/${id}`,id:String(id),version:1,updatedAt:'',updatedBy:''}),see=list=>[...abandoned(list)].sort();
 // Même partenaire : période suivante, même période au numéro suivant, période inconnue.
 assert.deepEqual(see([d(1,'A','X',1,'brouillon','1','2026-01-31'),d(2,'A','X',1,'envoye','2','2026-07-31')]),['1']);
 assert.deepEqual(see([d(1,'A','X',1,'brouillon','3','2026-02-28'),d(2,'A','X',1,'certifie','4','2026-02-28')]),['1']);
 assert.deepEqual(see([d(1,'A','X',1,'brouillon','2'),d(2,'A','X',1,'rouvert','3','2026-07-31')]),['1']);
 // La période en cours reste, même numérotée avant ; un rapport d'un autre partenaire, un brouillon ou un rapport à créer n'écartent rien.
 assert.deepEqual(see([d(1,'A','X',1,'certifie','2','2026-01-31'),d(2,'A','X',1,'brouillon','3'),d(3,'A','X',1,'brouillon','1','2026-07-31'),d(4,'A','Y',2,'certifie','9','2027-01-31'),d(5,'A','X',1,'a_creer','4','2027-01-31'),d(6,'A','X',1,'brouillon','4','2026-07-31')]),[]);
 assert.deepEqual(see([d(1,'A','X',1,'brouillon','1','2026-01-31',{demandeLe:'2026-08-01'}),d(2,'A','X',1,'envoye','2','2026-07-31')]),[],'demande du pôle en cours');
 assert.deepEqual(see([d(1,'A','X',1,'envoye','4','2026-07-31'),d(2,'A','X',1,'brouillon','5','2026-01-31')]),[],'période oubliée, rattrapée après coup');
 // L'EPCIC a pris la suite de la CCI dans ce projet, et dans ce projet seulement.
 const heir=[d(1,'A','CCI de Corse',1,'certifie','4','2026-02-28'),d(2,'A','CCI de Corse',1,'brouillon','5'),d(3,'A','PP6 EPCIC',2,'envoye','1','2026-08-31')];
 assert.deepEqual(see(heir),['2']);assert.deepEqual(see(heir.slice(0,2)),[]);assert.deepEqual(see([...heir.slice(0,2),{...heir[2],projet:'B'}]),[]);assert.deepEqual(see([heir[1],heir[2]]),['2'],'rien de déposé par la CCI');
 assert.deepEqual(see([{...heir[0],finPeriode:'2026-08-31'},heir[1],heir[2]]),[],'la CCI a déposé la même période');assert.deepEqual(see([heir[0],{...heir[1],finPeriode:'2027-02-28'},heir[2]]),[],'période que l’EPCIC n’a pas encore déposée');assert.deepEqual(see([heir[0],{...heir[1],client:'CCI du Var'},heir[2]]),[]);
 // Rapports encore attendus de la CCI : écartés dès que l'EPCIC a créé le sien, même pour une période plus lointaine. Ceux de l'EPCIC restent.
 const due=[d(1,'A','CCIC',1,'certifie','2','2026-01-31'),d(2,'A','CCIC',1,'a_creer','4','2027-07-31'),d(3,'A','EPCIC',2,'envoye','1','2026-07-31'),d(4,'A','EPCIC',2,'a_creer','2','2027-01-31')];
 assert.deepEqual(see(due),['2']);assert.deepEqual(see([due[0],due[1],{...due[2],statut:'brouillon'},due[3]]),['2'],'rapport de l’EPCIC créé, pas encore déposé');
 assert.deepEqual(see([due[0],due[1],due[3]]),[],'l’EPCIC n’a encore rien créé');assert.deepEqual(see([due[1],{...due[2],projet:'B'}]),[]);assert.deepEqual(see([{...due[1],demandeLe:'2026-12-01'},due[2]]),[],'demande du pôle en cours');
 assert.deepEqual(see([due[0],{...due[1],finPeriode:'2027-07-31'},{...due[0],id:'5',statut:'brouillon',finPeriode:'2027-01-31',numero:'3'},due[2]]),[],'la CCI prépare encore un rapport');assert.deepEqual(see([{...due[0],finPeriode:''},due[1],due[2]]),[],'dernier dépôt sans date : aucun doute tranché');
 // Dossiers saisis à la main, sans référence JEMS.
 assert.deepEqual(see([d(1,'A','X',0,'brouillon','1','2026-01-31'),d(2,'a','x',0,'envoye','2','2026-07-31')]),['1']);
});

const pm='vincenti.paulmichel@cdinnov.com';
// Faux JEMS : aucune requête ne sort de la machine.
const remote={calls:[],password:'secret-fictif',session:1,status:'Submitted',down:false};
const jems=async request=>{const u=new URL(request.url);assert.equal(u.origin,'https://jems.interreg-marittimo.eu');remote.calls.push(request.method+' '+u.pathname);
 if(remote.down)return new Response('panne',{status:503});
 if(u.pathname==='/api/auth/login'){const b=await request.json();return ['pascal','autre@jems.invalid'].includes(b.email===users[0]?'pascal':b.email)&&b.password===remote.password?Response.json({id:7,name:b.email},{headers:{'Set-Cookie':'JSESSIONID=s'+(++remote.session)+'; Path=/; HttpOnly'}}):Response.json({code:'x'},{status:401});}
 if(request.headers.get('cookie')!=='JSESSIONID=s'+remote.session)return Response.json({},{status:401});
 const period={number:3,start:13,end:18};
 return ({'/api/project/mine/unpaged':()=>Response.json([{id:10,customIdentifier:'IFM001',acronym:'ALPHA'},{id:11,customIdentifier:'IFM002',acronym:'BETA'}]),
  '/api/project/10/contracting/reporting':()=>remote.plan?Response.json([{id:1,type:'Finance',periodNumber:3,date:'2026-10-14',linkedSubmittedProjectReportNumbers:[3]},{id:2,type:'Both',periodNumber:4,date:'2020-04-16',linkedSubmittedProjectReportNumbers:[]},{id:3,type:'Content',periodNumber:5,date:'2020-05-16'},{id:4,type:'Both',periodNumber:255,date:'2099-01-01'}]):Response.json({},{status:403}),
  '/api/project/10/contracting/monitoring/periods':()=>Response.json([{number:3,endDate:'2019-07-31'},{number:4,endDate:'2020-01-31'},{number:5,endDate:'2020-07-31'}]),
  '/api/project/10/versions':()=>Response.json([{version:'2.0',status:'CONTRACTED',createdAt:'2026-01-02T00:00:00Z'},{version:'1.0',status:'APPROVED',createdAt:'2025-01-02T00:00:00Z'}]),
  '/api/project/report/partner/listPartners/byProjectId/10':()=>{assert.equal(u.searchParams.get('version'),'2.0');return Response.json([{id:20,abbreviation:'Client Demo',sortNumber:1},{id:21,abbreviation:'Autre',sortNumber:2}]);},
  '/api/project/report/partner/byPartnerId/20':()=>Response.json({content:[{id:31,reportNumber:2,status:remote.status,firstSubmission:'2026-10-02T22:30:00Z',controlEnd:'2026-11-05T10:00:00Z',periodDetail:period},{id:32,reportNumber:9,status:'Draft',periodDetail:null},...(remote.created?[{id:33,reportNumber:10,status:'Draft',periodDetail:{number:4}}]:[])].filter(r=>r.id!==32||!remote.plan)}),
  '/api/project/report/partner/byPartnerId/21':()=>remote.second?Response.json({content:[{id:40,reportNumber:1,status:'ReOpenCertified',firstSubmission:'2026-10-02T08:00:00Z',periodDetail:remote.plan?{number:3}:null}]}):Response.json({},{status:403})}[u.pathname]||(()=>new Response('',{status:404})))();};
const ctx=await testEnvironment({outboundService:jems,bindings:{JEMS_CREDENTIALS_KEY:'k'.repeat(48)}});
try{
 await migrateCertifications(ctx.db);await migrateCertifications(ctx.db);
 const accounts={...ctx.accounts,[pm]:{...ctx.accounts[users[1]],name:'Binôme test'},'boulanger.albert@cdinnov.com':{...ctx.accounts[users[0]],name:'Autre direction'}};
 await ctx.setPortal(JSON.stringify({auth:{accounts,allowed:Object.keys(accounts)}}));
 const [a,b,c,admin]=await Promise.all([users[0],pm,users[1],'boulanger.albert@cdinnov.com'].map(e=>ctx.login(e)));
 const call=(who,path='',method='GET',body,version)=>ctx.worker.dispatchFetch('https://test/api/v1/certifications'+path,{method,headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1',...(who?{Cookie:who.cookie}:{}),...(body?{'Content-Type':'application/json'}:{}),...(version?{'If-Match':String(version)}:{})},body:body&&JSON.stringify(body)});
 await check('Suivi ouvert à toute personne connectée, et à elle seule',async()=>{
  for(const [p,m,x] of [['','GET'],['/dossiers','POST',base],['/import','POST',{dossiers:[base]}],['/jems/account','PUT',{username:'x',password:'y'}],['/jems/check','POST',{projet:'Alpha'}],['/jems/session','POST',{username:'x',password:'y'}],['/jems/projects','POST',{}],['/reset','POST',{dossiers:0}]])assert.equal((await call(null,p,m,x)).status,401,p);
  for(const who of [a,b,c,admin]){const r=await call(who);assert.equal(r.status,200);assert.deepEqual((await r.json()).team.map(t=>[t.email,t.me]),[[who.email||(await (await call(who)).json()).me,true]],'chacun ne voit que lui');}
 });
 let d;
 await check('Chacun son suivi : rien d’un collègue n’est lu, modifié ni supprimé',async()=>{
  let r=await call(a,'/dossiers','POST',base);assert.equal(r.status,201);d=(await r.json()).dossier;
  for(const other of [b,c,admin]){assert.deepEqual((await(await call(other)).json()).dossiers,[],'la direction non plus');assert.equal((await call(other,'/dossiers/'+d.id,'PUT',{...base,note:'intrus'},1)).status,409);assert.equal((await call(other,'/dossiers/'+d.id,'DELETE',undefined,1)).status,409);assert.equal((await call(other,'/reset','POST',{dossiers:1})).status,404);}
  assert.deepEqual((await(await call(a)).json()).dossiers.map(x=>[x.id,x.version,x.note]),[[d.id,1,base.note||'']]);
  assert.equal((await call(a,'/dossiers/'+d.id,'PUT',{...base,note:'vu'})).status,428);
  r=await call(a,'/dossiers/'+d.id,'PUT',{...base,note:'vu'},1);assert.equal(r.status,200);assert.equal((await r.json()).dossier.updatedBy,users[0]);
  assert.equal((await call(a,'/dossiers/'+d.id,'PUT',{...base,note:'perdu'},1)).status,409);
  assert.equal((await call(a,'/dossiers/'+d.id,'DELETE',undefined,1)).status,409);assert.equal((await call(a,'/dossiers/'+d.id,'DELETE',undefined,2)).status,200);
  assert.deepEqual((await ctx.db.prepare('SELECT action FROM cert_dossier_history ORDER BY rowid').all()).results.map(x=>x.action),['insert','update','delete']);
 });
 await check('Import complet ou refusé, sans remplacement',async()=>{
  assert.equal((await call(a,'/import','POST',{dossiers:[{...base,id:'d-1'},{projet:'x'}]})).status,400);assert.equal((await(await call(a)).json()).dossiers.length,0);
  const heavy=Array.from({length:60},()=>({date:'2026-10-02',qui:'Pôle',texte:'a'.repeat(2000)}));const big=await call(a,'/dossiers','POST',{...base,projet:'Lourd',historique:heavy});assert.equal(big.status,201);await call(a,'/dossiers/'+(await big.json()).dossier.id,'DELETE',undefined,1);
  const rows={dossiers:[{...base,id:'d-1'},{...base,id:'d-2',rapport:'P4'}]};
  assert.deepEqual(await(await call(a,'/import','POST',rows)).json(),{added:2,completed:0,skipped:0,refused:[],check:[]});const again=await(await call(a,'/import','POST',rows)).json();assert.deepEqual([again.added,again.skipped,again.refused.map(r=>r.raison)],[0,2,['déjà dans le suivi','déjà dans le suivi']]);
  // Le même fichier importé par un collègue entre dans son propre suivi, sous d'autres identifiants.
  const other=async()=>(await(await call(b)).json()).dossiers,mine=JSON.stringify((await(await call(a)).json()).dossiers);assert.equal((await(await call(b,'/import','POST',rows)).json()).added,2);assert.equal((await(await call(b,'/import','POST',rows)).json()).added,0);
  assert.equal(JSON.stringify((await(await call(a)).json()).dossiers),mine);const theirs=await other();assert.deepEqual([theirs.length,theirs.some(d=>['d-1','d-2'].includes(d.id))],[2,false]);assert.equal((await(await call(b,'/reset','POST',{dossiers:2})).json()).removed,2);assert.deepEqual(await other(),[]);assert.deepEqual((await(await call(a)).json()).resets||[],[],'la corbeille d’un collègue n’est pas visible');
  // Identifiants pris puis libérés par l'autre personne : réimporter ou restaurer ne double rien.
  await call(b,'/import','POST',rows);const cleared=await(await call(a,'/reset','POST',{dossiers:2})).json();assert.equal(cleared.removed,2);assert.equal((await(await call(b,'/import','POST',rows)).json()).added,0);
  assert.equal((await(await call(b,'/reset','POST',{dossiers:2})).json()).removed,2);await call(b,'/import','POST',rows);assert.ok((await other()).some(d=>d.id==='d-1'));
  await call(a,'/reset/undo','POST',{id:cleared.id});assert.equal((await(await call(a,'/import','POST',rows)).json()).added,0);assert.equal((await(await call(a)).json()).dossiers.length,2);
  // Remise en place : chacun repart des identifiants d'origine pour la suite.
  await ctx.db.prepare('DELETE FROM cert_dossiers').run();await ctx.db.prepare('DELETE FROM cert_trash').run();assert.equal((await(await call(a,'/import','POST',rows)).json()).added,2);
  
 });
 await check('Contrôle impossible sans compte JEMS connecté',async()=>{assert.equal((await call(a,'/jems/check','POST',{projet:'Alpha'})).status,409);});
 const check1=(who,projet='Alpha',token)=>call(who,'/jems/check','POST',{projet,token}),account=(who,password)=>call(who,'/jems/account','PUT',{password});
 await check('Compte JEMS vérifié avant d’être conservé, puis chiffré',async()=>{
  assert.equal((await account(a,'faux')).status,422);assert.equal((await ctx.db.prepare('SELECT count(*) n FROM cert_jems_accounts').first()).n,0);
  assert.equal((await account(a,remote.password)).status,200);
  const row=await ctx.db.prepare('SELECT * FROM cert_jems_accounts').first(),raw=JSON.stringify(row);assert.ok(!raw.includes('secret-fictif')&&!raw.includes('jems.invalid')&&!raw.includes('JSESSIONID'));
  const seen=await(await call(b)).text();assert.ok(!seen.includes('sealed')&&!seen.includes('jems.invalid')&&!seen.includes(row.sealed));
  assert.equal((await check1(b)).status,409,'un collègue ne peut pas utiliser ce compte');
  // Une ligne recopiée sur l'autre compte ne se déchiffre pas.
  await ctx.db.prepare('INSERT INTO cert_jems_accounts VALUES(?,?,?,?,?,NULL)').bind(pm,row.sealed,row.session_sealed,row.session_expires,row.connected_at).run();assert.equal((await check1(b)).status,409);
  await call(b,'/jems/account','DELETE');assert.equal((await(await call(a)).json()).team[0].connected,true);const other=(await(await call(b)).json()).team;assert.deepEqual([other.length,other[0].email,other[0].connected],[1,pm,false],'la connexion d’un collègue n’est pas visible');
 });
 await check('Le contrôle met à jour le bon dossier et laisse le doute à la personne',async()=>{
  const r=await(await check1(a)).json();assert.equal(r.found,true);assert.equal(r.updated,1);assert.deepEqual(r.partners.map(p=>[p.client,p.reports]),[['Client Demo',2]]);assert.equal(r.calendar,false);assert.deepEqual(r.unlinked.map(u=>u.numero),[9]);
  const row=(await(await call(a)).json()).dossiers.find(x=>x.id==='d-1');assert.equal(row.jemsVuPar,users[0]);assert.equal(row.statut,'envoye');assert.equal(row.transmisLe,'2026-10-03');
  assert.equal((await(await check1(a,'Inconnu')).json()).found,false);
  assert.equal((await call(a,'/jems/link','POST',{report:r.unlinked[0]})).status,201);assert.equal((await call(a,'/jems/link','POST',{report:r.unlinked[0]})).status,409);assert.equal((await call(b,'/jems/link','POST',{report:r.unlinked[0],dossierId:'d-2'})).status,404);
 });
 await check('Session JEMS expirée renouvelée seule ; état certifié repris',async()=>{
  remote.session=50;remote.status='Certified';const r=await(await check1(a)).json();assert.equal(r.updated,1,'seul le rapport certifié a changé');assert.equal(r.unlinked.length,0);
  const row=(await(await call(a)).json()).dossiers.find(x=>x.id==='d-1');assert.equal(row.certifieLe,'2026-11-05');assert.equal(row.statut,'certifie');
 });
 await check('Panne, réponse inconnue ou mot de passe changé : aucun dossier modifié',async()=>{
  const before=JSON.stringify((await(await call(a)).json()).dossiers);
  remote.status='EtatInconnu';assert.equal((await check1(a)).status,502);remote.status='Submitted';
  remote.down=true;assert.equal((await check1(a)).status,502);remote.down=false;
  remote.session=90;remote.password='nouveau';assert.equal((await check1(a)).status,422);const tries=remote.calls.length;assert.equal((await check1(a)).status,409);assert.equal(remote.calls.length,tries,'un mot de passe refusé n’est jamais réessayé');
  assert.equal(JSON.stringify((await(await call(a)).json()).dossiers),before);
 });
 await check('Autre compte : tous ses partenaires sont lus, rien n’est conservé',async()=>{
  const session=(who,username='autre@jems.invalid')=>call(who,'/jems/session','POST',{username,password:remote.password});
  assert.equal((await session(b,'inconnu@jems.invalid')).status,422);const r=await(await session(b)).json();assert.ok(!r.token.includes('JSESSIONID'));
  assert.equal((await ctx.db.prepare('SELECT count(*) n FROM cert_jems_accounts').first()).n,0);
  assert.equal((await check1(a,'Alpha',r.token)).status,409,'un jeton ne sert qu’à son auteur');assert.equal((await check1(b,'Alpha','faux')).status,409);
  assert.deepEqual((await(await call(b,'/jems/projects','POST',{token:r.token})).json()).projects.map(p=>p.projet),['ALPHA','BETA']);
  // Le collègue lit le même projet : les rapports entrent dans son suivi, celui de l'autre ne bouge pas.
  remote.second=true;const kept=JSON.stringify((await(await call(a)).json()).dossiers),own=await(await check1(b,'Alpha',r.token)).json();assert.ok(own.created>=2);const theirs=(await(await call(b)).json()).dossiers;assert.equal(theirs.length,own.created);assert.ok(theirs.every(d=>d.updatedBy===pm&&d.jemsVuPar===pm));assert.equal(JSON.stringify((await(await call(a)).json()).dossiers),kept);
  const mine=await(await session(a)).json(),c=await(await check1(a,'Alpha',mine.token)).json();assert.equal(c.account,'autre@jems.invalid');assert.deepEqual(c.partners.map(p=>p.client),['Client Demo','Autre']);assert.deepEqual(c.unlinked.map(u=>[u.client,u.statut]),[['Autre','rouvert']]);
  assert.equal((await call(a,'/jems/link','POST',{report:c.unlinked[0],account:c.account})).status,201);
  const taken=(await(await call(a)).json()).dossiers.find(d=>d.client==='Autre');for(const [who,refused] of [[a,409],[b,404]])assert.equal((await call(who,'/jems/link','POST',{report:{...c.unlinked[0],ref:'autre-ref'},dossierId:taken.id,account:c.account})).status,refused,'un dossier déjà rattaché n’est pas écrasé');
  assert.deepEqual([taken.jemsCompte,taken.jemsVuPar],['autre@jems.invalid',users[0]]);
 });
 await check('Rapport à créer ajouté seul, puis repris quand il est créé sur JEMS',async()=>{
  remote.plan=true;assert.equal((await account(a,remote.password)).status,200);
  const rows=async()=>(await(await call(a)).json()).dossiers.filter(d=>d.finPeriode==='2020-01-31'),before=(await(await call(a)).json()).dossiers.length;
  // d-2 (P4), encore sans référence, est le dossier de cette période : il est réutilisé.
  let r=await(await check1(a)).json();assert.equal(r.calendar,true);let [d]=(await rows()).filter(x=>x.client==='Client Démo');assert.equal(d.id,'d-2');assert.equal(d.statut,'a_creer');assert.equal(d.numero,'3');assert.equal(d.dateLimite,'2020-04-16');assert.equal(d.transmisLe,'');
  const other=(await rows()).find(x=>x.client==='Autre');assert.equal(other.numero,'2');assert.equal(r.created,1);assert.equal((await(await call(a)).json()).dossiers.length,before+1);
  r=await(await check1(a)).json();assert.equal(r.created,0,'pas de doublon');
  remote.created=true;await check1(a);d=(await rows()).find(x=>x.id==='d-2');assert.equal(d.statut,'brouillon');assert.equal(d.numero,'10');assert.equal(d.jemsRef,'10/20/33');
  const count=(await(await call(a)).json()).dossiers.length;remote.created=false;await check1(a);d=(await rows()).find(x=>x.id==='d-2');assert.equal(d.statut,'a_creer','brouillon supprimé sur JEMS');assert.equal(d.jemsRef,'10/20/P4');assert.equal((await(await call(a)).json()).dossiers.length,count);
  assert.equal((await(await call(a)).json()).dossiers.find(x=>x.id==='d-1').dateLimite,'2020-04-16','échéance déjà passée par le chef de file ignorée');
 });
 await check('Aucune écriture sur JEMS',()=>assert.deepEqual([...new Set(remote.calls.filter(c=>!c.startsWith('GET ')))],['POST /api/auth/login']));
}finally{await ctx.worker.dispose();}

// Deuxième environnement : faux JEMS réglable, pour les écritures en un seul lot et les projets à nombreux partenaires.
const J={calls:0,parallel:0,peak:0,delay:0,partners:[],reports:{},pages:{},plan:[],periods:[]};
const jems2=async request=>{const path=new URL(request.url).pathname,partner=path.match(/byPartnerId\/(\d+)$/)?.[1];J.calls++;J.peak=Math.max(J.peak,++J.parallel);if(J.delay)await new Promise(r=>setTimeout(r,J.delay));J.parallel--;
 if(path==='/api/auth/login')return Response.json({id:7},{headers:{'Set-Cookie':'JSESSIONID=s; Path=/'}});if(partner&&J.down===Number(partner))return new Response('panne',{status:503});
 const value=path.endsWith('/unpaged')?[null,{id:10,acronym:'ALPHA'}]:path.endsWith('/versions')?[{version:'1',status:'CONTRACTED',createdAt:'2026-01-01'}]:path.includes('listPartners')?J.partners:path.endsWith('/reporting')?J.plan:path.endsWith('/periods')?J.periods:partner?partner in J.pages?J.pages[partner]:{content:J.reports[partner]||[]}:undefined;
 return value===undefined?new Response('',{status:404}):Response.json(value);};
const two=await testEnvironment({outboundService:jems2,bindings:{JEMS_CREDENTIALS_KEY:'k'.repeat(48)}});
try{
 const accounts={...two.accounts,[users[0]]:{...two.accounts[users[0]],role:'admin'},[pm]:{...two.accounts[users[1]],role:'collaborator'}};await two.setPortal(JSON.stringify({auth:{accounts,allowed:Object.keys(accounts)}}));
 const [a,b]=await Promise.all([users[0],pm].map(e=>two.login(e))),raw=(who,path,method='GET',body,version)=>two.worker.dispatchFetch('https://test/api/v1/'+path,{method,headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1',Cookie:who.cookie,...(body?{'Content-Type':'application/json'}:{}),...(version?{'If-Match':String(version)}:{})},body:body&&JSON.stringify(body)});
 // La rubrique n'est pas encore installée : réinitialiser un compte reste possible.
 await check('Réinitialisation de compte sans les tables de la rubrique',async()=>{
  const reset=await raw(a,'portal/accounts','POST',{email:pm,action:'reset'});assert.equal(reset.status,200);await two.setPortal(JSON.stringify({auth:{accounts,allowed:Object.keys(accounts)}}));
 });
 await migrateCertifications(two.db);
 const call=(who,path='',...rest)=>raw(who,'certifications'+path,...rest),list=async()=>(await(await call(a)).json()).dossiers,rows=async sql=>(await two.db.prepare(sql).all()).results,history=async()=>(await rows('SELECT count(*) n FROM cert_dossier_history'))[0].n;
 const reset=async()=>{for(const t of ['cert_dossiers','cert_dossier_history','cert_hidden'])await two.db.prepare('DELETE FROM '+t).run();Object.assign(J,{partners:[{id:20,abbreviation:'Client Demo'}],reports:{},pages:{},plan:[],periods:[],delay:0,down:0});};
 const run=async(who=a)=>{let steps=0,last={},r;do{J.calls=0;r=await call(who,'/jems/check','POST',{projet:'ALPHA',suite:last.suite});last=await r.json();steps++;assert.ok(J.calls<=30,'appels à JEMS par requête : '+J.calls);}while(r.status===200&&last.suite);return {status:r.status,steps,...last};};
 const rep=(id,number,status,period)=>({id,reportNumber:number,status,firstSubmission:'2026-10-02T08:00:00Z',periodDetail:period?{number:period}:null}),D={projet:'ALPHA',client:'Client Demo',rapport:'P3',statut:'envoye'};
 const calendar=(closed=[])=>{J.plan=[3,4,5].map(n=>({type:'Both',periodNumber:n,date:`202${n+1}-04-16`,linkedSubmittedProjectReportNumbers:closed.includes(n)?[1]:[]}));J.periods=[{number:3,endDate:'2020-07-31'},{number:4,endDate:'2021-01-31'},{number:5,endDate:'2099-07-31'}];};
 for(const who of [a,b])assert.equal((await call(who,'/jems/account','PUT',{password:'fictif'})).status,200);
 const many=n=>Array.from({length:n},(_,i)=>({...D,id:'n-'+(i+1),rapport:'P'+(i+1)}));

 await check('Contrôle écrit en entier ou pas du tout',async()=>{
  await reset();await call(a,'/import','POST',{dossiers:many(60)});J.reports[20]=many(60).map((_,i)=>rep(100+i,i+1,'Certified',i+1));
  await two.db.prepare("CREATE TRIGGER panne BEFORE UPDATE OF version ON cert_dossiers WHEN NEW.id='n-30' BEGIN SELECT RAISE(ABORT,'panne'); END").run();
  assert.equal((await run()).status,503);assert.ok((await list()).every(d=>d.statut==='envoye'&&d.version===1&&!d.jemsVuLe));await two.db.prepare('DROP TRIGGER panne').run();
  const r=await run();assert.equal(r.updated,60);assert.deepEqual(r.busy,[]);assert.ok((await list()).every(d=>d.statut==='certifie'&&d.version===2));
 });
 await check('Dossier modifié pendant le contrôle : lui seul est laissé, et signalé',async()=>{
  await reset();await call(a,'/import','POST',{dossiers:many(3)});J.reports[20]=many(3).map((_,i)=>rep(100+i,i+1,'Certified',i+1));
  await two.db.prepare(`CREATE TRIGGER binome AFTER UPDATE OF version ON cert_dossiers WHEN NEW.id='n-1' BEGIN UPDATE cert_dossiers SET version=version+1,data_json=json_set(data_json,'$.note','du binôme') WHERE id='n-2'; END`).run();
  const r=await run();await two.db.prepare('DROP TRIGGER binome').run();assert.equal(r.status,200);assert.equal(r.updated,2);assert.deepEqual(r.busy,['ALPHA, Client Demo, P2']);
  const kept=(await list()).find(d=>d.id==='n-2');assert.deepEqual([kept.note,kept.statut,kept.jemsVuLe],['du binôme','envoye','']);assert.equal((await run()).updated,1);assert.equal((await list()).find(d=>d.id==='n-2').note,'du binôme');
 });
 await check('Contrôle sans changement : ni version, ni historique, ni saisie perdue',async()=>{
  await reset();await call(a,'/dossiers','POST',D);J.reports[20]=[rep(31,2,'Submitted',3)];await run();const [open]=await list(),lines=await history();
  const r=await run();assert.equal(r.updated,0);const [after]=await list();assert.equal(after.version,open.version);assert.equal(after.jemsVuPar,users[0]);assert.ok(after.jemsVuLe>open.jemsVuLe);assert.equal(await history(),lines);
  const {id,version,updatedAt,updatedBy,...edit}=open,saved=await call(a,'/dossiers/'+id,'PUT',{...edit,note:'saisie longue'},version);assert.equal(saved.status,200);assert.equal((await saved.json()).dossier.jemsVuLe,after.jemsVuLe,'le relevé récent n’est pas remplacé par celui du formulaire');
 });
 await check('Date d’envoi du rapport projet conservée si le calendrier est vide, illisible ou clos',async()=>{
  await reset();await call(a,'/dossiers','POST',{...D,dateLimite:'2027-04-16'});J.reports[20]=[rep(31,2,'Submitted',3)];const kept=async why=>{assert.equal((await run()).status,200);assert.equal((await list()).find(d=>d.rapport==='P3').dateLimite,'2027-04-16',why);};
  await kept('vide');J.plan=[null];await kept('ligne vide');J.plan={};await kept('illisible');calendar([3,4,5]);await kept('clos');calendar();await run();assert.equal((await list()).find(d=>d.rapport==='P3').dateLimite,'2024-04-16');
 });
 await check('Deux rapports pour un rapport attendu : rattachement possible à la main',async()=>{
  await reset();calendar();await call(a,'/dossiers','POST',{...D,rapport:'P4',statut:'a_creer',note:'en cours'});J.reports[20]=[rep(30,1,'Certified',3)];await run();const held=(await list()).find(d=>d.note);assert.equal(held.jemsRef,'10/20/P4');
  J.reports[20].push(rep(33,2,'Draft',4),rep(34,3,'Draft',4));const r=await run(),report=r.unlinked.find(u=>u.ref==='10/20/33');
  assert.equal((await call(a,'/jems/link','POST',{report:{...report,ref:'10/99/33'},dossierId:held.id})).status,409,'autre partenaire');
  assert.equal((await call(a,'/jems/link','POST',{report,dossierId:held.id})).status,200);const now=(await list()).find(d=>d.id===held.id);assert.deepEqual([now.jemsRef,now.statut,now.note],['10/20/33','brouillon','en cours']);
  assert.equal((await call(a,'/jems/link','POST',{report:r.unlinked.find(u=>u.ref==='10/20/34'),dossierId:held.id})).status,409);
 });
 await check('Nombreux partenaires : lecture en plusieurs requêtes, quatre à la fois, écriture à la fin',async()=>{
  await reset();await call(a,'/dossiers','POST',{...D,client:'Partenaire 44'});J.partners=Array.from({length:45},(_,i)=>({id:200+i,abbreviation:'Partenaire '+i}));J.reports[244]=[rep(1,1,'Certified',3)];J.delay=5;J.peak=0;
  let r=await call(a,'/jems/check','POST',{projet:'ALPHA'}),first=await r.json();assert.deepEqual([first.read,first.total],[12,45]);assert.ok(!first.suite.includes('Partenaire')&&first.updated===undefined);
  assert.equal((await call(b,'/jems/check','POST',{projet:'ALPHA',suite:first.suite})).status,409,'suite liée à son auteur');assert.equal((await call(a,'/jems/check','POST',{projet:'BETA',suite:first.suite})).status,409);
  J.down=230;assert.equal((await run()).status,502);assert.equal((await list())[0].version,1,'lecture interrompue : rien n’est écrit');J.down=0;
  r=await run();assert.equal(r.steps,4);assert.equal(r.partners.length,45);assert.equal(r.updated,1);assert.ok(J.peak<=4,'lectures simultanées : '+J.peak);
 });
 await check('Suite d’un contrôle : falsifiée, périmée, d’un autre compte ou rejouée, elle ne change rien',async()=>{
  await reset();await call(a,'/dossiers','POST',{...D,client:'Partenaire 1'});J.partners=Array.from({length:14},(_,i)=>({id:200+i,abbreviation:'Partenaire '+i}));J.reports[201]=[rep(31,1,'InControl',3)];
  const ask=(suite,token)=>call(a,'/jems/check','POST',{projet:'ALPHA',suite,token}),{suite}=await(await ask()).json(),k=Buffer.from(hkdfSync('sha256','k'.repeat(48),'','cdinnov-jems-v1',32)),raw=Buffer.from(suite,'base64');
  const open=createDecipheriv('aes-256-gcm',k,raw.subarray(0,12));open.setAAD(Buffer.from('check:'+users[0]));open.setAuthTag(raw.subarray(12,28));const state=JSON.parse(Buffer.concat([open.update(raw.subarray(28)),open.final()]).toString());
  const forge=(value,aad='check:'+users[0])=>{const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',k,iv);c.setAAD(Buffer.from(aad));const body=Buffer.concat([c.update(JSON.stringify(value)),c.final()]);return Buffer.concat([iv,c.getAuthTag(),body]).toString('base64');};
  const flipped=Buffer.from(raw);flipped[40]^=1;for(const [why,value] of [['octet modifié',flipped.toString('base64')],['vide',''],['type',7],['expirée',forge({...state,expires:Date.now()-1})],['jeton d’un autre usage',forge(state,'session:'+users[0])],['autre compte JEMS',forge({...state,account:'autre@jems.invalid'})]])assert.equal((await ask(value)).status,409,why);
  assert.ok((await list()).every(d=>d.version===1));
  // Le binôme contrôle entre-temps : la lecture plus ancienne ne revient pas sur la sienne.
  J.reports[201]=[rep(31,1,'Certified',3)];const newer=await run();assert.equal(newer.updated,1);const late=await(await ask(suite)).json();assert.equal(late.updated,0);assert.match(late.notices.join(),/Partenaire 1/);const [kept]=await list();assert.deepEqual([kept.statut,kept.jemsVuPar,kept.version],['certifie',users[0],2]);
 });
 await check('Projet très chargé : la suite reste acceptée par le serveur',async()=>{
  await reset();J.partners=Array.from({length:84},(_,i)=>({id:200+i,abbreviation:'Partenaire au nom assez long '+i}));for(let i=0;i<84;i++)J.reports[200+i]=Array.from({length:100},(_,n)=>rep(i*100+n+1,n+1,'Certified',n+1));const r=await run();assert.equal(r.status,200,r.error);assert.equal(r.partners.length,84);
 });
 await check('Lectures incomplètes signalées, lignes vides ignorées',async()=>{
  await reset();J.partners=[null,{id:20,abbreviation:'Client Demo'},{id:21,abbreviation:'Autre'}];J.pages={20:{content:[rep(1,1,'Submitted',3)],totalPages:3,totalElements:250},21:{content:[null,rep(2,1,'Draft',3)]}};
  let r=await run();assert.equal(r.status,200);assert.equal(r.notices.length,2);assert.match(r.notices[0],/Client Demo.*les plus anciens/);assert.match(r.notices[1],/ligne vide/);J.pages={20:null};assert.equal((await run()).status,502);
  J.pages={};J.partners=Array.from({length:201},(_,i)=>({id:300+i,abbreviation:'P'+i}));r=await run();assert.equal(r.partners.length,200);assert.match(r.notices[0],/^Partenaires non lus : 1/);
 });
 await check('Référence déjà utilisée : refus expliqué, rien ne disparaît',async()=>{
  await reset();assert.equal((await call(a,'/dossiers','POST',{...D,jemsRef:'10/20/31'})).status,201);let r=await call(a,'/dossiers','POST',{...D,rapport:'P4',jemsRef:'10/20/31'});assert.equal(r.status,409);assert.match((await r.json()).error,/déjà rattaché/);
  const other=(await(await call(a,'/dossiers','POST',{...D,rapport:'P5'})).json()).dossier;assert.equal((await call(a,'/dossiers/'+other.id,'PUT',{...D,jemsRef:'10/20/31'},1)).status,409);
  r=await(await call(a,'/import','POST',{dossiers:[{...D,id:'x-1',jemsRef:'10/20/40'},{...D,id:'x-2',rapport:'P6',jemsRef:'10/20/40'}]})).json();assert.equal(r.added,1);assert.deepEqual(r.refused,[{dossier:'ALPHA, Client Demo, P6',raison:'son rapport JEMS est déjà rattaché à un autre dossier'}]);assert.equal((await list()).length,3);
 });
 await check('Import répété sans identifiant : aucun doublon, aucun texte coupé',async()=>{
  await reset();const file={dossiers:[D,{...D,rapport:'P4'},{...D,id:'Dossier_3',rapport:'P5'}]},send=async(who,body)=>{const r=await call(who,'/import','POST',body);return {status:r.status,...await r.json()};};
  const both=await Promise.all([send(a,file),send(a,file)]);assert.equal(both[0].added+both[1].added,3);assert.equal((await send(a,file)).added,0);assert.equal((await list()).length,3);
  assert.equal((await send(a,{dossiers:[{...D,rapport:'P9'},{...D,rapport:'P9'}]})).refused[0].raison,'présent plusieurs fois dans le fichier');
  const long=n=>({dossiers:[{...D,id:'long',historique:[{date:'2026-10-02',qui:'Pôle',texte:'a'.repeat(n)}]}]});assert.equal((await send(a,long(6000))).added,1);assert.equal((await list()).find(d=>d.id==='long').historique[0].texte.length,6000);
  const refused=await send(a,{dossiers:[{...long(20001).dossiers[0],id:'trop'}]});assert.equal(refused.status,400);assert.match(refused.error,/Dossier 1 \(ALPHA\).*Texte trop long/);
  assert.deepEqual((await send(a,{dossiers:[{...D,id:'lien',rapport:'P8',historique:[{date:'02/10/2026',qui:'Pôle',texte:'x'}]}]})).check,['ALPHA, Client Demo, P8']);
 });
 await check('Brouillon supprimé sur JEMS : ses notes restent sur sa période',async()=>{
  await reset();calendar();await call(a,'/dossiers','POST',{...D,rapport:'P4',statut:'brouillon',note:'notes P4'});J.reports[20]=[rep(33,1,'Draft',4)];await run();J.reports[20]=[];await run();
  assert.deepEqual((await list()).filter(d=>d.note).map(d=>[d.rapport,d.jemsRef,d.statut]),[['P4','10/20/P4','a_creer']]);
 });
 await check('Suppression : auteur exact, rapport attendu non recréé',async()=>{
  await reset();calendar();await call(a,'/dossiers','POST',D);J.reports[20]=[rep(30,1,'Certified',3)];await run();const [p4]=(await list()).filter(d=>d.jemsRef==='10/20/P4');
  assert.equal((await call(a,'/dossiers/'+p4.id,'DELETE',undefined,p4.version+1)).status,409);assert.equal((await call(b,'/dossiers/'+p4.id,'DELETE',undefined,p4.version)).status,409);assert.deepEqual(await rows('SELECT * FROM cert_hidden'),[]);assert.equal((await call(a,'/dossiers/'+p4.id,'DELETE',undefined,p4.version)).status,200);
  assert.deepEqual(await rows("SELECT updated_by FROM cert_dossier_history WHERE action='delete'"),[{updated_by:users[0]}]);const r=await run();assert.equal(r.created,0);assert.ok(!r.unlinked.some(u=>u.ref==='10/20/P4'));assert.ok(!(await list()).some(d=>d.jemsRef==='10/20/P4'));
  J.reports[20].push(rep(33,2,'Draft',4));assert.equal((await run()).created,1);const real=(await list()).find(d=>d.jemsRef==='10/20/33');assert.ok(real,'le vrai rapport entre au suivi');
  // Un vrai rapport supprimé à la main ne revient pas seul : il est proposé.
  assert.equal((await call(a,'/dossiers/'+real.id,'DELETE',undefined,real.version)).status,200);const later=await run();assert.deepEqual([later.created,later.unlinked.map(u=>u.ref)],[0,['10/20/33']]);assert.equal((await call(a,'/jems/link','POST',{report:later.unlinked[0]})).status,201);
 });
 await check('Compte sans accès au calendrier : le rapport attendu n’est pas doublé',async()=>{
  // La ligne P4 du calendrier couvre P3 et P4 ; un compte qui ne la lit pas ne peut pas savoir que ce rapport en prend la suite.
  await reset();calendar();await run();const waiting=(await list()).filter(d=>d.jemsRef.startsWith('10/20/P'));assert.ok(waiting.length);
  J.plan=undefined;J.reports[20]=[rep(33,1,'Submitted',2)];const r=await run();assert.deepEqual([r.created,r.unlinked.map(u=>u.ref)],[0,['10/20/33']]);assert.equal((await list()).length,waiting.length);
 });
 await check('Contrôles simultanés sans doublon',async()=>{
  await reset();calendar();await call(a,'/dossiers','POST',D);J.reports[20]=[rep(30,1,'Certified',3)];const both=await Promise.all([run(a),run(a)]);assert.deepEqual(both.map(r=>r.status),[200,200]);const refs=['10/20/30','10/20/P4','10/20/P5'];assert.deepEqual((await list()).map(d=>d.jemsRef).sort(),refs);
  // Deux personnes suivent le même projet : chacune a ses trois rapports, et en supprimer un ne le retire que chez elle.
  const theirs=async()=>(await(await call(b)).json()).dossiers;await run(b);assert.deepEqual((await theirs()).map(d=>d.jemsRef).sort(),refs);const gone=(await theirs()).find(d=>d.jemsRef==='10/20/P5');assert.equal((await call(b,'/dossiers/'+gone.id,'DELETE',undefined,gone.version)).status,200);await Promise.all([run(a),run(b)]);assert.deepEqual([(await list()).length,(await theirs()).length],[3,2]);
 });
 await check('Partenaires non clients : ni ajoutés, ni proposés, et réversibles',async()=>{
  await reset();const code=(id,client,label)=>({id,code1:26,code2:Number(id.slice(1)),label,client,montantHT:1}),names=async()=>{const x=await(await call(a)).json();return [x.dossiers.map(d=>d.client).sort(),Object.fromEntries(x.partenaires.map(p=>[p.client,p.etat]))];};
  const four=()=>{J.partners=[{id:20,abbreviation:'Client Demo'},{id:21,abbreviation:'PARCO ALTO'},{id:22,abbreviation:'CD Nord'},{id:23,abbreviation:'PARCO BASSO'}];for(const id of [20,21,22,23])J.reports[id]=[rep(id*10,1,'Submitted',3)];};four();
  // Base clients vide : rien ne permet de trancher, tout est importé.
  let r=await run();assert.deepEqual([r.created,r.unlinked.length],[4,0]);await reset();four();await call(a,'/dossiers','POST',{...D,client:'PARCO ALTO',jemsRef:'10/21/210'});assert.deepEqual((await(await call(a)).json()).partenaires,[]);
  await seedBusinessDocument(two.db,'budgets',{clients:[{id:'c1',name:'Client Demo'},{id:'c2',name:'Conseil Départemental du Nord'}]},1);await two.setPortal(JSON.stringify({auth:{accounts,allowed:Object.keys(accounts)},codesAffaires:[code('c1','Client Demo','AMO ALPHA')]}));
  assert.deepEqual(await names(),[['PARCO ALTO'],{'PARCO ALTO':'masque'}],'gardé en base, masqué à l’écran');J.reports[21]=[rep(210,1,'Certified',3)];
  r=await run();assert.deepEqual([r.created,r.unlinked],[2,[]]);assert.deepEqual((await list()).map(d=>d.client).sort(),['CD Nord','Client Demo','PARCO ALTO']);assert.deepEqual(r.aside.map(p=>p.client).sort(),['PARCO ALTO','PARCO BASSO']);assert.equal((await list()).find(d=>d.client==='PARCO ALTO').statut,'certifie','un dossier masqué reste à jour');
  assert.deepEqual((await names())[1],{'PARCO ALTO':'masque','Client Demo':'suivi','CD Nord':'verifier'});
  const choose=(choix,who=a)=>call(who,'/partners','POST',{choix});for(const bad of [[],null,[{owner:'10/21',suivi:true}],[{owner:'10/21/',suivi:1}],[{owner:"x'/1/",suivi:true}]])assert.equal((await choose(bad)).status,400);
  const lines=await history();assert.equal((await choose([{owner:'10/22/',suivi:false},{owner:'10/23/',suivi:true}])).status,200);assert.equal(await history(),lines,'aucun dossier modifié');assert.equal((await names())[1]['CD Nord'],'masque');
  // Le choix ne vaut que pour soi : un collègue garde le classement de la base clients, et son propre choix ne change rien ici.
  const theirs=async()=>Object.fromEntries((await(await call(b)).json()).partenaires.map(p=>[p.client,p.etat]));const other=await run(b);assert.ok(other.aside.some(p=>p.client==='PARCO BASSO'),'non suivi chez le collègue');assert.equal((await theirs())['CD Nord'],'verifier');
  assert.equal((await choose([{owner:'10/22/',suivi:true},{owner:'10/20/',suivi:false}],b)).status,200);assert.deepEqual([(await theirs())['CD Nord'],(await theirs())['Client Demo']],['suivi','masque']);assert.deepEqual([(await names())[1]['CD Nord'],(await names())[1]['Client Demo']],['masque','suivi']);
  // Reprise des anciens choix communs : à leur auteur seulement, sans écraser un choix plus récent, et rejouable.
  await two.db.batch([["10/22/",1],["77/7/",0]].map(([o,f])=>two.db.prepare("INSERT INTO cert_partners VALUES(?,?,'2026-12-01T08:00:00Z',?)").bind(o,f,users[0])));await migrateCertifications(two.db);await migrateCertifications(two.db);assert.deepEqual(await rows("SELECT person,followed FROM cert_partner_choices WHERE owner='77/7/'"),[{person:users[0],followed:0}]);assert.equal((await names())[1]['CD Nord'],'masque');
  r=await run();assert.equal(r.created,1);assert.ok((await list()).some(d=>d.client==='PARCO BASSO'));assert.deepEqual(r.aside.map(p=>p.client).sort(),['CD Nord','PARCO ALTO']);
  // Un rapport attendu d'un partenaire masqué n'entre pas au suivi ; une fois suivi de nouveau, il y entre.
  calendar();r=await run();assert.ok(!(await list()).some(d=>d.jemsRef.startsWith('10/22/P')));await choose([{owner:'10/22/',suivi:true}]);await run();assert.ok((await list()).some(d=>d.jemsRef.startsWith('10/22/P')));
  // Annoté par l'équipe : on demande, on ne masque pas.
  const d=(await(await call(a)).json()).dossiers.find(x=>x.client==='PARCO ALTO');await call(a,'/dossiers/'+d.id,'PUT',{...d,note:'à surveiller'},d.version);assert.equal((await names())[1]['PARCO ALTO'],'verifier');
 });
 await check('Compte réinitialisé, retiré ou recréé : connexion JEMS effacée',async()=>{
  const connected=async()=>(await rows('SELECT email FROM cert_jems_accounts ORDER BY email')).map(r=>r.email);assert.deepEqual(await connected(),[users[0],pm]);
  let r=await raw(a,'portal/accounts','POST',{email:pm,action:'reset'});assert.equal(r.status,200);const {token}=await r.json();assert.deepEqual(await connected(),[users[0]]);
  // Ligne restée malgré tout (panne au moment de la réinitialisation) : elle disparaît à la création du nouveau compte.
  await two.db.prepare("INSERT INTO cert_jems_accounts VALUES(?,'x',NULL,NULL,'x',NULL)").bind(pm).run();r=await two.worker.dispatchFetch('https://test/api/v1/portal/enrol',{method:'POST',headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1','Content-Type':'application/json'},body:JSON.stringify({email:pm,token,salt:accounts[pm].salt,hash:accounts[pm].hash,iter:150000,name:'Repris'})});assert.equal(r.status,200);assert.deepEqual(await connected(),[users[0]]);
  await two.db.prepare("INSERT INTO cert_jems_accounts VALUES(?,'x',NULL,NULL,'x',NULL)").bind(pm).run();assert.equal((await raw(a,'portal/accounts','POST',{email:pm,action:'remove'})).status,200);assert.deepEqual(await connected(),[users[0]]);
 });
 console.log(checks+' contrôles réussis.');
}finally{await two.worker.dispose();}

// Deux sites JEMS : mêmes adresses, mêmes numéros internes, comptes et mots de passe séparés.
const S={down:'',logins:[],status:{maritime:'Submitted',euromed:'Certified'},password:{maritime:'mot-maritime',euromed:'mot-euromed'},partners:1};
const bySite=async request=>{const u=new URL(request.url),site={'https://jems.interreg-marittimo.eu':'maritime','https://jems.interreg-euro-med.eu':'euromed'}[u.origin];assert.ok(site,'site inattendu : '+u.origin);
 if(S.down===site)return new Response('panne',{status:503});
 if(u.pathname==='/api/auth/login'){const b=await request.json();S.logins.push(site);S.as=b.email;if(S.refuse)return S.refuse();return b.password===S.password[site]?Response.json({id:1},{headers:{'Set-Cookie':'JSESSIONID='+site+'; Path=/'}}):Response.json({},{status:401});}
 if(request.headers.get('cookie')!=='JSESSIONID='+site)return Response.json({},{status:401});
 const ids=Array.from({length:S.partners},(_,i)=>20+i),partner=Number(u.pathname.match(/byPartnerId\/(\d+)$/)?.[1]);
 if(partner)return Response.json({content:[{id:partner+11,reportNumber:2,status:S.status[site],firstSubmission:'2026-10-02T08:00:00Z',controlEnd:'2026-11-05T10:00:00Z',periodDetail:{number:3}}]});
 return ({'/api/project/mine/unpaged':()=>Response.json([{id:10,customIdentifier:'X1',acronym:'ALPHA'},{id:11,customIdentifier:'X2',acronym:site==='maritime'?'SEUL MARITIME':'SEUL EUROMED'}]),
  '/api/project/10/versions':()=>Response.json([{version:'1.0',status:'CONTRACTED',createdAt:'2026-01-02T00:00:00Z'}]),
  '/api/project/10/contracting/reporting':()=>Response.json([{type:'Both',periodNumber:3,date:'2020-04-16',linkedSubmittedProjectReportNumbers:[]},{type:'Both',periodNumber:4,date:'2020-10-16',linkedSubmittedProjectReportNumbers:[]}]),
  '/api/project/10/contracting/monitoring/periods':()=>Response.json([{number:3,endDate:'2020-01-31'},{number:4,endDate:'2020-07-31'}]),
  '/api/project/report/partner/listPartners/byProjectId/10':()=>Response.json(ids.map(id=>({id,abbreviation:'Client '+id})))}[u.pathname]||(()=>new Response('',{status:404})))();};
const three=await testEnvironment({outboundService:bySite,bindings:{JEMS_CREDENTIALS_KEY:'k'.repeat(48)}});
try{
 await migrateCertifications(three.db);const accounts={...three.accounts,[pm]:{...three.accounts[users[1]],name:'Binôme test'}};await three.setPortal(JSON.stringify({auth:{accounts,allowed:Object.keys(accounts)}}));
 const a=await three.login(users[0]),b=await three.login(pm),call=(who,path='',method='GET',body)=>three.worker.dispatchFetch('https://test/api/v1/certifications'+path,{method,headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1',Cookie:who.cookie,...(body?{'Content-Type':'application/json'}:{})},body:body&&JSON.stringify(body)});
 const connect=(site,password=S.password[site],who=a)=>call(who,'/jems/account','PUT',{password,site}),checkOn=(site,more={},who=a)=>call(who,'/jems/check','POST',{projet:'ALPHA',site,...more}),list=async()=>(await(await call(a)).json()).dossiers,mine=async()=>(await(await call(a)).json()).team.find(t=>t.me);
 await check('Deux sites JEMS : chaque compte est connecté, refusé et retiré séparément',async()=>{
  assert.equal((await connect('ailleurs','x')).status,400);assert.equal((await connect('maritime')).status,200);assert.deepEqual((await mine()).sites,[{site:'maritime',connected:true,lastCheckAt:null},{site:'euromed',connected:false,lastCheckAt:null}]);
  let r=await checkOn('euromed');assert.equal(r.status,409);assert.match((await r.json()).error,/Euro-MED/);
  S.logins=[];assert.equal((await connect('euromed',S.password.maritime)).status,422);assert.deepEqual(S.logins,['euromed'],'un seul essai, sur le bon site');assert.ok((await mine()).sites[0].connected,'Marittimo reste connecté');
  assert.equal((await connect('euromed')).status,200);assert.ok((await mine()).sites.every(s=>s.connected));
  // Une connexion Marittimo recopiée dans la table Euro-MED ne se déchiffre pas.
  await three.db.prepare('INSERT INTO cert_jems_accounts_euromed SELECT ?,sealed,session_sealed,session_expires,connected_at,last_check_at FROM cert_jems_accounts WHERE email=?').bind(pm,users[0]).run();assert.equal((await checkOn('euromed',{},b)).status,409);await call(b,'/jems/account?site=euromed','DELETE');
 });
 await check('Deux sites JEMS : projets et rapports de mêmes numéros jamais confondus',async()=>{
  const projects=async site=>(await(await call(a,'/jems/projects','POST',{site})).json()).projects.map(p=>p.projet);assert.deepEqual(await projects('maritime'),['ALPHA','SEUL MARITIME']);assert.deepEqual(await projects('euromed'),['ALPHA','SEUL EUROMED']);
  const m=await(await checkOn('maritime')).json(),e=await(await checkOn('euromed')).json();assert.deepEqual([m.site,e.site],['maritime','euromed']);
  // Tout entre au suivi sans rien demander, chaque rapport au nom de qui l'a importé.
  assert.deepEqual([m,e].map(r=>[r.created,r.unlinked.length]),[[2,0],[2,0]]);assert.ok((await list()).every(d=>d.updatedBy===users[0]));
  // Le rapport attendu entre au suivi du bon site, et un nouveau contrôle ne change que le sien.
  assert.equal((await(await checkOn('euromed')).json()).created,0);assert.deepEqual((await list()).map(d=>[d.jemsRef,d.statut]).sort(),[['10/20/31','envoye'],['10/20/P4','a_creer'],['euromed-10/20/31','certifie'],['euromed-10/20/P4','a_creer']]);
  S.status.euromed='ReOpenCertified';assert.equal((await(await checkOn('euromed')).json()).updated,1);assert.equal((await list()).find(d=>d.jemsRef==='10/20/31').statut,'envoye');
  const {sites}=await mine();assert.ok(sites[1].lastCheckAt>=sites[0].lastCheckAt);
  const expected=(await list()).find(d=>d.jemsRef==='euromed-10/20/P4');assert.equal((await three.worker.dispatchFetch('https://test/api/v1/certifications/dossiers/'+expected.id,{method:'DELETE',headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1',Cookie:a.cookie,'If-Match':String(expected.version)}})).status,200);assert.equal((await(await checkOn('euromed')).json()).created,0,'supprimé à la main, pas recréé');
 });
 await check('Deux sites JEMS : une panne ou une lecture en cours sur l’un n’atteint pas l’autre',async()=>{
  S.down='euromed';assert.equal((await checkOn('euromed')).status,502);assert.equal((await checkOn('maritime')).status,200);S.down='';
  const session=await(await call(b,'/jems/session','POST',{username:'autre@jems.invalid',password:S.password.euromed,site:'euromed'})).json();assert.equal(session.site,'euromed');
  assert.equal((await(await checkOn('maritime',{token:session.token},b)).json()).site,'euromed','un jeton ne vaut que pour son site');
  S.partners=15;const {suite}=await(await checkOn('maritime')).json();assert.ok(suite);assert.equal((await checkOn('euromed',{suite})).status,409);assert.equal((await checkOn('maritime',{suite})).status,200);S.partners=1;
 });
 await check('Refus de connexion : la vraie raison est affichée, rien n’est conservé',async()=>{
  const attempt=async refuse=>{S.refuse=refuse;const r=await connect('maritime','x',b);S.refuse=null;return [r.status,(await r.json())];},json=(status,body)=>()=>Response.json(body,{status});
  let [status,r]=await attempt(json(401,{code:'service.authentication.exception',i18nMessage:{i18nKey:'authentication.failed'}}));assert.equal(status,422);assert.equal(r.code,'jems_login');assert.match(r.error,/refusé cet e-mail.*401, authentication\.failed/);
  [status,r]=await attempt(json(401,{code:'service.authentication.exception',i18nMessage:{i18nKey:'password.expired.or.reset'}}));assert.equal(status,422);assert.match(r.error,/changer ce mot de passe/);
  [status,r]=await attempt(()=>new Response('<html>Access denied</html>',{status:403}));assert.equal(status,502);assert.match(r.error,/bloqué.*403.*pas en cause/);assert.ok(!r.error.includes('html'));
  [status,r]=await attempt(json(401,{code:'<b>x</b> '+pm}));assert.equal(status,422);assert.ok(!r.error.includes('<b>')&&!r.error.includes(pm),'texte distant jamais recopié');
  assert.equal((await three.db.prepare('SELECT count(*) n FROM cert_jems_accounts WHERE email=?').bind(pm).first()).n,0);
 });
 await check('Import après un premier contrôle : les notes complètent les dossiers, sans doublon',async()=>{
  const before=await list(),count=before.length,m=before.find(d=>d.jemsRef==='10/20/31'),row={projet:'Alpha',client:'client 20',rapport:'P3',statut:'brouillon',note:'note tirée des mails',prochaineAction:'relancer',historique:[{date:'2026-12-01',qui:'Pôle',texte:'Pièces demandées'}],pointsDemandes:['Fiche de paie']};
  // Le même rapport existe sur les deux sites : le doute n'est jamais tranché, la ligne reste à part.
  let r=await(await call(a,'/import','POST',{dossiers:[row]})).json();assert.deepEqual([r.added,r.completed],[1,0]);
  await three.db.prepare("DELETE FROM cert_dossiers WHERE json_extract(data_json,'$.jemsRef')<>'10/20/31'").run();
  r=await(await call(a,'/import','POST',{dossiers:[row,{...row,rapport:'P9',note:''}]})).json();assert.deepEqual([r.added,r.completed,r.skipped],[1,1,0]);
  const now=(await list()).find(d=>d.id===m.id);assert.deepEqual([now.statut,now.jemsRef,now.numero,now.note,now.prochaineAction,now.historique.length,now.pointsDemandes.length,now.version],['envoye','10/20/31',m.numero,row.note,'relancer',1,1,m.version+1]);assert.equal(now.jemsVuLe,m.jemsVuLe);
  r=await(await call(a,'/import','POST',{dossiers:[{...row,note:'autre note'}]})).json();assert.deepEqual([r.added,r.completed,r.skipped],[0,0,1]);assert.equal((await list()).find(d=>d.id===m.id).note,row.note,'une saisie n’est pas remplacée');
  r=await(await call(a,'/import','POST',{dossiers:[{...row,id:'l-1'},{...row,id:'l-2',note:'autre'}]})).json();assert.deepEqual([r.added,r.completed,r.skipped],[0,0,2]);assert.ok(count>=1);
 });
 await check('Réinitialiser un projet, puis restaurer : notes, versions et rapports masqués reviennent',async()=>{
  const reset=(b,who=a)=>call(who,'/reset','POST',b),undo=id=>call(a,'/reset/undo','POST',{id}),state=async()=>(await(await call(a)).json()),plain=list=>list.map(({version:_v,updatedAt:_a,updatedBy:_b,...d})=>d).sort((x,y)=>x.id.localeCompare(y.id));
  await call(a,'/dossiers','POST',{projet:'Autre projet',client:'Client Z',rapport:'P1',statut:'envoye',note:'à garder'});
  await three.db.prepare("INSERT OR IGNORE INTO cert_hidden VALUES('10/20/P7','2026-12-01T08:00:00Z',?)").bind(users[0]).run();
  await three.db.prepare("INSERT OR IGNORE INTO cert_hidden VALUES('99/20/P7','2026-12-01T08:00:00Z',?)").bind(users[0]).run();
  const hidden=async()=>(await three.db.prepare('SELECT jems_ref FROM cert_hidden ORDER BY jems_ref').all()).results.map(r=>r.jems_ref),before=plain(await list()),masks=await hidden(),alpha=before.filter(d=>d.projet.toLowerCase()==='alpha').length;
  assert.ok(alpha>0&&alpha<before.length);assert.equal((await three.worker.dispatchFetch('https://test/api/v1/certifications/reset',{method:'POST',body:'{}'})).status>=401,true);
  assert.equal((await reset({projet:'  ',dossiers:1})).status,400);assert.equal((await reset({projet:'Inconnu',dossiers:1})).status,404);assert.equal((await reset({projet:'ALPHA',dossiers:alpha+1})).status,409);assert.deepEqual(plain(await list()),before,'aucun refus ne retire rien');
  const done=await(await reset({projet:'alpha',dossiers:alpha})).json();assert.equal(done.removed,alpha);
  let now=await state();assert.deepEqual(now.dossiers.map(d=>d.projet),before.filter(d=>d.projet.toLowerCase()!=='alpha').map(d=>d.projet));assert.deepEqual([now.resets[0].id,now.resets[0].dossiers,now.resets[0].by],[done.id,alpha,users[0]]);
  assert.ok(!(await hidden()).includes('10/20/P7')&&(await hidden()).includes('99/20/P7'),'seul ce projet redevient lisible');assert.ok(now.team.find(t=>t.me).sites.every(x=>x.connected),'connexions JEMS conservées');
  assert.deepEqual(await(await undo(done.id)).json(),{restored:alpha,completed:0});assert.deepEqual(plain(await list()),before);assert.deepEqual(await hidden(),masks);
  assert.equal((await undo(done.id)).status,404);assert.deepEqual((await state()).resets,[]);
 });
 await check('Réinitialiser tout, relire JEMS, puis restaurer : aucun doublon, aucune saisie perdue',async()=>{
  const before=await list(),linked=before.find(d=>d.jemsRef==='10/20/31');assert.ok(linked.note);
  assert.equal((await call(b,'/reset','POST',{dossiers:before.length})).status,404,'un collègue ne vide que le sien');const done=await(await call(a,'/reset','POST',{dossiers:before.length})).json();assert.equal((await call(b,'/reset/undo','POST',{id:done.id})).status,404);assert.equal(done.removed,before.length);assert.deepEqual(await list(),[]);assert.equal((await call(a,'/reset','POST',{dossiers:0})).status,404);
  assert.ok((await(await checkOn('maritime')).json()).created);
  const again=(await list()).find(d=>d.jemsRef==='10/20/31');assert.equal(again.note,'');const {id:_i,version,updatedAt:_a,updatedBy:_b,...body}=again;
  assert.equal((await three.worker.dispatchFetch('https://test/api/v1/certifications/dossiers/'+again.id,{method:'PUT',headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1','Content-Type':'application/json','If-Match':String(version),Cookie:a.cookie},body:JSON.stringify({...body,note:'note récente'})})).status,200);
  const back=await(await call(a,'/reset/undo','POST',{id:done.id})).json();assert.ok(back.completed>=1);
  const after=await list(),same=after.filter(d=>d.jemsRef==='10/20/31');assert.equal(same.length,1);assert.equal(same[0].note,'note récente');assert.equal(same[0].prochaineAction,linked.prochaineAction);assert.deepEqual(same[0].pointsDemandes,linked.pointsDemandes);
  assert.ok(same[0].historique.some(e=>e.qui==='Avant la suppression'&&e.texte.includes(linked.note)));for(const e of linked.historique)assert.ok(same[0].historique.some(x=>x.texte===e.texte));
  assert.equal(new Set(after.filter(d=>d.jemsRef).map(d=>d.jemsRef)).size,after.filter(d=>d.jemsRef).length);assert.ok(after.some(d=>d.note==='à garder'));
 });
 await check('Restauration : un rapport attendu, créé entre-temps, n’est pas doublé',async()=>{
  const d=(id,jemsRef,rapport)=>({...fresh({ref:jemsRef,projet:'A',client:'C',numero:1,periode:4,statut:'envoye',envoyeLe:'',certifieLe:''},'C'),id,jemsRef,rapport}),created=d('n','10/20/40','P4');
  assert.equal(sameReport(d('o','10/20/P4','P4'),[created]),created);assert.equal(sameReport(d('o','10/20/P5','P5'),[created]),undefined);assert.equal(sameReport(d('o','10/21/P4','P4'),[created]),undefined);assert.equal(sameReport(d('o','10/20/39','P4'),[created]),undefined);
 });
 await check('Compte principal avec une autre adresse JEMS sur un site',async()=>{
  assert.equal((await call(a,'/jems/account','PUT',{site:'euromed',password:S.password.euromed,username:' '})).status,400);
  assert.equal((await call(a,'/jems/account','PUT',{site:'euromed',password:S.password.euromed,username:'autre.adresse@jems.invalid'})).status,200);assert.equal(S.as,'autre.adresse@jems.invalid');
  await three.db.prepare('UPDATE cert_jems_accounts_euromed SET session_expires=0').run();S.as='';const r=await(await checkOn('euromed')).json();assert.equal(S.as,'autre.adresse@jems.invalid','reconnexion avec la même adresse');assert.equal(r.account,'autre.adresse@jems.invalid');
  const seen=await(await call(b)).text();assert.ok(!seen.includes('sealed'));assert.equal((await connect('euromed')).status,200);assert.equal(S.as,users[0]);
 });
 await check('Deux sites JEMS : page ouverte avant l’arrivée d’Euro-MED, puis compte retiré',async()=>{
  const r=await(await call(a,'/jems/check','POST',{projet:'ALPHA'})).json();assert.equal(r.site,'maritime');
  assert.equal((await call(a,'/jems/account','DELETE')).status,200);assert.deepEqual((await mine()).sites.map(s=>s.connected),[false,true]);
  await connect('maritime',undefined,b);await connect('euromed',undefined,b);const left=async()=>Promise.all(['cert_jems_accounts','cert_jems_accounts_euromed'].map(async t=>(await three.db.prepare(`SELECT count(*) n FROM ${t} WHERE email=?`).bind(pm).first()).n));assert.deepEqual(await left(),[1,1]);
  assert.equal((await three.worker.dispatchFetch('https://test/api/v1/portal/accounts',{method:'POST',headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1','Content-Type':'application/json',Cookie:a.cookie},body:JSON.stringify({email:pm,action:'reset'})})).status,200);assert.deepEqual(await left(),[0,0]);
 });
 console.log(checks+' contrôles réussis, deux sites compris.');
}finally{await three.worker.dispose();}
