import {createCipheriv,createDecipheriv,hkdfSync,randomBytes,randomUUID} from 'node:crypto';
import {Buffer} from 'node:buffer';
import type {Database,Environment,Reply} from './contracts';
import {sessionIdentity} from './identity';
import {boundedBody} from './portal';
import {certificationTeam,inCertificationTeam} from './certification-access';
import {applyReport,isExpected,matchReports,sameClient,sameProject,validateDossier} from './certifications-domain';
import type {Dossier,JemsReport,StoredDossier} from './certifications-domain';
import {jemsLogin,jemsProjects,jemsReports,JemsError} from './certifications-jems';

interface Row {id:string;version:number;data_json:string;updated_at:string;updated_by:string}
interface Account {email:string;sealed:string;session_sealed:string|null;session_expires:number|null;connected_at:string;last_check_at:string|null}
const fail=(status:number,message:string):never=>{throw Object.assign(new Error(message),{status});};
const stored=(r:Row):StoredDossier=>({numero:'',finPeriode:'',dateLimite:'',...JSON.parse(r.data_json),id:r.id,version:r.version,updatedAt:r.updated_at,updatedBy:r.updated_by});

/* Chiffrement : la clé reste un secret du Worker. L'adresse du titulaire est liée au
 * message, de sorte qu'une ligne recopiée sur un autre compte ne se déchiffre pas. */
function key(env:Environment):Buffer{const secret=env.JEMS_CREDENTIALS_KEY;if(typeof secret!=='string'||secret.length<32)return fail(503,'La connexion à JEMS n’est pas encore configurée sur le serveur.');return Buffer.from(hkdfSync('sha256',secret,'','cdinnov-jems-v1',32));}
export function seal(value:unknown,owner:string,env:Environment):string{const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(env),iv);c.setAAD(Buffer.from(owner));const body=Buffer.concat([c.update(JSON.stringify(value),'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),body]).toString('base64');}
export function unseal<T>(value:string,owner:string,env:Environment):T|null{const raw=Buffer.from(value,'base64'),k=key(env);try{const d=createDecipheriv('aes-256-gcm',k,raw.subarray(0,12));d.setAAD(Buffer.from(owner));d.setAuthTag(raw.subarray(12,28));return JSON.parse(Buffer.concat([d.update(raw.subarray(28)),d.final()]).toString('utf8')) as T;}catch{return null;}}

const secret=(data:Record<string,unknown>):string=>typeof data.password==='string'&&data.password&&data.password.length<=500?data.password:fail(400,'Indiquez le mot de passe JEMS.');
async function body(request:Request,max=1000000):Promise<Record<string,unknown>>{
 if(!request.headers.get('content-type')?.startsWith('application/json'))return fail(415,'Format JSON requis.');
 let value:unknown;const bytes=await boundedBody(request,max);try{value=JSON.parse(new TextDecoder().decode(bytes));}catch{return fail(400,'Données invalides.');}
 return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:fail(400,'Données invalides.');
}
const all=async(db:Database)=>(await db.prepare('SELECT * FROM cert_dossiers').all<Row>()).results.map(stored);
const insert=(db:Database,id:string,d:Dossier,now:string,by:string)=>db.prepare('INSERT OR IGNORE INTO cert_dossiers VALUES(?,1,?,?,?)').bind(id,JSON.stringify(d),now,by);
const update=(db:Database,id:string,version:number,d:Dossier,now:string,by:string)=>db.prepare('UPDATE cert_dossiers SET version=version+1,data_json=?,updated_at=?,updated_by=? WHERE id=? AND version=? RETURNING version').bind(JSON.stringify(d),now,by,id,version);
const fresh=(r:JemsReport,client:string):Dossier=>validateDossier({projet:r.projet,client,rapport:r.periode?'P'+r.periode:'R'+r.numero,statut:'envoye'});
const strip=({id:_id,version:_v,updatedAt:_a,updatedBy:_b,...d}:StoredDossier):Dossier=>d;

export async function certificationsRoute(request:Request,env:Environment,reply:Reply):Promise<Response>{
 const session=await sessionIdentity(request,env);if(!session)return reply(401,{error:'Connexion requise.'});
 if(!inCertificationTeam(session.email))return reply(403,{error:'Votre compte n’a pas accès à cette rubrique.'});
 const db=env.BUDGETS_DB.withSession('first-primary'),path=new URL(request.url).pathname.slice('/api/v1/certifications'.length),method=request.method,now=new Date().toISOString(),me=session.email,today=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Paris'});

 if(path===''&&method==='GET'){
  const [dossiers,accounts]=await Promise.all([all(db),db.prepare('SELECT email,connected_at,last_check_at FROM cert_jems_accounts').all<Account>()]);
  const names=new Map<string,string>([[me,session.name]]);
  return reply(200,{dossiers,me,team:certificationTeam.map(email=>{const a=accounts.results.find(x=>x.email===email);return {email,name:names.get(email)||'',me:email===me,connected:!!a,lastCheckAt:a?.last_check_at||null};})});
 }
 if(path==='/import'&&method==='POST'){
  const data=await body(request,2000000),rows=data.dossiers;if(!Array.isArray(rows)||!rows.length||rows.length>500)return reply(400,{error:'Fichier d’import invalide.'});
  // Tout est validé avant la première écriture ; un dossier déjà présent n'est jamais remplacé.
  const valid=rows.map(r=>({id:typeof r?.id==='string'&&/^[a-z0-9-]{1,80}$/.test(r.id)?r.id:randomUUID(),d:validateDossier(r)}));
  const before=new Set((await all(db)).map(d=>d.id)),fresh=valid.filter((v,i)=>!before.has(v.id)&&valid.findIndex(x=>x.id===v.id)===i);
  if(fresh.length)await db.batch(fresh.map(v=>insert(db,v.id,v.d,now,me)));
  return reply(200,{added:fresh.length,skipped:rows.length-fresh.length});
 }
 if(path==='/dossiers'&&method==='POST'){
  const d=validateDossier(await body(request)),id=randomUUID();await insert(db,id,d,now,me).run();return reply(201,{dossier:{...d,id,version:1,updatedAt:now,updatedBy:me}});
 }
 const one=path.match(/^\/dossiers\/([a-z0-9-]{1,80})$/);
 if(one&&(method==='PUT'||method==='DELETE')){
  const match=request.headers.get('if-match');if(!match||!/^\d+$/.test(match))return reply(428,{error:'Rechargez les données avant de les enregistrer.'});
  const version=Number(match),conflict=()=>reply(409,{error:'Ce dossier vient d’être modifié par votre binôme. Rechargez-le avant d’enregistrer.'});
  if(method==='DELETE'){const gone=await db.prepare('DELETE FROM cert_dossiers WHERE id=? AND version=? RETURNING id').bind(one[1],version).first();return gone?reply(200,{ok:true}):conflict();}
  const d=validateDossier(await body(request)),saved=await update(db,one[1],version,d,now,me).first<{version:number}>();
  return saved?reply(200,{dossier:{...d,id:one[1],version:saved.version,updatedAt:now,updatedBy:me}}):conflict();
 }
 if(path==='/jems/account'){
  if(method==='DELETE'){await db.prepare('DELETE FROM cert_jems_accounts WHERE email=?').bind(me).run();return reply(200,{ok:true});}
  // Compte principal : toujours l'adresse de la personne connectée, conservé chiffré.
  if(method==='PUT'){
   const password=secret(await body(request,2000));key(env);
   // Rien n'est conservé tant que JEMS n'a pas accepté la connexion.
   const login=await guarded(()=>jemsLogin({username:me,password}));
   await db.prepare('INSERT INTO cert_jems_accounts VALUES(?,?,?,?,?,NULL) ON CONFLICT(email) DO UPDATE SET sealed=excluded.sealed,session_sealed=excluded.session_sealed,session_expires=excluded.session_expires,connected_at=excluded.connected_at').bind(me,seal({username:me,password},me,env),seal(login,me,env),Date.now()+sessionLife,now).run();
   return reply(200,{ok:true});
  }
 }
 // Autre compte : rien n'est écrit en base. Le navigateur garde un jeton chiffré, lié à la personne, le temps du contrôle.
 if(path==='/jems/session'&&method==='POST'){
  const data=await body(request,2000),username=typeof data.username==='string'?data.username.trim():'',password=secret(data);if(!username||username.length>254)return reply(400,{error:'Indiquez l’adresse e-mail du compte JEMS.'});
  key(env);const cookie=await guarded(()=>jemsLogin({username,password}));
  return reply(200,{token:seal({cookie,username,expires:Date.now()+sessionLife},'session:'+me,env),username});
 }
 /** Exécute une lecture avec l'autre compte s'il y a un jeton, sinon avec le compte principal. */
 const withJems=async<T>(token:unknown,read:(cookie:string)=>Promise<T>):Promise<{value:T;account:string}>=>{
  if(token!==undefined){
   const s=typeof token==='string'?unseal<{cookie:string;username:string;expires:number}>(token,'session:'+me,env):null;
   if(!s||s.expires<Date.now())return fail(409,'La connexion à cet autre compte a expiré. Reconnectez-le.');
   return {value:await guarded(()=>read(s.cookie)),account:s.username};
  }
  const account=await db.prepare('SELECT * FROM cert_jems_accounts WHERE email=?').bind(me).first<Account>(),credentials=account&&unseal<{username:string;password:string}>(account.sealed,me,env);
  if(!account||!credentials)return fail(409,'Connectez d’abord votre compte JEMS principal.');
  const saved=account.session_sealed&&(account.session_expires||0)>Date.now()?unseal<string>(account.session_sealed,me,env):null;
  const value=await guarded(async()=>{
   if(saved)try{return await read(saved);}catch(error){if(!(error instanceof JemsError)||error.kind!=='session')throw error;}
   let cookie:string;try{cookie=await jemsLogin(credentials);}catch(error){
    // JEMS bloque un compte après plusieurs échecs : un mot de passe refusé n'est jamais réessayé.
    if(error instanceof JemsError&&error.kind==='credentials')await db.prepare('DELETE FROM cert_jems_accounts WHERE email=? AND sealed=?').bind(me,account.sealed).run();throw error;}
   await db.prepare('UPDATE cert_jems_accounts SET session_sealed=?,session_expires=? WHERE email=?').bind(seal(cookie,me,env),Date.now()+sessionLife,me).run();
   return await read(cookie);
  });
  return {value,account:credentials.username};
 };
 if(path==='/jems/projects'&&method==='POST'){const {value,account}=await withJems((await body(request,8000)).token,jemsProjects);return reply(200,{projects:value,account});}
 if(path==='/jems/check'&&method==='POST'){
  const data=await body(request,8000),projet=typeof data.projet==='string'?data.projet:'';if(!projet||projet.length>120)return reply(400,{error:'Projet invalide.'});
  const {value:reading,account}=await withJems(data.token,cookie=>jemsReports(cookie,projet,today));
  const dossiers=await all(db),unlinked:JemsReport[]=[],pending:{id:string;version:number;d:Dossier}[]=[];
  for(const {report,dossier:d} of matchReports(reading?.reports||[],dossiers)){if(d)pending.push({id:d.id,version:d.version,d:applyReport(strip(d),report,now,me,account)});else unlinked.push(report);}
  // Une modification simultanée du binôme garde la priorité : le contrôle suivant reprendra le dossier.
  // Client déjà suivi sur ce projet : le rapport attendu entre au suivi sans demander. Sinon, il est proposé.
  let created=0;const proposed:JemsReport[]=[];
  for(const r of unlinked){
   const owner=r.ref.split('/').slice(0,2).join('/')+'/',same=dossiers.filter(d=>{const p=pending.find(x=>x.id===d.id);return (p?p.d.jemsRef:d.jemsRef).startsWith(owner)||(!p&&!d.jemsRef&&sameProject(d.projet,r.projet)&&sameClient(d.client,r.client));});
   // Brouillon supprimé sur JEMS : son dossier redevient « à créer », avec ses notes.
   const ghost=isExpected(r.ref)?dossiers.find(d=>d.statut==='brouillon'&&d.jemsRef.startsWith(owner)&&!isExpected(d.jemsRef)&&!(reading?.reports||[]).some(x=>x.ref===d.jemsRef)&&!pending.some(p=>p.id===d.id)):undefined;
   if(ghost){pending.push({id:ghost.id,version:ghost.version,d:applyReport(strip(ghost),r,now,me,account)});continue;}
   if(isExpected(r.ref)&&same.length&&same.every(d=>d.jemsRef||pending.some(p=>p.id===d.id))){const c=same.find(d=>d.jemsRef)?.client||same[0].client;const done=await insert(db,randomUUID(),validateDossier(applyReport(fresh(r,c),r,now,me,account)),now,me).run() as {meta?:{changes?:number}};if(done.meta?.changes)created++;}
   else proposed.push(r);
  }
  // Un rapport attendu que JEMS n'attend plus est retiré s'il n'a reçu aucune saisie ; l'historique le conserve.
  if(reading?.calendar)for(const d of dossiers)if(d.statut==='a_creer'&&isExpected(d.jemsRef)&&reading.partners.some(p=>d.jemsRef.startsWith(p.ref+'/'))&&!pending.some(p=>p.id===d.id)&&!d.note&&!d.prochaineAction&&!d.demandeLe&&!d.echeance&&!d.reponduLe&&!d.certificateur&&!d.pointsDemandes.length&&!d.historique.length)await db.prepare('DELETE FROM cert_dossiers WHERE id=? AND version=?').bind(d.id,d.version).run();
  let updated=0;for(const p of pending)if(await update(db,p.id,p.version,p.d,now,me).first())updated++;
  if(data.token===undefined)await db.prepare('UPDATE cert_jems_accounts SET last_check_at=? WHERE email=?').bind(now,me).run();
  return reply(200,{found:reading!==null,partners:reading?.partners||[],calendar:!!reading?.calendar,updated,created,unlinked:proposed,account});
 }
 if(path==='/jems/link'&&method==='POST'){
  const data=await body(request,4000),r=data.report as JemsReport|undefined;if(!r||typeof r.ref!=='string'||!r.ref)return reply(400,{error:'Rapport invalide.'});
  const account=typeof data.account==='string'?data.account.slice(0,254):'',id=typeof data.dossierId==='string'?data.dossierId:'';
  if((await all(db)).some(x=>x.jemsRef===r.ref&&x.id!==id))return reply(409,{error:'Ce rapport est déjà rattaché à un dossier. Relancez le contrôle.'});
  if(id){const row=await db.prepare('SELECT * FROM cert_dossiers WHERE id=?').bind(id).first<Row>();if(!row)return reply(404,{error:'Dossier introuvable.'});const current=stored(row);if(current.jemsRef&&current.jemsRef!==r.ref)return reply(409,{error:'Ce dossier est déjà rattaché à un autre rapport. Choisissez-en un autre.'});const d=validateDossier(applyReport(strip(current),r,now,me,account));return await update(db,id,row.version,d,now,me).first()?reply(200,{ok:true}):reply(409,{error:'Ce dossier vient d’être modifié. Recommencez.'});}
  const d=validateDossier(applyReport(fresh(r,r.client),r,now,me,account));
  try{await insert(db,randomUUID(),d,now,me).run();}catch(error){if(/UNIQUE/.test(String(error)))return reply(409,{error:'Ce rapport est déjà rattaché à un dossier.'});throw error;}return reply(201,{ok:true});
 }
 return reply(405,{error:'Méthode non autorisée.'});
}
const sessionLife=20*60*1000;
/** Les erreurs JEMS sont traduites ; ni la réponse distante ni les identifiants ne sont recopiés. */
async function guarded<T>(run:()=>Promise<T>):Promise<T>{try{return await run();}catch(error){if(error instanceof JemsError)return fail(error.kind==='credentials'?422:502,({credentials:'JEMS a refusé cet e-mail ou ce mot de passe.',session:'La session JEMS a expiré. Relancez le contrôle.',format:'JEMS a répondu dans un format inattendu. Aucun dossier n’a été modifié.',unavailable:'JEMS ne répond pas pour le moment. Réessayez dans quelques minutes.'})[error.kind]);throw error;}}
