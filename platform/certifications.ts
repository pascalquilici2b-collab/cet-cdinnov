import {createCipheriv,createDecipheriv,hkdfSync,randomBytes,randomUUID} from 'node:crypto';
import {Buffer} from 'node:buffer';
import type {Database,Environment,Reply} from './contracts';
import {sessionIdentity} from './identity';
import {boundedBody} from './portal';
import {certificationTeam,inCertificationTeam} from './certification-access';
import {applyReport,matchReports,sameProject,validateDossier} from './certifications-domain';
import type {Dossier,JemsReport,StoredDossier} from './certifications-domain';
import {jemsLogin,jemsReports,JemsError} from './certifications-jems';

interface Row {id:string;version:number;data_json:string;updated_at:string;updated_by:string}
interface Account {email:string;sealed:string;session_sealed:string|null;session_expires:number|null;connected_at:string;last_check_at:string|null}
const fail=(status:number,message:string):never=>{throw Object.assign(new Error(message),{status});};
const stored=(r:Row):StoredDossier=>({...JSON.parse(r.data_json),id:r.id,version:r.version,updatedAt:r.updated_at,updatedBy:r.updated_by});

/* Chiffrement : la clé reste un secret du Worker. L'adresse du titulaire est liée au
 * message, de sorte qu'une ligne recopiée sur un autre compte ne se déchiffre pas. */
function key(env:Environment):Buffer{const secret=env.JEMS_CREDENTIALS_KEY;if(typeof secret!=='string'||secret.length<32)return fail(503,'La connexion à JEMS n’est pas encore configurée sur le serveur.');return Buffer.from(hkdfSync('sha256',secret,'','cdinnov-jems-v1',32));}
export function seal(value:unknown,owner:string,env:Environment):string{const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(env),iv);c.setAAD(Buffer.from(owner));const body=Buffer.concat([c.update(JSON.stringify(value),'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),body]).toString('base64');}
export function unseal<T>(value:string,owner:string,env:Environment):T|null{const raw=Buffer.from(value,'base64'),k=key(env);try{const d=createDecipheriv('aes-256-gcm',k,raw.subarray(0,12));d.setAAD(Buffer.from(owner));d.setAuthTag(raw.subarray(12,28));return JSON.parse(Buffer.concat([d.update(raw.subarray(28)),d.final()]).toString('utf8')) as T;}catch{return null;}}

async function body(request:Request,max=1000000):Promise<Record<string,unknown>>{
 if(!request.headers.get('content-type')?.startsWith('application/json'))return fail(415,'Format JSON requis.');
 let value:unknown;const bytes=await boundedBody(request,max);try{value=JSON.parse(new TextDecoder().decode(bytes));}catch{return fail(400,'Données invalides.');}
 return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:fail(400,'Données invalides.');
}
const all=async(db:Database)=>(await db.prepare('SELECT * FROM cert_dossiers').all<Row>()).results.map(stored);
const insert=(db:Database,id:string,d:Dossier,now:string,by:string)=>db.prepare('INSERT OR IGNORE INTO cert_dossiers VALUES(?,1,?,?,?)').bind(id,JSON.stringify(d),now,by);
const update=(db:Database,id:string,version:number,d:Dossier,now:string,by:string)=>db.prepare('UPDATE cert_dossiers SET version=version+1,data_json=?,updated_at=?,updated_by=? WHERE id=? AND version=? RETURNING version').bind(JSON.stringify(d),now,by,id,version);
const strip=({id:_id,version:_v,updatedAt:_a,updatedBy:_b,...d}:StoredDossier):Dossier=>d;

export async function certificationsRoute(request:Request,env:Environment,reply:Reply):Promise<Response>{
 const session=await sessionIdentity(request,env);if(!session)return reply(401,{error:'Connexion requise.'});
 if(!inCertificationTeam(session.email))return reply(403,{error:'Votre compte n’a pas accès à cette rubrique.'});
 const db=env.BUDGETS_DB.withSession('first-primary'),path=new URL(request.url).pathname.slice('/api/v1/certifications'.length),method=request.method,now=new Date().toISOString(),me=session.email;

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
  if(method==='PUT'){
   const data=await body(request,2000),username=typeof data.username==='string'?data.username.trim():'',password=typeof data.password==='string'?data.password:'';
   if(!username||!password||username.length>254||password.length>500)return reply(400,{error:'Indiquez l’e-mail et le mot de passe JEMS.'});
   key(env);
   // Rien n'est conservé tant que JEMS n'a pas accepté la connexion.
   const login=await guarded(()=>jemsLogin({username,password}));
   await db.prepare('INSERT INTO cert_jems_accounts VALUES(?,?,?,?,?,NULL) ON CONFLICT(email) DO UPDATE SET sealed=excluded.sealed,session_sealed=excluded.session_sealed,session_expires=excluded.session_expires,connected_at=excluded.connected_at').bind(me,seal({username,password},me,env),seal(login,me,env),Date.now()+sessionLife,now).run();
   return reply(200,{ok:true});
  }
 }
 if(path==='/jems/check'&&method==='POST'){
  const data=await body(request,2000),projet=typeof data.projet==='string'?data.projet:'';if(!projet||projet.length>120)return reply(400,{error:'Projet invalide.'});
  const account=await db.prepare('SELECT * FROM cert_jems_accounts WHERE email=?').bind(me).first<Account>();if(!account)return reply(409,{error:'Connectez d’abord votre compte JEMS.',code:'jems_account'});
  const credentials=unseal<{username:string;password:string}>(account.sealed,me,env);if(!credentials)return reply(409,{error:'Reconnectez votre compte JEMS.',code:'jems_account'});
  const saved=account.session_sealed&&(account.session_expires||0)>Date.now()?unseal<string>(account.session_sealed,me,env):null;
  const reports=await guarded(async()=>{
   const open=async()=>{const cookie=await jemsLogin(credentials);await db.prepare('UPDATE cert_jems_accounts SET session_sealed=?,session_expires=? WHERE email=?').bind(seal(cookie,me,env),Date.now()+sessionLife,me).run();return cookie;};
   if(saved)try{return await jemsReports(saved,projet);}catch(error){if(!(error instanceof JemsError)||error.kind!=='session')throw error;}
   return await jemsReports(await open(),projet);
  });
  const dossiers=(await all(db)).filter(d=>sameProject(d.projet,projet)),unlinked:JemsReport[]=[],pending:{id:string;version:number;d:Dossier}[]=[];
  for(const {report,dossier:d} of matchReports(reports||[],dossiers)){if(d)pending.push({id:d.id,version:d.version,d:applyReport(strip(d),report,now,me)});else unlinked.push(report);}
  // Une modification simultanée du binôme garde la priorité : le contrôle suivant reprendra le dossier.
  let updated=0;for(const p of pending)if(await update(db,p.id,p.version,p.d,now,me).first())updated++;
  await db.prepare('UPDATE cert_jems_accounts SET last_check_at=? WHERE email=?').bind(now,me).run();
  return reply(200,{found:reports!==null,updated,unlinked,missing:dossiers.length-pending.length});
 }
 if(path==='/jems/link'&&method==='POST'){
  const data=await body(request,4000),r=data.report as JemsReport|undefined;if(!r||typeof r.ref!=='string'||!r.ref)return reply(400,{error:'Rapport invalide.'});
  const id=typeof data.dossierId==='string'?data.dossierId:'';
  if((await all(db)).some(x=>x.jemsRef===r.ref&&x.id!==id))return reply(409,{error:'Ce rapport est déjà rattaché à un dossier. Relancez le contrôle.'});
  if(id){const row=await db.prepare('SELECT * FROM cert_dossiers WHERE id=?').bind(id).first<Row>();if(!row)return reply(404,{error:'Dossier introuvable.'});const d=validateDossier(applyReport(strip(stored(row)),r,now,me));return await update(db,id,row.version,d,now,me).first()?reply(200,{ok:true}):reply(409,{error:'Ce dossier vient d’être modifié. Recommencez.'});}
  const d=validateDossier(applyReport(validateDossier({projet:r.projet,client:r.client,rapport:'R'+r.numero,statut:'a_verifier'}),r,now,me));
  try{await insert(db,randomUUID(),d,now,me).run();}catch(error){if(/UNIQUE/.test(String(error)))return reply(409,{error:'Ce rapport est déjà rattaché à un dossier.'});throw error;}return reply(201,{ok:true});
 }
 return reply(405,{error:'Méthode non autorisée.'});
}
const sessionLife=20*60*1000;
/** Les erreurs JEMS sont traduites ; ni la réponse distante ni les identifiants ne sont recopiés. */
async function guarded<T>(run:()=>Promise<T>):Promise<T>{try{return await run();}catch(error){if(error instanceof JemsError)return fail(error.kind==='credentials'?422:502,({credentials:'JEMS a refusé cet e-mail ou ce mot de passe.',session:'La session JEMS a expiré. Relancez le contrôle.',format:'JEMS a répondu dans un format inattendu. Aucun dossier n’a été modifié.',unavailable:'JEMS ne répond pas pour le moment. Réessayez dans quelques minutes.'})[error.kind]);throw error;}}
