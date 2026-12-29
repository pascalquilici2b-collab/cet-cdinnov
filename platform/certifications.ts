import {createCipheriv,createDecipheriv,createHash,hkdfSync,randomBytes,randomUUID} from 'node:crypto';
import {Buffer} from 'node:buffer';
import type {Database,Environment,Reply,Statement} from './contracts';
import {sessionIdentity} from './identity';
import {boundedBody} from './portal';
import {applyReport,complete,fresh,isExpected,normal,ownerOf,parisDay,planCheck,recover,sameClient,sameDossier,sameProject,sameReport,sites,strip,typedIn,validateDossier,withoutOlder} from './certifications-domain';
import type {Dossier,JemsReport,Site,StoredDossier} from './certifications-domain';
import {foundIn,partnersOf} from './certifications-clients';
import {jemsDone,jemsLogin,jemsProjects,jemsReports,JemsError} from './certifications-jems';
import type {JemsLink,JemsReading} from './certifications-jems';

interface Row {id:string;reset_at?:string;version:number;data_json:string;updated_at:string;updated_by:string;seen_at:string;seen_by:string;seen_account:string}
interface Account {email:string;sealed:string;session_sealed:string|null;session_expires:number|null;connected_at:string;last_check_at:string|null}
const fail=(status:number,message:string,code?:string):never=>{throw Object.assign(new Error(message),{status,code});};
/** L'interface propose alors de se reconnecter à JEMS. */
const jemsLoginNeeded='jems_login';
const stored=(r:Row):StoredDossier=>({numero:'',finPeriode:'',dateLimite:'',...JSON.parse(r.data_json),jemsVuLe:r.seen_at,jemsVuPar:r.seen_by,/* Relevé d'un collègue, repris d'avant le suivi personnel : son compte JEMS reste privé. */jemsCompte:r.seen_by===r.updated_by?r.seen_account:'',id:r.id,version:r.version,updatedAt:r.updated_at,updatedBy:r.updated_by});

/* Chiffrement : la clé reste un secret du Worker. L'adresse du titulaire est liée au
 * message, de sorte qu'une ligne recopiée sur un autre compte ne se déchiffre pas. */
function key(env:Environment):Buffer{const secret=env.JEMS_CREDENTIALS_KEY;if(typeof secret!=='string'||secret.length<32)return fail(503,'La connexion à JEMS n’est pas encore configurée sur le serveur.');return Buffer.from(hkdfSync('sha256',secret,'','cdinnov-jems-v1',32));}
export function seal(value:unknown,owner:string,env:Environment):string{const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(env),iv);c.setAAD(Buffer.from(owner));const body=Buffer.concat([c.update(JSON.stringify(value),'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),body]).toString('base64');}
export function unseal<T>(value:string,owner:string,env:Environment):T|null{const raw=Buffer.from(value,'base64'),k=key(env);try{const d=createDecipheriv('aes-256-gcm',k,raw.subarray(0,12));d.setAAD(Buffer.from(owner));d.setAuthTag(raw.subarray(12,28));return JSON.parse(Buffer.concat([d.update(raw.subarray(28)),d.final()]).toString('utf8')) as T;}catch{return null;}}

/** Un site JEMS a ses propres comptes. Une ligne recopiée d'un site à l'autre ne se déchiffre pas non plus. */
const tables:Record<Site,string>={maritime:'cert_jems_accounts',euromed:'cert_jems_accounts_euromed'},siteNames=Object.keys(sites) as Site[];
const holder=(site:Site,email:string)=>site==='maritime'?email:site+':'+email;
/** Sans indication, Marittimo : une page ouverte avant l'arrivée d'Euro-MED continue de fonctionner. */
const siteFrom=(value:unknown):Site=>value===undefined||value===null?'maritime':typeof value==='string'&&Object.hasOwn(sites,value)?value as Site:fail(400,'Site JEMS inconnu.');
const secret=(data:Record<string,unknown>):string=>typeof data.password==='string'&&data.password&&data.password.length<=500?data.password:fail(400,'Indiquez le mot de passe JEMS.');
const address=(value:unknown):string=>{const v=typeof value==='string'?value.trim():'';return v&&v.length<=254?v:fail(400,'Indiquez l’adresse e-mail du compte JEMS.');};
async function body(request:Request,max=1000000):Promise<Record<string,unknown>>{
 if(!request.headers.get('content-type')?.startsWith('application/json'))return fail(415,'Format JSON requis.');
 let value:unknown;const bytes=await boundedBody(request,max);try{value=JSON.parse(new TextDecoder().decode(bytes));}catch{return fail(400,'Données invalides.');}
 return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:fail(400,'Données invalides.');
}
/** Identifiant d'un dossier quand le sien est déjà pris dans le suivi d'un collègue : toujours le même pour une personne. */
const ownId=(id:string,me:string)=>'p-'+createHash('sha256').update(me+' '+id).digest('hex').slice(0,40);
/** Chacun a son propre suivi : updated_by est le titulaire, et toute lecture ou écriture s'y limite. */
const all=async(db:Database,me:string)=>(await db.prepare('SELECT * FROM cert_dossiers WHERE updated_by=?').bind(me).all<Row>()).results.map(stored);
/* Le dernier relevé JEMS est tenu dans ses propres colonnes : data_json et version ne changent qu'avec le contenu du dossier. */
const content=({jemsVuLe:_a,jemsVuPar:_b,jemsCompte:_c,...d}:Dossier)=>JSON.stringify(d);
/** Une référence JEMS ou un identifiant déjà pris n'ajoute rien et ne renvoie aucune ligne : l'appelant doit le vérifier. */
const insert=(db:Database,id:string,d:Dossier,now:string,by:string)=>db.prepare('INSERT INTO cert_dossiers(id,version,data_json,updated_at,updated_by,seen_at,seen_by,seen_account) VALUES(?,1,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id').bind(id,content(d),now,by,d.jemsVuLe,d.jemsVuPar,d.jemsCompte);
const update=(db:Database,id:string,version:number,d:Dossier,now:string,by:string)=>db.prepare('UPDATE cert_dossiers SET version=version+1,data_json=?,updated_at=? WHERE id=? AND version=? AND updated_by=? RETURNING *').bind(content(d),now,id,version,by);
const updateSeen=(db:Database,id:string,version:number,d:Dossier,now:string,by:string)=>db.prepare('UPDATE cert_dossiers SET version=version+1,data_json=?,updated_at=?,seen_at=?,seen_by=?,seen_account=? WHERE id=? AND version=? AND updated_by=? RETURNING id').bind(content(d),now,d.jemsVuLe,d.jemsVuPar,d.jemsCompte,id,version,by);
const remove=(db:Database,id:string,version:number,by:string)=>db.prepare('DELETE FROM cert_dossiers WHERE id=? AND version=? AND updated_by=? RETURNING id').bind(id,version,by);
/** Un batch D1 est une seule transaction et une seule requête : tout est écrit, ou rien. */
const write=async(db:Database,statements:Statement[])=>await db.batch(statements) as {results:Record<string,unknown>[]}[];
const taken=(error:unknown)=>/UNIQUE/.test(String(error));
const label=(d:Dossier)=>[d.projet,d.client,d.rapport].filter(Boolean).join(', ');

/** Chef de file, le compte lit aussi les rapports de partenaires qui ne sont pas clients : ils ne sont ni ajoutés ni proposés. Ceux déjà suivis restent à jour. */
async function clientsOnly(db:Database,me:string,reading:JemsReading,dossiers:StoredDossier[]){
 const states=await partnersOf(db,me,[...foundIn(dossiers.filter(d=>sameProject(d.projet,reading.projet)),typedIn),...reading.partners.map(p=>({ref:p.ref+'/',projet:reading.projet,client:p.client}))]),masked=new Set(states.filter(p=>p.etat==='masque').map(p=>p.owner)),linked=new Set(dossiers.map(d=>d.jemsRef));
 const wanted=(r:JemsReport)=>!masked.has(ownerOf(r.ref))||linked.has(r.ref)||dossiers.some(d=>!d.jemsRef&&sameProject(d.projet,r.projet)&&sameClient(d.client,r.client));
 return {reading:{...reading,reports:reading.reports.filter(wanted),partners:reading.partners.filter(p=>!masked.has(p.ref+'/'))},aside:states.filter(p=>p.etat==='masque'&&reading.partners.some(x=>x.ref+'/'===p.owner)).map(({owner,client})=>({owner,client}))};
}
/** Enregistre un relevé complet en une transaction. Un dossier modifié depuis la lecture du suivi
 * garde sa version et figure dans `busy` ; les autres sont à jour. Si une référence JEMS vient d'être prise, tout est
 * annulé puis recalculé une fois sur le suivi actuel. `since` : début de la lecture, inscrit comme date du relevé. */
async function applyCheck(db:Database,read:JemsReading,since:string,now:string,me:string,account:string,main:Site|null){
 for(let retry=false;;retry=true){
  const [rows,hidden]=await write(db,[db.prepare('SELECT * FROM cert_dossiers WHERE updated_by=?').bind(me),db.prepare('SELECT jems_ref FROM cert_hidden WHERE dismissed_by=?').bind(me)]);
  const dossiers=(rows.results as unknown as Row[]).map(stored),{reading:whole,kept:newer}=withoutOlder(read,dossiers,since,new Date().toISOString()),{reading,aside}=await clientsOnly(db,me,whole,dossiers),plan=planCheck(reading,dossiers,new Set(hidden.results.map(r=>String(r.jems_ref))),since,me,account),statements:Statement[]=[];
  for(const r of plan.removals)statements.push(remove(db,r.id,r.version,me));
  const first=statements.length;for(const c of plan.changes)statements.push(updateSeen(db,c.id,c.version,c.d,now,me));
  const added=statements.length;for(const d of plan.inserts)statements.push(insert(db,randomUUID(),d,now,me));
  const end=statements.length;
  if(plan.seen.length)statements.push(db.prepare("UPDATE cert_dossiers SET seen_at=?,seen_by=?,seen_account=? WHERE (id,version) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))").bind(since,me,account,JSON.stringify(plan.seen.map(d=>[d.id,d.version]))));
  if(main)statements.push(db.prepare(`UPDATE ${tables[main]} SET last_check_at=? WHERE email=?`).bind(now,me));
  try{
   const done=statements.length?await write(db,statements):[],kept=plan.changes.filter((_,i)=>!done[first+i].results.length);
   return {updated:plan.changes.length-kept.length,created:done.slice(added,end).filter(r=>r.results.length).length,busy:kept.map(c=>label(c.d)),unlinked:plan.proposed,aside,notices:[...read.notices,...newer.map(client=>`${client} : contrôlé entre-temps, le relevé le plus récent est conservé.`)]};
  }catch(error){if(!taken(error))throw error;if(retry)return fail(409,'Le suivi a changé pendant le contrôle. Aucun dossier n’a été modifié. Relancez le contrôle.');}
 }
}
/** Lecture d'un projet en plusieurs requêtes : l'état voyage chiffré par le navigateur, qui ne peut ni le lire ni le modifier. */
interface Progress {site?:Site;reading:JemsReading;account:string;started:string;expires:number}

export async function certificationsRoute(request:Request,env:Environment,reply:Reply):Promise<Response>{
 try{return await route(request,env,reply);}catch(error){const {status,message,code}=error as {status?:number;message?:string;code?:string};if(status&&code===jemsLoginNeeded)return reply(status,{error:message,code});throw error;}
}
async function route(request:Request,env:Environment,reply:Reply):Promise<Response>{
 const session=await sessionIdentity(request,env);if(!session)return reply(401,{error:'Connexion requise.'});
 // Toute personne connectée à l'application a son propre suivi.
 const db=env.BUDGETS_DB.withSession('first-primary'),path=new URL(request.url).pathname.slice('/api/v1/certifications'.length),method=request.method,now=new Date().toISOString(),me=session.email,started=Date.now(),today=parisDay(new Date());

 if(path===''&&method==='GET'){
  const [dossiers,resets,...accounts]=await Promise.all([all(db,me),db.prepare('SELECT reset_id id,reset_at at,reset_by by,label,count(*) dossiers FROM cert_trash WHERE version>0 AND reset_by=? GROUP BY reset_id ORDER BY reset_at DESC LIMIT 5').bind(me).all<{id:string;at:string;by:string;label:string;dossiers:number}>(),...siteNames.map(site=>db.prepare(`SELECT email,last_check_at FROM ${tables[site]} WHERE email=?`).bind(me).all<Account>())]);
  const jems=siteNames.map((site,i)=>{const a=accounts[i].results[0];return {site,connected:!!a,lastCheckAt:a?.last_check_at||null};});
  return reply(200,{dossiers,me,partenaires:await partnersOf(db,me,foundIn(dossiers,typedIn)),resets:resets.results,
   // connected et lastCheckAt : Marittimo seul, pour les pages ouvertes avant l'arrivée d'Euro-MED.
   team:[{email:me,name:session.name,me:true,connected:jems[0].connected,lastCheckAt:jems[0].lastCheckAt,sites:jems}]});
 }
 if(path==='/import'&&method==='POST'){
  const data=await body(request,2000000),rows=data.dossiers;if(!Array.isArray(rows)||!rows.length||rows.length>500)return reply(400,{error:'Fichier d’import invalide.'});
  // Un identifiant déjà pris dans le suivi d'un collègue devient propre à cette personne, et le reste aux imports suivants.
  const holders=new Map((await db.prepare('SELECT id,updated_by FROM cert_dossiers').all<{id:string;updated_by:string}>()).results.map(r=>[r.id,r.updated_by])),idOf=(r:{id?:unknown},d:Dossier)=>{const id=importId(r,d),own=ownId(id,me);return holders.get(id)!==me&&(holders.has(id)||holders.has(own))?own:id;};
  // Tout est validé avant la première écriture ; un dossier déjà présent n'est jamais remplacé.
  const skipped:{dossier:string;raison:string}[]=[],check:string[]=[],valid=new Map<string,Dossier>();
  rows.forEach((r,i)=>{
   let d:Dossier;try{d=validateDossier(r);}catch(error){return fail(400,`Dossier ${i+1}${typeof r?.projet==='string'&&r.projet?' ('+r.projet.slice(0,120)+')':''} : ${(error as Error).message} Aucun dossier n’a été importé.`);}
   const id=idOf(r,d);if(valid.has(id)){skipped.push({dossier:label(d),raison:'présent plusieurs fois dans le fichier'});return;}valid.set(id,d);
   if(d.historique.some((e,n)=>{const from=r.historique[n];return !!from?.date&&!e.date||!!from?.lien&&!e.lien;}))check.push(label(d));
  });
  // Un rapport déjà relevé sur JEMS est complété, jamais ajouté une seconde fois.
  const existing=await all(db,me),targets=new Map<string,StoredDossier>();for(const [id,d] of valid){const found=existing.some(x=>x.id===id)?null:sameDossier(d,existing);if(found)targets.set(id,found);}
  const completed:string[]=[],merges:{d:Dossier;target:StoredDossier;next:Dossier}[]=[],times=new Map<string,number>();for(const t of targets.values())times.set(t.id,(times.get(t.id)||0)+1);
  for(const [id,target] of targets){const d=valid.get(id)!,next=times.get(target.id)===1?complete(strip(target),d):null;valid.delete(id);if(next)merges.push({d,target,next});else skipped.push({dossier:label(d),raison:times.get(target.id)===1?'déjà dans le suivi, rien à compléter':'plusieurs lignes du fichier décrivent ce rapport'});}
  const entries=[...valid],results=await write(db,[db.prepare('SELECT id FROM cert_dossiers WHERE updated_by=?').bind(me),...entries.map(([id,d])=>insert(db,id,d,now,me)),...merges.map(({target,next})=>update(db,target.id,target.version,next,now,me))]),before=new Set(results[0].results.map(r=>r.id));
  merges.forEach(({d},i)=>{if(results[1+entries.length+i].results.length)completed.push(label(d));else skipped.push({dossier:label(d),raison:'modifié pendant l’import, relancez l’import'});});
  let added=0;entries.forEach(([id,d],i)=>{if(results[i+1].results.length)added++;else skipped.push({dossier:label(d),raison:before.has(id)?'déjà dans le suivi':'son rapport JEMS est déjà rattaché à un autre dossier'});});
  return reply(200,{added,completed:completed.length,skipped:skipped.length,refused:skipped,check});
 }
 // Suivre ou masquer un partenaire : un choix propre à chacun, qui l'emporte sur la base clients. Aucun dossier n'est modifié.
 if(path==='/partners'&&method==='POST'){
  const {choix}=await body(request,20000);if(!Array.isArray(choix)||!choix.length||choix.length>200||choix.some(c=>typeof c?.owner!=='string'||!/^(?:euromed-)?\d{1,12}\/\d{1,12}\/$/.test(c.owner)||typeof c.suivi!=='boolean'))return reply(400,{error:'Partenaire invalide.'});
  await write(db,(choix as {owner:string;suivi:boolean}[]).map(c=>db.prepare('INSERT OR REPLACE INTO cert_partner_choices(person,owner,followed,decided_at) VALUES(?,?,?,?)').bind(me,c.owner,c.suivi?1:0,now)));return reply(200,{ok:true});
 }
 // Réinitialisation : tout son suivi, ou un projet. Les lignes passent à la corbeille dans la même transaction que leur retrait ; les comptes JEMS restent connectés.
 if(path==='/reset'&&method==='POST'){
  const data=await body(request,2000),projet=data.projet;if(projet!==undefined&&(typeof projet!=='string'||!projet.trim()||projet.length>120))return reply(400,{error:'Projet invalide.'});
  const rows=(await all(db,me)).filter(d=>projet===undefined||sameProject(d.projet,projet as string));if(!rows.length)return reply(404,{error:projet===undefined?'Le suivi est déjà vide.':'Ce projet n’a aucun dossier dans le suivi.'});
  // Le nombre confirmé à l'écran doit être celui qui sera retiré.
  if(data.dossiers!==rows.length)return reply(409,{error:'Le suivi a changé entre-temps. Rien n’a été retiré. Vérifiez et recommencez.',code:'conflict'});
  const id=randomUUID(),name=projet===undefined?'Tout le suivi':rows[0].projet,list=JSON.stringify(rows.map(d=>[d.id,d.version])),owners=JSON.stringify([...new Set(rows.filter(d=>d.jemsRef).map(d=>d.jemsRef.split('/')[0]+'/'))]);
  const picked="(id,version) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))",hidden='dismissed_by=?2 AND '+(projet===undefined?'?1 IS NOT NULL':"EXISTS(SELECT 1 FROM json_each(?1) WHERE substr(jems_ref,1,length(value))=value)");
  const done=await write(db,[
   db.prepare(`INSERT INTO cert_trash SELECT ?,?,?,?,id,version,data_json,updated_at,updated_by,seen_at,seen_by,seen_account FROM cert_dossiers WHERE ${picked}`).bind(id,now,me,name,list),
   db.prepare(`INSERT INTO cert_trash SELECT ?3,?4,?2,?5,'masque:'||jems_ref,0,json_object('ref',jems_ref),dismissed_at,dismissed_by,'','','' FROM cert_hidden WHERE ${hidden}`).bind(owners,me,id,now,name),
   db.prepare(`DELETE FROM cert_hidden WHERE ${hidden}`).bind(owners,me),
   db.prepare(`DELETE FROM cert_dossiers WHERE updated_by=? AND ${picked} RETURNING id`).bind(me,list)]);
  return reply(200,{id,label:name,removed:done[3].results.length});
 }
 // Restauration : tout revient, ou rien. Un rapport relu entre-temps sur JEMS garde son relevé et retrouve ses notes.
 if(path==='/reset/undo'&&method==='POST'){
  const data=await body(request,2000),reset=typeof data.id==='string'?data.id:'';
  for(let retry=false;;retry=true){
   const [trash,current,others]=await write(db,[db.prepare('SELECT * FROM cert_trash WHERE reset_id=? AND reset_by=? ORDER BY id').bind(reset,me),db.prepare('SELECT * FROM cert_dossiers WHERE updated_by=?').bind(me),db.prepare('SELECT id FROM cert_dossiers WHERE updated_by<>?').bind(me)]);if(!trash.results.length)return reply(404,{error:'Ce suivi a déjà été restauré.'});
   const existing=(current.results as unknown as Row[]).map(stored),merged=new Map<string,Dossier>(),elsewhere=new Set(others.results.map(r=>r.id)),statements:Statement[]=[];let restored=0;
   for(const r of trash.results as unknown as Row[]){
    if(!r.version){statements.push(db.prepare('INSERT OR IGNORE INTO cert_hidden VALUES(?,?,?)').bind(JSON.parse(r.data_json).ref,r.updated_at,me));continue;}
    const old=stored(r),same=existing.find(d=>d.id===old.id||d.id===ownId(old.id,me))||sameReport(old,existing);
    if(same){merged.set(same.id,recover(merged.get(same.id)||strip(same),strip(old),parisDay(new Date(r.reset_at!))));continue;}
    statements.push(db.prepare('INSERT INTO cert_dossiers(id,version,data_json,updated_at,updated_by,seen_at,seen_by,seen_account) VALUES(?,?,?,?,?,?,?,?)').bind(elsewhere.has(r.id)?ownId(r.id,me):r.id,r.version+1,r.data_json,now,me,r.seen_at,r.seen_by,r.seen_account));restored++;
   }
   // Un dossier modifié depuis la lecture annule toute la restauration : la corbeille ne se vide que si chaque note est revenue.
   const guards=existing.filter(d=>merged.has(d.id)).map(d=>db.prepare("SELECT CASE WHEN (SELECT version FROM cert_dossiers WHERE id=?)=? THEN 1 ELSE json('modifié') END").bind(d.id,d.version));
   for(const d of existing){const next=merged.get(d.id);if(next)statements.push(update(db,d.id,d.version,next,now,me));}
   try{await write(db,[...guards,...statements,db.prepare('DELETE FROM cert_trash WHERE reset_id=?').bind(reset)]);return reply(200,{restored,completed:merged.size});}
   catch(error){if(!taken(error)&&!/malformed JSON/i.test(String(error)))throw error;if(retry)return fail(409,'Le suivi a changé pendant la restauration. Rien n’a été modifié. Recommencez.');}
  }
 }
 if(path==='/dossiers'&&method==='POST'){
  const d=validateDossier(await body(request)),id=randomUUID();if(!await insert(db,id,d,now,me).first())return reply(409,{error:'Ce rapport JEMS est déjà rattaché à un autre dossier.'});return reply(201,{dossier:{...d,id,version:1,updatedAt:now,updatedBy:me}});
 }
 const one=path.match(/^\/dossiers\/([a-z0-9-]{1,80})$/);
 if(one&&(method==='PUT'||method==='DELETE')){
  const match=request.headers.get('if-match');if(!match||!/^\d+$/.test(match))return reply(428,{error:'Rechargez les données avant de les enregistrer.'});
  const version=Number(match),conflict=()=>reply(409,{error:'Ce dossier vient d’être modifié sur un autre écran. Rechargez-le avant d’enregistrer.',code:'conflict'});
  if(method==='DELETE'){
   // Un rapport JEMS supprimé à la main ne revient pas seul au contrôle suivant.
   const done=await write(db,[db.prepare("INSERT OR REPLACE INTO cert_hidden SELECT json_extract(data_json,'$.jemsRef'),?,? FROM cert_dossiers WHERE id=? AND version=? AND updated_by=? AND json_extract(data_json,'$.jemsRef')<>''").bind(now,me,one[1],version,me),remove(db,one[1],version,me)]);
   return done[1].results.length?reply(200,{ok:true}):conflict();
  }
  const d=validateDossier(await body(request));
  try{const saved=await update(db,one[1],version,d,now,me).first<Row>();return saved?reply(200,{dossier:stored(saved)}):conflict();}
  catch(error){if(taken(error))return reply(409,{error:'Ce rapport JEMS est déjà rattaché à un autre dossier.'});throw error;}
 }
 if(path==='/jems/account'){
  if(method==='DELETE'){const site=siteFrom(new URL(request.url).searchParams.get('site'));await db.prepare(`DELETE FROM ${tables[site]} WHERE email=?`).bind(me).run();return reply(200,{ok:true});}
  // Compte principal : l'adresse de la personne connectée, sauf si son compte JEMS en utilise une autre. Conservé chiffré, et lié à elle seule.
  if(method==='PUT'){
   const data=await body(request,2000),site=siteFrom(data.site),password=secret(data),username=data.username===undefined?me:address(data.username),owner=holder(site,me);key(env);
   // Rien n'est conservé tant que JEMS n'a pas accepté la connexion.
   const login=await guarded(()=>jemsLogin(site,{username,password},started));
   await db.prepare(`INSERT INTO ${tables[site]} VALUES(?,?,?,?,?,NULL) ON CONFLICT(email) DO UPDATE SET sealed=excluded.sealed,session_sealed=excluded.session_sealed,session_expires=excluded.session_expires,connected_at=excluded.connected_at`).bind(me,seal({username,password},owner,env),seal(login,owner,env),Date.now()+sessionLife,now).run();
   return reply(200,{ok:true});
  }
 }
 // Autre compte : rien n'est écrit en base. Le navigateur garde un jeton chiffré, lié à la personne, le temps du contrôle.
 if(path==='/jems/session'&&method==='POST'){
  const data=await body(request,2000),site=siteFrom(data.site),username=address(data.username),password=secret(data);
  key(env);const cookie=await guarded(()=>jemsLogin(site,{username,password},started));
  return reply(200,{token:seal({site,cookie,username,expires:Date.now()+sessionLife},'session:'+me,env),username,site});
 }
 /** Exécute une lecture avec l'autre compte s'il y a un jeton, qui ne vaut que pour son site, sinon avec le compte principal du site demandé. */
 const withJems=async<T>({token,site:asked}:Record<string,unknown>,read:(link:JemsLink)=>Promise<T>):Promise<{value:T;account:string;site:Site}>=>{
  if(token!==undefined){
   const s=typeof token==='string'?unseal<{site?:Site;cookie:string;username:string;expires:number}>(token,'session:'+me,env):null;
   if(!s||s.expires<Date.now())return fail(409,'La connexion à cet autre compte a expiré. Reconnectez-le.',jemsLoginNeeded);
   const site=siteFrom(s.site);return {value:await guarded(()=>read({site,cookie:s.cookie,started})),account:s.username,site};
  }
  const site=siteFrom(asked),table=tables[site],owner=holder(site,me);
  const account=await db.prepare(`SELECT * FROM ${table} WHERE email=?`).bind(me).first<Account>(),credentials=account&&unseal<{username:string;password:string}>(account.sealed,owner,env);
  if(!account||!credentials)return fail(409,`Connectez d’abord votre compte JEMS ${sites[site].name}.`,jemsLoginNeeded);
  const saved=account.session_sealed&&(account.session_expires||0)>Date.now()?unseal<string>(account.session_sealed,owner,env):null;
  const value=await guarded(async()=>{
   if(saved)try{return await read({site,cookie:saved,started});}catch(error){if(!(error instanceof JemsError)||error.kind!=='session')throw error;}
   let cookie:string;try{cookie=await jemsLogin(site,credentials,started);}catch(error){
    // JEMS bloque un compte après plusieurs échecs : un mot de passe refusé n'est jamais réessayé.
    if(error instanceof JemsError&&['credentials','expired'].includes(error.kind))await db.prepare(`DELETE FROM ${table} WHERE email=? AND sealed=?`).bind(me,account.sealed).run();throw error;}
   await db.prepare(`UPDATE ${table} SET session_sealed=?,session_expires=? WHERE email=?`).bind(seal(cookie,owner,env),Date.now()+sessionLife,me).run();
   return await read({site,cookie,started});
  });
  return {value,account:credentials.username,site};
 };
 if(path==='/jems/projects'&&method==='POST'){const {value,account,site}=await withJems(await body(request,8000),jemsProjects);return reply(200,{projects:value,account,site});}
 if(path==='/jems/check'&&method==='POST'){
  const data=await body(request,maxSuite),projet=typeof data.projet==='string'?data.projet:'';if(!projet||projet.length>120)return reply(400,{error:'Projet invalide.'});
  const stale=()=>reply(409,{error:'Ce contrôle a expiré. Aucun dossier n’a été modifié. Relancez-le.'}),progress=typeof data.suite==='string'?unseal<Progress>(data.suite,'check:'+me,env):null;
  if(data.suite!==undefined&&(!progress||progress.expires<Date.now()||progress.reading.projet!==projet))return stale();
  const {value:reading,account,site}=await withJems(data,link=>jemsReports(link,projet,today,progress?.reading||null)),since=progress?.started||now;
  if(progress&&(progress.account!==account||siteFrom(progress.site)!==site))return stale();
  // Projet pas encore lu en entier : le navigateur demande la suite, rien n'est écrit d'ici là.
  if(!jemsDone(reading))return reply(200,{suite:seal({site,reading,account,started:since,expires:progress?.expires||Date.now()+checkLife} satisfies Progress,'check:'+me,env),read:reading.read,total:reading.total});
  return reply(200,{found:reading.found,partners:reading.partners,calendar:reading.found&&reading.calendar,account,site,...await applyCheck(db,reading,since,now,me,account,data.token===undefined?site:null)});
 }
 if(path==='/jems/link'&&method==='POST'){
  const data=await body(request,4000),r=data.report as JemsReport|undefined;if(!r||typeof r.ref!=='string'||!r.ref)return reply(400,{error:'Rapport invalide.'});
  const account=typeof data.account==='string'?data.account.slice(0,254):'',id=typeof data.dossierId==='string'?data.dossierId:'';
  const used=()=>reply(409,{error:'Ce rapport est déjà rattaché à un dossier. Relancez le contrôle.'}),dossiers=await all(db,me);if(dossiers.some(x=>x.jemsRef===r.ref&&x.id!==id))return used();
  try{
   if(id){
    const current=dossiers.find(x=>x.id===id);if(!current)return reply(404,{error:'Dossier introuvable.'});
    // Une référence de rapport attendu cède la place au rapport réel du même partenaire.
    if(current.jemsRef&&current.jemsRef!==r.ref&&!(isExpected(current.jemsRef)&&ownerOf(current.jemsRef)===ownerOf(r.ref)))return reply(409,{error:'Ce dossier est déjà rattaché à un autre rapport. Choisissez-en un autre.'});
    const d=validateDossier(applyReport(strip(current),r,now,me,account));return await updateSeen(db,id,current.version,d,now,me).first()?reply(200,{ok:true}):reply(409,{error:'Ce dossier vient d’être modifié. Recommencez.'});
   }
   const d=validateDossier(applyReport(fresh(r,r.client),r,now,me,account));return await insert(db,randomUUID(),d,now,me).first()?reply(201,{ok:true}):used();
  }catch(error){if(taken(error))return used();throw error;}
 }
 return reply(405,{error:'Méthode non autorisée.'});
}
const sessionLife=20*60*1000,checkLife=15*60*1000,/** Un projet très chargé dépasse la limite ordinaire d'une requête. */maxSuite=8000000;
/** Sans identifiant valable, l'identifiant vient du contenu : le même fichier importé deux fois ne crée pas de doublon. */
function importId(raw:{id?:unknown},d:Dossier):string{
 if(typeof raw.id==='string'&&/^[a-z0-9-]{1,80}$/.test(raw.id))return raw.id;
 const source=typeof raw.id==='string'&&raw.id.trim()?['id',raw.id.trim()]:['dossier',normal(d.projet),normal(d.client),normal(d.rapport),d.numero];
 return 'import-'+createHash('sha256').update(JSON.stringify(source)).digest('hex').slice(0,32);
}
/** Les erreurs JEMS sont traduites ; ni la réponse distante ni les identifiants ne sont recopiés. */
async function guarded<T>(run:()=>Promise<T>):Promise<T>{
 try{return await run();}catch(error){
  if(!(error instanceof JemsError))throw error;const code=error.detail?` (réponse de JEMS : ${error.detail})`:'';
  if(error.kind==='credentials')return fail(422,`JEMS a refusé cet e-mail ou ce mot de passe${code}.`,jemsLoginNeeded);
  if(error.kind==='expired')return fail(422,'JEMS demande de changer ce mot de passe, expiré ou réinitialisé. Changez-le sur le site JEMS, puis reconnectez-vous ici.',jemsLoginNeeded);
  if(error.kind==='blocked')return fail(502,`JEMS a bloqué la connexion de l’application${code}. Votre mot de passe n’est pas en cause.`);
  return fail(502,{session:'La session JEMS a expiré. Relancez le contrôle.',format:'JEMS a répondu dans un format inattendu. Aucun dossier n’a été modifié.',unavailable:'JEMS ne répond pas pour le moment. Réessayez dans quelques minutes.'}[error.kind]);
 }
}
