import {PublicClientApplication} from '@azure/msal-browser';
import {outlookConfig} from '../microsoft-outlook-config';

// Before the move to memory-only caching, the invoice composer used MSAL 5
// session storage. Only remove keys exclusively owned by this app. The account
// directory is shared. Never inspect stored values or clear the whole origin.
function retireComposerCache(){
 try{
  const storage=window.sessionStorage,id=outlookConfig.clientId.toLowerCase();
  for(let i=storage.length-1;i>=0;i--){
   const key=storage.key(i);if(!key)continue;
   const name=key.toLowerCase(),parts=name.split('|');
   const ownCredential=/^msal\.\d+$/.test(parts[0])&&parts[4]===id&&['accesstoken','accesstoken_with_authscheme','refreshtoken','idtoken'].includes(parts[3]);
   const ownIndex=/^msal\.(?:\d+\.)?token\.keys\./.test(name)&&name.split('.').at(-1)===id;
   if(ownCredential||ownIndex||name==='msal.'+id+'.active-account-filters')storage.removeItem(key);
  }
 }catch{/* Blocked storage cannot be used by the new in-memory clients. */}
}

let lifetime=new AbortController();
if(typeof window!=='undefined'){
 retireComposerCache();
 let email=window.CDISession?.current()?.email;
 function end(){
  const previous=lifetime;lifetime=new AbortController();
  previous.abort(Object.assign(new Error('La session CDInnov a changé. Reconnectez votre compte Microsoft.'),{code:'REPORT_SESSION_CHANGED'}));
 }
 window.addEventListener('cdinnov-session-logout',()=>{email=undefined;end();});
 window.addEventListener('cdinnov-session-restored',()=>{
  const next=window.CDISession?.current()?.email;
  if(email&&next!==email)end();
  email=next;
 });
}

// Each capability has a separate MSAL instance. A late popup can only write
// to its retired in-memory instance, never to the next consultant's cache.
export function microsoftSession(reset:()=>void=()=>{}){
 let client:PublicClientApplication|undefined,initializing:Promise<void>|undefined;
 function open(){
  if(!client){
   client=new PublicClientApplication({auth:{clientId:outlookConfig.clientId,authority:'https://login.microsoftonline.com/'+outlookConfig.tenantId,redirectUri:outlookConfig.redirectUri},cache:{cacheLocation:'memoryStorage'},system:{popupBridgeTimeout:600000,loggerOptions:{loggerCallback:()=>{},piiLoggingEnabled:false}}});
   lifetime.signal.addEventListener('abort',()=>{client=undefined;initializing=undefined;reset();},{once:true});
  }
  return client;
 }
 return {
  get client(){return open();},
  get signal(){return lifetime.signal;},
  initialize(){return initializing||=open().initialize();}
 };
}
