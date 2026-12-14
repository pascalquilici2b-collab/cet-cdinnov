/** Synthetic portal, MSAL and Graph. No actual storage, account, sending or external traffic. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {outlookConfig} from './microsoft-outlook-config.ts';

test('Microsoft reads and sending end with the portal session, including late consent, and allow explicit reconnection',async t=>{
 const alice='alice@example.test',bob='bob@example.test',id=outlookConfig.clientId;
 const own=['msal.3.token.keys.'+id,'msal.3|demo|example.invalid|refreshtoken|'+id+'|tenant||','msal.3|demo|example.invalid|accesstoken|'+id+'|tenant|scope|'];
 const retained=['msal.3.token.keys.other','msal.3|demo|example.invalid|refreshtoken|other|tenant||','msal.3.account.keys','msal.3|demo|example.invalid|tenant','cdi-outlook-send:demo','cdi-outlook-draft:demo','unrelated'];
 const keys=[...own,...retained],portal=new EventTarget();
 portal.sessionStorage={get length(){return keys.length;},key:i=>keys[i],removeItem:key=>keys.splice(keys.indexOf(key),1)};
 let email=alice,profiles=0;
 portal.CDISession={current:()=>email?{email}:null};
 const transport={session:async()=>({email})};
 const restore=next=>{email=next;portal.dispatchEvent(new Event('cdinnov-session-restored'));};
 const logout=()=>{email=null;portal.dispatchEvent(new Event('cdinnov-session-logout'));};
 globalThis.window=portal;t.after(()=>{delete globalThis.window;});
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  assert.equal(new URL(url).origin,'https://graph.microsoft.com');
  assert.equal(new URL(url).pathname,'/v1.0/me');
  assert.equal(init.method,'GET');profiles++;
  return Response.json({id:'owner-'+email,mail:email,userPrincipalName:email,proxyAddresses:[]});
 });
 portal.configs=[];
 const msal=`
  export class InteractionRequiredAuthError extends Error {}
  export class PublicClientApplication {
   constructor(config){window.configs.push(config);this.tenant=config.auth.authority.split('/').at(-1);}
   async initialize(){}
   async clearCache(){this.account=null;}
   getAllAccounts(){return this.account?[this.account]:[];}
   async loginPopup({scopes,loginHint}){
    if(window.pause)await window.pause();
    this.account={homeAccountId:'demo-'+loginHint,tenantId:this.tenant,username:loginHint};
    return this.acquireTokenSilent({scopes});
   }
   async acquireTokenSilent({scopes}){return {account:this.account,accessToken:'simulated',scopes};}
  }
 `;
 const compiled=await build({stdin:{contents:`
  export * from './platform/client/billing-microsoft';
  export * from './platform/client/billing-report-drive-access';
  export * from './platform/client/billing-report-outlook';
 `,resolveDir:process.cwd()},bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'synthetic-msal',setup(b){
  b.onResolve({filter:/^@azure\/msal-browser$/},()=>({path:'test',namespace:'msal'}));
  b.onLoad({filter:/.*/,namespace:'msal'},()=>({contents:msal}));
 }}]});
 const api=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
 assert.deepEqual(keys,retained);
 const connect=async()=>{
  assert.equal((await api.connectOutlook(transport,true)).email,email);
  assert.equal((await api.connectReportOutlook(transport)).email,email);
  assert.equal((await api.connectReportDrive(transport)).email,email);
 };
 const disconnected=async()=>{
  assert.equal((await api.outlookConnection(transport)).connected,false);
  assert.equal(await api.reportOutlookConnection(transport),null);
  assert.equal(await api.driveOwner(transport),undefined);
  await assert.rejects(api.outlookToken(transport,true),/Connectez/);
 };
 await connect();assert.equal(portal.configs.length,3);
 assert.ok(portal.configs.every(config=>config.cache.cacheLocation==='memoryStorage'));
 const drive=await api.openDriveAccess(transport,new AbortController().signal);
 restore(alice);assert.equal(drive.lifetime.aborted,false);
 assert.equal((await api.outlookToken(transport,true)).sendEnabled,true);
 const started=Promise.withResolvers(),pending=Promise.withResolvers();
 portal.pause=()=>{started.resolve();return pending.promise;};
 const late=api.connectOutlook(transport,true);await started.promise;
 logout();assert.equal(drive.lifetime.aborted,true);
 restore(alice);await disconnected();
 const before=profiles;pending.resolve();
 await assert.rejects(late,{code:'REPORT_SESSION_CHANGED'});
 assert.equal(profiles,before);await disconnected();
 delete portal.pause;await connect();
 restore(bob);await disconnected();await connect();
 assert.equal((await api.outlookToken(transport,true)).email,bob);
 assert.deepEqual(keys,retained);
});
