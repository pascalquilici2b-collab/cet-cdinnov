import type {AccountInfo,AuthenticationResult} from '@azure/msal-browser';
import {microsoftSession} from './billing-report-microsoft-session';
import type {BillingTransport} from '../billing-contracts';
import {outlookConfig} from '../microsoft-outlook-config';
import {profileAliases,type ReportDirectoryProfile} from './billing-report-microsoft-profile';

export type DriveTransport=Pick<BillingTransport,'session'>;
type Owner={account:AccountInfo;id:string;email:string};
const scopes=['User.Read','Files.Read'];
const ms=microsoftSession(()=>{sessions=new WeakMap();});
type Session={email:string;owner?:Owner;lifetime:AbortController;signal:AbortSignal};
function lifetime(){
 const lifetime=new AbortController();
 return {lifetime,signal:AbortSignal.any([lifetime.signal,ms.signal])};
}
let sessions=new WeakMap<DriveTransport,Session>();
const changed=()=>Object.assign(new Error('Le compte OneDrive ou la session CDInnov a changé. Reconnectez votre compte.'),{code:'REPORT_SESSION_CHANGED'});

export function waitForDrive<T>(promise:Promise<T>,signal:AbortSignal):Promise<T>{
 signal.throwIfAborted();return new Promise((resolve,reject)=>{
  const abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true});
  promise.then(value=>{signal.removeEventListener('abort',abort);if(signal.aborted)reject(signal.reason);else resolve(value);},err=>{signal.removeEventListener('abort',abort);reject(err);});
 });
}
function revoke(state:Session){
 state.lifetime.abort(changed());Object.assign(state,lifetime());state.owner=undefined;
}
async function current(transport:DriveTransport){
 const {client,signal}=ms;
 const [,session]=await Promise.all([ms.initialize(),transport.session()]);
 signal.throwIfAborted();
 const email=session.email.trim().toLowerCase();
 let state=sessions.get(transport);
 if(!state||state.email!==email){
  if(state){const owner=state.owner;revoke(state);if(owner)void client.clearCache({account:owner.account}).catch(()=>{});}
  state={email,...lifetime()};sessions.set(transport,state);
 }
 return state;
}
async function guard(transport:DriveTransport,state:Session,signal:AbortSignal){
 signal.throwIfAborted();
 const session=await waitForDrive(transport.session(),signal);
 if(state!==sessions.get(transport)||session.email.trim().toLowerCase()!==state.email){
  if(state===sessions.get(transport))revoke(state);
  throw changed();
 }
 signal.throwIfAborted();
}
function verifyToken(auth:AuthenticationResult,expected?:AccountInfo){
 const account=auth.account;
 if(!auth.accessToken||!account?.homeAccountId||account.tenantId?.toLowerCase()!==outlookConfig.tenantId||!auth.scopes.some(s=>s.toLowerCase().split('/').pop()==='files.read')||expected&&expected.homeAccountId!==account.homeAccountId)
  throw new Error('Choisissez votre compte professionnel et autorisez la lecture OneDrive (Files.Read).');
 return account;
}
async function limitedBytes(response:Response,limit:number,signal:AbortSignal){
 const reader=response.body?.getReader();
 if(!reader)throw new Error('Réponse OneDrive vide.');
 const stop=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener('abort',stop,{once:true});
 try{
  if(Number(response.headers.get('Content-Length')||0)>limit)throw new Error('Réponse OneDrive trop volumineuse.');
  const chunks:Uint8Array[]=[];let size=0;
  while(true){signal.throwIfAborted();const part=await reader.read();signal.throwIfAborted();if(part.done)break;size+=part.value.byteLength;if(size>limit)throw new Error('Réponse OneDrive trop volumineuse.');chunks.push(part.value);}
  const raw=new Uint8Array(size);let offset=0;for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.length;}return raw;
 }finally{signal.removeEventListener('abort',stop);stop();}
}
async function getBytes(url:URL,signal:AbortSignal,max:number,token?:string){
 const timeout=AbortSignal.any([signal,AbortSignal.timeout(12000)]);
 const response=await fetch(url.href,{method:'GET',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:timeout,headers:token?{Authorization:'Bearer '+token,Accept:'application/json'}:{}});
 if(!response.ok){
  void response.body?.cancel().catch(()=>{});
  const message=response.status===403?'Microsoft a refusé la lecture de ce dossier. Vérifiez vos droits OneDrive.':response.status===401?'Reconnectez votre compte OneDrive.':response.status===429?'OneDrive est momentanément occupé. Réessayez dans quelques instants.':'La lecture OneDrive a échoué.';
  throw Object.assign(new Error(message),{status:response.status});
 }
 return limitedBytes(response,max,timeout);
}
async function json<T>(token:string,path:string,signal:AbortSignal):Promise<T>{
 const target=new URL('https://graph.microsoft.com/v1.0'+path);
 if(target.origin!=='https://graph.microsoft.com'||target.hash||target.pathname!=='/v1.0'+path.split('?')[0]||!(path.startsWith('/me/drive/')||path.startsWith('/me?')))throw new Error('Chemin OneDrive invalide.');
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await getBytes(target,signal,512_000,token))) as T;
}
async function profile(transport:DriveTransport,state:Session,auth:AuthenticationResult,signal:AbortSignal,expected?:Owner):Promise<Owner>{
 const account=verifyToken(auth,expected?.account);
 await guard(transport,state,signal);
 const info=await json<ReportDirectoryProfile>(auth.accessToken,'/me?$select=id,mail,userPrincipalName,proxyAddresses',signal);
 await guard(transport,state,signal);
 if(!info.id||!profileAliases(info).has(state.email)||expected&&expected.id!==info.id)throw changed();
 return {account,id:info.id,email:(info.mail||info.userPrincipalName||state.email).trim().toLowerCase()};
}
export async function driveOwner(transport:DriveTransport){return (await current(transport)).owner;}
export async function connectReportDrive(transport:DriveTransport):Promise<{email:string}>{
 const {client,signal:portal}=ms;
 const state=sessions.get(transport)||await current(transport);
 portal.throwIfAborted();
 // In the prepared picker this popup opens directly in the button event.
 const pending=client.loginPopup({scopes,loginHint:state.email,prompt:'select_account'});
 const lifetime=state.signal;
 const auth=await waitForDrive(pending,lifetime);
 const signal=AbortSignal.any([lifetime,AbortSignal.timeout(30_000)]);
 const owner=await profile(transport,state,auth,signal);
 signal.throwIfAborted();revoke(state);state.owner=owner;return {email:owner.email};
}
export async function disconnectDriveAccess(transport:DriveTransport){
 const state=sessions.get(transport);if(!state)return;const owner=state.owner;revoke(state);
 if(owner)await ms.client.clearCache({account:owner.account});
}
export async function openDriveAccess(transport:DriveTransport,callerSignal:AbortSignal){
 const {client,signal:portal}=ms;
 const state=await waitForDrive(current(transport),callerSignal),owner=state.owner;
 portal.throwIfAborted();
 if(!owner)throw new Error('Connectez votre compte OneDrive professionnel.');
 const lifetime=state.signal,signal=AbortSignal.any([lifetime,callerSignal]);
 const auth=await waitForDrive(client.acquireTokenSilent({scopes,account:owner.account}),signal);
 await profile(transport,state,auth,signal,owner);
 return {
  ownerId:owner.id,
  verify:(completionSignal?:AbortSignal)=>guard(transport,state,completionSignal?AbortSignal.any([lifetime,completionSignal]):signal),
  lifetime,
  async get<T>(path:string,limit?:AbortSignal):Promise<T>{
   const requestSignal=limit?AbortSignal.any([signal,limit]):signal;
   // Metadata stays inside this operation until a live session check before
   // release. Downloads always repeat that check on both sides of the transfer.
   requestSignal.throwIfAborted();const result=await json<T>(auth.accessToken,path,requestSignal);requestSignal.throwIfAborted();return result;
  },
  async download(raw:string,web:string,maximum:number){
   const url=new URL(raw),item=new URL(web);
   if(url.protocol!=='https:'||url.port||url.username||url.password||url.hash||item.origin!==url.origin||!url.hostname.endsWith('.sharepoint.com'))throw new Error('Adresse de téléchargement OneDrive invalide.');
   await guard(transport,state,signal);const bytes=await getBytes(url,signal,maximum);await guard(transport,state,signal);return bytes;
  }
 };
}
