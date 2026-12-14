import {InteractionRequiredAuthError,type AuthenticationResult} from '@azure/msal-browser';
import {microsoftSession} from './billing-report-microsoft-session';
import type {BillingTransport} from '../billing-contracts';
import {outlookConfig,outlookScopes,outlookSendScopes} from '../microsoft-outlook-config';
import {microsoftProfile,microsoftOwnerMatches} from '../billing-microsoft-draft';

const ms=microsoftSession();
const normalize=(email:string)=>email.trim().toLowerCase();
async function current(transport:BillingTransport){
 const {signal,client}=ms;
 const [,session]=await Promise.all([ms.initialize(),transport.session()]);
 signal.throwIfAborted();
 const email=session.email,accounts=client.getAllAccounts().filter(a=>a.tenantId===outlookConfig.tenantId&&normalize(a.username)===normalize(email));
 return {signal,client,email,account:accounts.length===1?accounts[0]:undefined};
}
export async function outlookConnection(transport:BillingTransport){
 const {signal,client,email,account}=await current(transport);
 signal.throwIfAborted();
 let sendEnabled=false;
 if(account){
  try{const result=await client.acquireTokenSilent({scopes:outlookSendScopes,account});sendEnabled=result.scopes.some(s=>s.toLowerCase()==='mail.send');}
  catch{/* Consent is requested only by an explicit user action. */}
 }
 signal.throwIfAborted();return {email,connected:!!account,sendEnabled};
}
async function verify(result:AuthenticationResult,{email,signal,client}:Awaited<ReturnType<typeof current>>,transport:BillingTransport){
 signal.throwIfAborted();
 const profile=await microsoftProfile(result.accessToken),session=await transport.session();
 signal.throwIfAborted();
 if(normalize(session.email)!==normalize(email)||result.account?.tenantId!==outlookConfig.tenantId||!microsoftOwnerMatches(email,profile)){
  if(result.account)await client.clearCache({account:result.account});throw Error('Connectez le compte Microsoft correspondant à votre session CDInnov : '+email+'.');
 }
 return {token:result.accessToken,email,mail:profile.mail||profile.userPrincipalName,sendEnabled:result.scopes.some(s=>s.toLowerCase()==='mail.send')};
}
export async function connectOutlook(transport:BillingTransport,send=false){
 const state=await current(transport);state.signal.throwIfAborted();
 const result=await state.client.loginPopup({scopes:send?outlookSendScopes:outlookScopes,loginHint:state.email,prompt:'select_account'});
 return verify(result,state,transport);
}
export async function outlookToken(transport:BillingTransport,send=false){
 const state=await current(transport),{account,client}=state;state.signal.throwIfAborted();
 if(!account)throw Error('Connectez votre compte Outlook pour préparer le brouillon.');
 try{const result=await verify(await client.acquireTokenSilent({scopes:send?outlookSendScopes:outlookScopes,account}),state,transport);if(send&&!result.sendEnabled)throw Error('Activez l’envoi Outlook pour ce compte.');return result;}catch(e){if(e instanceof InteractionRequiredAuthError)throw Error(send?'Activez l’envoi Outlook pour ce compte.':'Votre connexion Outlook doit être renouvelée. Cliquez sur « Reconnecter Outlook ».');throw e;}
}
export async function disconnectOutlook(transport:BillingTransport){
 const {account,client}=await current(transport);if(account)await client.clearCache({account});
}
