import assert from 'node:assert/strict';
import {testEnvironment,users} from '../marches/test.mjs';
import {migrateCertifications} from './certifications-schema.mjs';
import {adoptJems,applyReport,jemsGap,matchReport,matchReports,reportKey,sameClient,sameProject,validateDossier} from './certifications-domain.ts';

delete process.env.MARCHES_TEST_WORKER;process.env.MARCHES_TEST_COMPATIBILITY_DATE='2026-06-09';
let checks=0;const check=async(name,fn)=>{await fn();console.log('OK '+name);checks++;};
const base={projet:'Alpha',client:'Client Démo',rapport:'P3',statut:'transmis',transmisLe:'2026-10-01'};
const report={ref:'10/20/30',projet:'ALPHA',client:'Client Demo',numero:2,periode:3,statut:'certifie',envoyeLe:'2026-10-02',certifieLe:'2026-11-05'};
await check('Validation des dossiers',()=>{
 const d=validateDossier({...base,historique:[{date:'2026-10-02',qui:'Pôle',texte:'x',lien:'javascript:alert(1)'}]});assert.equal(d.historique[0].lien,undefined);
 for(const bad of [null,[],{},{...base,projet:''},{...base,statut:'constructor'},{...base,transmisLe:'2026-02-30'},{...base,note:'a'.repeat(5001)},{...base,jemsStatut:'autre'}])assert.throws(()=>validateDossier(bad));
});
await check('Rapprochement sans supposition',()=>{
 const d={...validateDossier(base),id:'a',version:1,updatedAt:'',updatedBy:''};
 assert.deepEqual(reportKey('P3'),{kind:'P',number:3});assert.deepEqual(reportKey('R.2 final'),{kind:'R',number:2});assert.equal(reportKey('rapport final'),null);
 assert.ok(sameProject('ALPHA 2','alpha-2'));assert.ok(!sameProject('',''));assert.ok(sameClient('OEC','Office Environnement Corse'));assert.ok(!sameClient('CDC','Client Démo'));
 assert.equal(matchReport(report,[d])?.id,'a');assert.equal(matchReport(report,[d,{...d,id:'b'}]),null);assert.equal(matchReport({...report,periode:4},[d]),null);
 assert.equal(matchReport({...report,periode:null},[d]),null);assert.equal(matchReport(report,[{...d,jemsRef:'autre'}]),null);
 assert.deepEqual(matchReports([report,{...report,ref:'x',numero:3}],[d]).map(m=>m.dossier),[null,null]);
});
await check('Le contrôle signale un écart sans écraser le suivi',()=>{
 const d=validateDossier(base),seen=applyReport(d,report,'2026-12-22T00:00:00Z',users[0]);
 assert.equal(seen.statut,'transmis');assert.ok(jemsGap(seen));const kept=adoptJems(seen);assert.equal(kept.statut,'certifie');assert.equal(kept.certifieLe,'2026-11-05');assert.ok(!jemsGap(kept));
 for(const [j,s] of [['brouillon','a_verifier'],['envoye','transmis'],['rouvert','demande']]){const x=adoptJems({...d,statut:'certifie',certifieLe:'2026-01-01',demandeLe:'2026-12-01',jemsStatut:j,jemsEnvoyeLe:'2026-10-02'});assert.equal(x.statut,s);assert.equal(x.certifieLe,'');assert.ok(!jemsGap(x));}
 assert.equal(applyReport({...d,statut:'a_verifier'},report,'x',users[0]).statut,'certifie');
});

const pm='vincenti.paulmichel@cdinnov.com';
// Faux JEMS : aucune requête ne sort de la machine.
const remote={calls:[],password:'secret-fictif',session:1,status:'Submitted',down:false};
const jems=async request=>{const u=new URL(request.url);assert.equal(u.origin,'https://jems.interreg-marittimo.eu');remote.calls.push(request.method+' '+u.pathname);
 if(remote.down)return new Response('panne',{status:503});
 if(u.pathname==='/api/auth/login'){const b=await request.json();return b.email==='pascal@jems.invalid'&&b.password===remote.password?Response.json({id:7,name:b.email},{headers:{'Set-Cookie':'JSESSIONID=s'+(++remote.session)+'; Path=/; HttpOnly'}}):Response.json({code:'x'},{status:401});}
 if(request.headers.get('cookie')!=='JSESSIONID=s'+remote.session)return Response.json({},{status:401});
 const period={number:3,start:13,end:18};
 return ({'/api/project/mine/unpaged':()=>Response.json([{id:10,customIdentifier:'IFM001',acronym:'ALPHA'},{id:11,customIdentifier:'IFM002',acronym:'BETA'}]),
  '/api/project/10/versions':()=>Response.json([{version:'2.0',status:'CONTRACTED',createdAt:'2026-01-02T00:00:00Z'},{version:'1.0',status:'APPROVED',createdAt:'2025-01-02T00:00:00Z'}]),
  '/api/project/report/partner/listPartners/byProjectId/10':()=>{assert.equal(u.searchParams.get('version'),'2.0');return Response.json([{id:20,abbreviation:'Client Demo',sortNumber:1},{id:21,abbreviation:'Autre',sortNumber:2}]);},
  '/api/project/report/partner/byPartnerId/20':()=>Response.json({content:[{id:31,reportNumber:2,status:remote.status,firstSubmission:'2026-10-02T22:30:00Z',controlEnd:'2026-11-05T10:00:00Z',periodDetail:period},{id:32,reportNumber:9,status:'Draft',periodDetail:null}]}),
  '/api/project/report/partner/byPartnerId/21':()=>Response.json({},{status:403})}[u.pathname]||(()=>new Response('',{status:404})))();};
const ctx=await testEnvironment({outboundService:jems,bindings:{JEMS_CREDENTIALS_KEY:'k'.repeat(48)}});
try{
 await migrateCertifications(ctx.db);await migrateCertifications(ctx.db);
 const accounts={...ctx.accounts,[pm]:{...ctx.accounts[users[1]],name:'Binôme test'},'boulanger.albert@cdinnov.com':{...ctx.accounts[users[0]],name:'Autre direction'}};
 await ctx.setPortal(JSON.stringify({auth:{accounts,allowed:Object.keys(accounts)}}));
 const [a,b,c,admin]=await Promise.all([users[0],pm,users[1],'boulanger.albert@cdinnov.com'].map(e=>ctx.login(e)));
 const call=(who,path='',method='GET',body,version)=>ctx.worker.dispatchFetch('https://test/api/v1/certifications'+path,{method,headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1',...(who?{Cookie:who.cookie}:{}),...(body?{'Content-Type':'application/json'}:{}),...(version?{'If-Match':String(version)}:{})},body:body&&JSON.stringify(body)});
 await check('Accès réservé au binôme, administrateurs compris',async()=>{
  assert.equal((await call(null)).status,401);
  for(const who of [c,admin])for(const [p,m,x] of [['','GET'],['/dossiers','POST',base],['/import','POST',{dossiers:[base]}],['/jems/account','PUT',{username:'x',password:'y'}],['/jems/check','POST',{projet:'Alpha'}]])assert.equal((await call(who,p,m,x)).status,403,p);
  for(const who of [a,b])assert.equal((await call(who)).status,200);
 });
 let d;
 await check('Dossiers partagés et modifications simultanées',async()=>{
  let r=await call(a,'/dossiers','POST',base);assert.equal(r.status,201);d=(await r.json()).dossier;
  assert.equal((await(await call(b)).json()).dossiers[0].projet,'Alpha');
  assert.equal((await call(b,'/dossiers/'+d.id,'PUT',{...base,note:'vu'})).status,428);
  r=await call(b,'/dossiers/'+d.id,'PUT',{...base,note:'vu'},1);assert.equal(r.status,200);assert.equal((await r.json()).dossier.updatedBy,pm);
  assert.equal((await call(a,'/dossiers/'+d.id,'PUT',{...base,note:'perdu'},1)).status,409);
  assert.equal((await call(a,'/dossiers/'+d.id,'DELETE',undefined,1)).status,409);assert.equal((await call(a,'/dossiers/'+d.id,'DELETE',undefined,2)).status,200);
  assert.deepEqual((await ctx.db.prepare('SELECT action FROM cert_dossier_history ORDER BY rowid').all()).results.map(x=>x.action),['insert','update','delete']);
 });
 await check('Import complet ou refusé, sans remplacement',async()=>{
  assert.equal((await call(a,'/import','POST',{dossiers:[{...base,id:'d-1'},{projet:'x'}]})).status,400);assert.equal((await(await call(a)).json()).dossiers.length,0);
  const heavy=Array.from({length:60},()=>({date:'2026-10-02',qui:'Pôle',texte:'a'.repeat(2000)}));const big=await call(a,'/dossiers','POST',{...base,projet:'Lourd',historique:heavy});assert.equal(big.status,201);await call(a,'/dossiers/'+(await big.json()).dossier.id,'DELETE',undefined,1);
  const rows={dossiers:[{...base,id:'d-1'},{...base,id:'d-2',rapport:'P4'}]};
  assert.deepEqual(await(await call(a,'/import','POST',rows)).json(),{added:2,skipped:0});assert.deepEqual(await(await call(b,'/import','POST',rows)).json(),{added:0,skipped:2});
 });
 await check('Contrôle impossible sans compte JEMS connecté',async()=>{const r=await call(a,'/jems/check','POST',{projet:'Alpha'});assert.equal(r.status,409);assert.equal((await r.json()).code,'jems_account');});
 const check1=(who,projet='Alpha')=>call(who,'/jems/check','POST',{projet}),account=(who,password)=>call(who,'/jems/account','PUT',{username:'pascal@jems.invalid',password});
 await check('Compte JEMS vérifié avant d’être conservé, puis chiffré',async()=>{
  assert.equal((await account(a,'faux')).status,422);assert.equal((await ctx.db.prepare('SELECT count(*) n FROM cert_jems_accounts').first()).n,0);
  assert.equal((await account(a,remote.password)).status,200);
  const row=await ctx.db.prepare('SELECT * FROM cert_jems_accounts').first(),raw=JSON.stringify(row);assert.ok(!raw.includes('secret-fictif')&&!raw.includes('jems.invalid')&&!raw.includes('JSESSIONID'));
  const seen=await(await call(b)).text();assert.ok(!seen.includes('sealed')&&!seen.includes('jems.invalid')&&!seen.includes(row.sealed));
  assert.equal((await check1(b)).status,409,'le binôme ne peut pas utiliser ce compte');
  // Une ligne recopiée sur l'autre compte ne se déchiffre pas.
  await ctx.db.prepare('INSERT INTO cert_jems_accounts VALUES(?,?,?,?,?,NULL)').bind(pm,row.sealed,row.session_sealed,row.session_expires,row.connected_at).run();assert.equal((await check1(b)).status,409);
  await call(b,'/jems/account','DELETE');assert.equal((await(await call(a)).json()).team.filter(t=>t.connected).length,1);
 });
 await check('Le contrôle met à jour le bon dossier et laisse le doute à la personne',async()=>{
  const r=await(await check1(a)).json();assert.equal(r.found,true);assert.equal(r.updated,1);assert.equal(r.missing,1);assert.deepEqual(r.unlinked.map(u=>u.numero),[9]);
  const row=(await(await call(b)).json()).dossiers.find(x=>x.id==='d-1');assert.equal(row.jemsStatut,'envoye');assert.equal(row.jemsEnvoyeLe,'2026-10-03');assert.equal(row.jemsVuPar,users[0]);assert.equal(row.statut,'transmis');
  assert.equal((await(await check1(a,'Inconnu')).json()).found,false);
  assert.equal((await call(a,'/jems/link','POST',{report:r.unlinked[0]})).status,201);assert.equal((await call(a,'/jems/link','POST',{report:r.unlinked[0]})).status,409);assert.equal((await call(b,'/jems/link','POST',{report:r.unlinked[0],dossierId:'d-2'})).status,409);
 });
 await check('Session JEMS expirée renouvelée seule ; état certifié signalé',async()=>{
  remote.session=50;remote.status='Certified';const r=await(await check1(a)).json();assert.equal(r.updated,2);assert.equal(r.unlinked.length,0);
  const row=(await(await call(a)).json()).dossiers.find(x=>x.id==='d-1');assert.equal(row.jemsCertifieLe,'2026-11-05');assert.equal(row.statut,'transmis');assert.ok(jemsGap(row));
 });
 await check('Panne, réponse inconnue ou mot de passe changé : aucun dossier modifié',async()=>{
  const before=JSON.stringify((await(await call(a)).json()).dossiers);
  remote.status='EtatInconnu';assert.equal((await check1(a)).status,502);remote.status='Submitted';
  remote.down=true;assert.equal((await check1(a)).status,502);remote.down=false;
  remote.session=90;remote.password='nouveau';assert.equal((await check1(a)).status,422);
  assert.equal(JSON.stringify((await(await call(a)).json()).dossiers),before);
 });
 await check('Aucune écriture sur JEMS',()=>assert.deepEqual([...new Set(remote.calls.filter(c=>!c.startsWith('GET ')))],['POST /api/auth/login']));
 console.log(checks+' contrôles réussis.');
}finally{await ctx.worker.dispose();}
