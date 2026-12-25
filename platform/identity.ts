import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {accountAccess,hasAccess} from './access.ts';
export {hasAccess};
import type {ModuleAccess} from './access';
import type {Database, Environment, Reply} from './contracts';

// Existing accounts retain their rights until an administrator explicitly changes them.
const legacyEmployees = new Map([
  ['001','quilici.pascal@cdinnov.com'],['002','pasqualini.david@cdinnov.com'],
  ['003','boulanger.albert@cdinnov.com'],['004','calendini.matthieu@cdinnov.com'],
  ['005','vincenti.paulmichel@cdinnov.com']
]);
const seededAccounts = [...legacyEmployees.values()];
export const admins = ['001','002','003'].map(id=>legacyEmployees.get(id)!);
export function accountRole(email:string,account?:{role?:unknown}):'admin'|'collaborator' {
  return account?.role===undefined ? (admins.includes(email)?'admin':'collaborator') : account.role==='admin'?'admin':'collaborator';
}
export function portalAdmin(portal:Record<string,any>,email:string):boolean {
  const allowed=seededAccounts.includes(email)||(portal.auth?.allowed||[]).some((value:unknown)=>String(value).trim().toLowerCase()===email);
  return allowed && !!portal.auth?.accounts?.[email] && accountRole(email,portal.auth.accounts[email])==='admin';
}
// A new audience deliberately invalidates every legacy browser-readable bearer.
const sessionAudience = 'cdinnov-cookie-session-v3';
export const sessionCookieName = '__Host-cdi_session';
const challengeAudience = 'cdinnov-budget-login';
const sessionDuration = 8 * 60 * 60 * 1000;
type ObjectValue = Record<string, unknown>;
interface Account {salt:string; iter:number; hash:string; sessionGeneration?:string; name?:string;role:'admin'|'collaborator';access:ModuleAccess;}
interface Claims {aud:string; email:string; exp:number; fingerprint:string; nonce:string;}
export interface SessionIdentity {email:string; name:string; expiresAt:number; sessionId:string; admin:boolean;access:ModuleAccess;}
const object = (value:unknown):ObjectValue|null => value !== null && typeof value==='object' && !Array.isArray(value) ? value as ObjectValue : null;
const normalize = (value:unknown) => typeof value==='string' ? value.trim().toLowerCase() : '';
const validEmail = (value:string) => value.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
// Existing sessions stay valid. A newly activated account never resumes the
// previous session, even when its password verifier happens to be identical.
const fingerprint = (account:Account) => {
  const fields=[account.salt,account.iter,account.hash];
  if(account.sessionGeneration)fields.push(account.sessionGeneration);
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
};

/** Match one account to one employee. An explicit assignment always supersedes
 * the original directory. Ambiguous imports cannot confer private access. */
export function employeeDirectory(value:unknown):Map<string,string> {
  const records = Array.isArray(value)?value:[];
  const ids=new Map<string,number>(),emails=new Map<string,number>();
  for(const row of records){
    const id=String(row?.matricule??''),email=normalize(row?.email);
    if(id)ids.set(id,(ids.get(id)||0)+1);
    if(email)emails.set(email,(emails.get(email)||0)+1);
  }
  const matches=new Map<string,string>();
  for(const row of records){
    const id=String(row?.matricule??'');
    if(ids.get(id)!==1)continue;
    const email=normalize(row.email);
    if(email){
      if(validEmail(email)&&emails.get(email)===1)matches.set(email,id);
    }else if(row.email==null||typeof row.email==='string'){
      const historical=legacyEmployees.get(id);
      if(historical&&!emails.has(historical))matches.set(historical,id);
    }
  }
  return matches;
}
// A challenge is public. Its binding must not be an offline password verifier:
// SHA256([salt, iterations, PBKDF2(password)]) would reveal a guessable oracle.
const challengeFingerprint = (current:Account|null,email:string,key:string) => createHmac('sha256',key).update('login-challenge:'+email+':'+(current?fingerprint(current):'unknown')).digest('hex');
// Session claims are readable too, including after expiry or revocation. Never
// expose the password-verifier hash there; old bindings require a fresh login.
const sessionFingerprint = (current:Account,email:string,key:string) => createHmac('sha256',key).update('session-binding:'+email+':'+fingerprint(current)).digest('hex');
const unknownSalt = (email:string,key:string) => createHmac('sha256',key).update('login-unknown-salt:'+email).digest('hex').slice(0,32);

function secret(env:Environment):string {
  if(typeof env.BUDGETS_SESSION_SECRET!=='string' || env.BUDGETS_SESSION_SECRET.length<32) {
    throw Object.assign(new Error('Le service de connexion CDInnov est indisponible.'),{status:503});
  }
  return env.BUDGETS_SESSION_SECRET;
}
function equal(left:string,right:string):boolean {
  const a=Buffer.from(left),b=Buffer.from(right);
  return a.byteLength===b.byteLength && timingSafeEqual(a,b);
}
const sign = (value:string,key:string) => createHmac('sha256',key).update(value).digest('base64url');
const encode = (claims:Claims,key:string) => {
  const body=Buffer.from(JSON.stringify(claims)).toString('base64url');
  return body+'.'+sign(body,key);
};

/** Never accept Authorization as a portal session, even alongside old storage. */
export function sessionCookieValue(request:Request):string|null {
  const matches=(request.headers.get('cookie')||'').split(';').map(value=>value.trim()).filter(value=>value.startsWith(sessionCookieName+'='));
  if(matches.length!==1)return null;
  const value=matches[0].slice(sessionCookieName.length+1);
  return value.length<=2000&&/^[A-Za-z0-9_.-]+$/.test(value)?value:null;
}
function withSessionCookie(response:Response,value:string,expiresAt:number):Response {
  response.headers.append('Set-Cookie',sessionCookieName+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+Math.max(0,Math.floor((expiresAt-Date.now())/1000))+'; Expires='+new Date(expiresAt).toUTCString());
  return response;
}
export const clearSessionCookie=(response:Response)=>withSessionCookie(response,'',0);
export async function revokeSession(request:Request,env:Environment,now=Date.now()):Promise<void> {
  const token=sessionCookieValue(request);if(!token)return;
  const claims=decode(token,secret(env),sessionAudience,now);if(!claims)return;
  const db=env.BUDGETS_DB.withSession('first-primary');
  await db.prepare('INSERT OR IGNORE INTO app_session_revocations(token_hash,expires_at) VALUES (?,?)').bind(createHash('sha256').update(token).digest('hex'),claims.exp).run();
  await db.prepare('DELETE FROM app_session_revocations WHERE expires_at<?').bind(now).run();
}

function decode(value:unknown,key:string,audience:string,now:number):Claims|null {
  if(typeof value!=='string' || value.length>2000) return null;
  const parts=value.split('.');
  if(parts.length!==2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null;
  if(!equal(sign(parts[0],key),parts[1])) return null;
  try {
    const data=object(JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8')));
    if(!data || data.aud!==audience || !Number.isSafeInteger(data.exp) || (data.exp as number)<=now ||
      typeof data.email!=='string' || data.email!==normalize(data.email) || !validEmail(data.email) ||
      typeof data.fingerprint!=='string' || !/^[a-f0-9]{64}$/.test(data.fingerprint) ||
      typeof data.nonce!=='string' || !new RegExp(audience===challengeAudience?'^[a-f0-9]{48}$':'^[a-f0-9]{32}$').test(data.nonce)) return null;
    return data as unknown as Claims;
  } catch {return null;}
}

async function account(env:Environment,email:string):Promise<Account|null> {
  const kv=env.CET_KV as {get(key:string,mode:'json'):Promise<unknown>}|undefined;
  if(!kv || typeof env.CET_WORKSPACE_KEY!=='string') throw Object.assign(new Error('Le service de connexion CDInnov est indisponible.'),{status:503});
  // The deployed portal supplies an indexed account lookup. Standalone adapters
  // keep the original interface; production never consults the frozen KV copy.
  const lookup=env.PORTAL_ACCOUNT_LOOKUP as ((email:string)=>Promise<unknown>)|undefined;
  const auth=lookup?object(await lookup(email)):object(object(await kv.get(env.CET_WORKSPACE_KEY,'json'))?.auth);
  const allowed=Array.isArray(auth?.allowed) ? auth.allowed.map(normalize) : [];
  if(!seededAccounts.includes(email) && !allowed.includes(email)) return null;
  const accounts=object(auth?.accounts);
  const candidate=accounts && Object.hasOwn(accounts,email) ? object(accounts[email]) : null;
  if(!candidate || typeof candidate.salt!=='string' || !/^[a-f0-9]{32}$/i.test(candidate.salt) ||
    typeof candidate.hash!=='string' || !/^[a-f0-9]{64}$/i.test(candidate.hash) ||
    !Number.isInteger(candidate.iter) || (candidate.iter as number)<100000 || (candidate.iter as number)>1000000) return null;
  if(candidate.sessionGeneration!==undefined&&(typeof candidate.sessionGeneration!=='string'||!/^[a-f0-9]{32}$/.test(candidate.sessionGeneration)))return null;
  return {salt:candidate.salt,hash:candidate.hash,iter:candidate.iter as number,sessionGeneration:candidate.sessionGeneration,role:accountRole(email,candidate),access:accountAccess(candidate.access,accountRole(email,candidate)==='admin'),...(typeof candidate.name==='string'?{name:candidate.name}:{})};
}

/** Read the account on every request: no identity or permission cache across users. */
export async function sessionIdentity(request:Request,env:Environment,now=Date.now()):Promise<SessionIdentity|null> {
  const token=sessionCookieValue(request);if(!token)return null;
  const key=secret(env),claims=decode(token,key,sessionAudience,now);
  if(!claims) return null;
  const revoked=await env.BUDGETS_DB.withSession('first-primary').prepare('SELECT token_hash FROM app_session_revocations WHERE token_hash=?').bind(createHash('sha256').update(token).digest('hex')).first();
  if(revoked)return null;
  const current=await account(env,claims.email);
  if(!current || !equal(claims.fingerprint,sessionFingerprint(current,claims.email,key))) return null;
  return {email:claims.email,name:current.name || claims.email,expiresAt:claims.exp,sessionId:claims.nonce,admin:current.role==='admin',access:current.access};
}

/** Compatibility contract used by Budgets, Agenda, Marchés, Smartsheet and Dashboard. */
export async function identity(request:Request,env:Environment):Promise<string|null> {
  return (await sessionIdentity(request,env))?.email || null;
}

async function loginBody(request:Request):Promise<ObjectValue|null> {
  if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw Object.assign(new Error('Format JSON requis.'),{status:415});
  const reader=request.body?.getReader(),chunks:Uint8Array[]=[];
  let size=0;
  if(reader) try {
    while(true) {
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;
      if(size>4096){await reader.cancel();throw Object.assign(new Error('Données trop volumineuses.'),{status:413});}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  try {return object(JSON.parse(Buffer.concat(chunks).toString('utf8')));}
  catch {throw Object.assign(new Error('Données JSON invalides.'),{status:400});}
}

/** Existing challenge/proof protocol; password derivation stays in the browser. */
export async function login(request:Request,env:Environment,db:Database,reply:Reply,now=Date.now()):Promise<Response> {
  if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
  const key=secret(env),input=await loginBody(request),email=normalize(input?.email);
  if(!input || !validEmail(email) || typeof input.action!=='string' || !['challenge','verify'].includes(input.action))return reply(400,{error:'Identifiants invalides.'});
  // The address comes first: once it is refused, it no longer uses up the attempts of the account it targets.
  const [ipKey,emailKey]=['ip:'+(request.headers.get('cf-connecting-ip') || 'unknown'),'email:'+email].map(value=>createHash('sha256').update(value).digest('hex'));
  if(input.action==='challenge') for(const id of [ipKey,emailKey]) {
    const limit=await db.prepare('INSERT INTO budgets_login_limits (id,attempts,until_at) VALUES (?,1,?) ON CONFLICT(id) DO UPDATE SET attempts=CASE WHEN until_at<? THEN 1 ELSE attempts+1 END, until_at=CASE WHEN until_at<? THEN excluded.until_at ELSE until_at END RETURNING attempts').bind(id,now+900000,now,now).first<{attempts:number}>();
    if(!limit)throw new Error('Login limit unavailable');
    if(limit.attempts>20)return reply(429,{error:'Trop de tentatives. Réessayez dans 15 minutes.'});
  }
  const current=await account(env,email);
  if(input.action==='challenge')return reply(200,{
    challenge:encode({aud:challengeAudience,email,exp:now+60000,fingerprint:challengeFingerprint(current,email,key),nonce:randomBytes(24).toString('hex')},key),
    salt:current?.salt || unknownSalt(email,key),iter:current?.iter || 150000
  });
  // One answer for every refusal, so that it does not reveal which accounts exist.
  const denied=()=>reply(401,{error:'Adresse e-mail ou mot de passe incorrect. Réessayez.'});
  if(typeof input.proof!=='string' || !/^[a-f0-9]{64}$/.test(input.proof))return denied();
  const challenge=decode(input.challenge,key,challengeAudience,now);
  if(!challenge || challenge.email!==email || !current || !equal(challenge.fingerprint,challengeFingerprint(current,email,key)))return denied();
  // Consume even a failed proof, so a challenge cannot be retried or used concurrently.
  const consumed=await db.prepare('INSERT INTO budgets_login_challenges (nonce,expires_at) VALUES (?,?) ON CONFLICT(nonce) DO NOTHING RETURNING nonce').bind(challenge.nonce,challenge.exp).first();
  if(!consumed)return denied();
  await db.prepare('DELETE FROM budgets_login_challenges WHERE expires_at<?').bind(now).run();
  const proof=createHmac('sha256',Buffer.from(current.hash,'hex')).update(input.challenge as string).digest('hex');
  if(!equal(proof,input.proof))return denied();
  const expiresAt=now+sessionDuration;
  const sessionId=randomBytes(16).toString('hex');
  const token=encode({aud:sessionAudience,email,exp:expiresAt,fingerprint:sessionFingerprint(current,email,key),nonce:sessionId},key);
  await revokeSession(request,env,now);
  await db.prepare('DELETE FROM budgets_login_limits WHERE id=? OR until_at<?').bind(emailKey,now).run();
  return withSessionCookie(reply(200,{email,expiresAt,sessionId}),token,expiresAt);
}
