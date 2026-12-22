import {accrueLeave} from './leave-accrual';
import {hasAccess} from './access';
import type {AccessKey} from './access';
import {orderLimitMessage,ambiguousOrderMessage} from './billing-order-budget';
import legacy from '../server/legacy-runtime.mjs';
import {identity, sessionIdentity, login, revokeSession, clearSessionCookie} from './identity.ts';
import type {Environment} from './contracts';
import {responseHeaders} from './http';
import {readWorkspace, readRecords, syncClientNames} from './budgets';
import {dashboardEnvironment, readDashboard} from './dashboard';
import {portalEnvironment,portalRoute,filesRoute,notificationRequest} from './portal';
import {workspaceRecords,workspacePut} from './workspace-records';
import {billingRoute} from './billing';
import {projectsRoute} from './projects';
import {certificationsRoute} from './certifications';
import {stampingRoute,stampingQueue,purgeStamping} from './stamping';
import {dataExport} from './data-export';
import {rhRoute} from './rh-service';
import {facturxRoute} from './facturx-proxy';
import {documentOCRRoute} from './document-ocr';

/** One deployable entry; modern and compatibility routes share the typed identity module. */
export default {
  queue: stampingQueue,
  async scheduled(_event:unknown,env:Environment){await accrueLeave(env.BUDGETS_DB.withSession('first-primary'));await purgeStamping(env);},
  async fetch(request: Request, env: Environment, ctx?: unknown): Promise<Response> {
    const path = new URL(request.url).pathname;
    let headers = new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body),{status,headers});
    try {
      headers = responseHeaders(request,env);
      if(request.method==='OPTIONS') return new Response(null,{status:204,headers});
      env=portalEnvironment(env);
      if(path==='/api/v1/ai/ocr-page')return await documentOCRRoute(request,env,reply);
      if(path.startsWith('/api/v1/facturx/'))return await facturxRoute(request,env,headers,reply);
      if(path==='/api/v1/data-export')return await dataExport(request,env,reply);
      if(path.startsWith('/api/v1/rh/'))return await rhRoute(request,env,reply);
      // Check direct application URLs before delegating to compatibility handlers.
      const module:AccessKey|null=path.startsWith('/budgets/markets')?'facturier':path.startsWith('/budgets/agenda')?'agenda':path.startsWith('/sheets/')?'sheets':path==='/api/v1/dashboard'?'dashboard':path==='/api/v1/budget-records'||path.startsWith('/budgets/')&&path!=='/budgets/session'?'budgetsprojets':null;
      if(module){const session=await sessionIdentity(request,env);if(!session)return reply(401,{error:'Connexion requise.'});if(!hasAccess(session,module)&&!(path==='/budgets/clients'&&hasAccess(session,'facturier')))return reply(403,{error:'Votre compte n’a pas accès à cette rubrique.'});}
      if(path.startsWith('/api/v1/stamping/'))return await stampingRoute(request,env,reply);
      if(path==='/api/v1/certifications'||path.startsWith('/api/v1/certifications/'))return await certificationsRoute(request,env,reply);
      if(path==='/api/v1/projects')return await projectsRoute(request,env,reply);
      if(path==='/api/v1/billing'||path.startsWith('/api/v1/billing/'))return await billingRoute(request,env,reply);
      if(path==='/api/v1/portal'||path.startsWith('/api/v1/portal/'))return await portalRoute(request,env,reply);
      if(path.startsWith('/files/'))return await filesRoute(request,env,headers,reply);
      if(path==='/notify')return await legacy.fetch(await notificationRequest(request,env),env,ctx);
      if(['PATCH','PUT'].includes(request.method)&&(path==='/budgets/workspace'||path==='/sheets/state')){
        const email=await identity(request,env);
        if(!email)return reply(401,{error:'Votre connexion CDInnov a expiré. Reconnectez-vous.'});
        return await (request.method==='PATCH'?workspaceRecords:workspacePut)(request,env.BUDGETS_DB.withSession('first-primary'),path==='/sheets/state'?'sheets':'budgets',email,reply);
      }
      if(!['/api/v1/session','/budgets/session','/budgets/workspace','/budgets/clients','/api/v1/budget-records','/api/v1/dashboard'].includes(path)){
        if(path.startsWith('/budgets/')||path==='/sheets/state'||path==='/sheets/session')return await legacy.fetch(request,env,ctx);
        return reply(410,{error:'Cet ancien accès est fermé. Utilisez le portail CDInnov et connectez-vous.'});
      }
      if(path==='/api/v1/session'||path==='/budgets/session') {
        if(request.method==='POST')return await login(request,env,env.BUDGETS_DB.withSession('first-primary'),reply);
        if(request.method==='DELETE'){
          await revokeSession(request,env);
          return clearSessionCookie(reply(200,{ok:true}));
        }
        if(request.method!=='GET')return reply(405,{error:'Méthode non autorisée.'});
        const session=await sessionIdentity(request,env);
        return session ? reply(200,session) : reply(401,{error:'Votre connexion CDInnov a expiré. Reconnectez-vous.'});
      }
      if(path==='/budgets/workspace' && request.method!=='GET') return reply(405,{error:'Méthode non autorisée.'});
      if(path==='/api/v1/dashboard') env=dashboardEnvironment(env);
      const email = await identity(request,env);
      if(!email) return reply(401,{error:'Votre connexion CDInnov a expiré. Reconnectez-vous.'});
      const db = env.BUDGETS_DB.withSession('first-primary');
      if(path==='/api/v1/dashboard' && request.method==='GET') return reply(200,await readDashboard(request,env,db,email));
      if(path==='/budgets/workspace') return await readWorkspace(request,db,headers);
      if(path==='/budgets/clients' && request.method==='POST') return await syncClientNames(request,db,email,reply);
      if(path==='/api/v1/budget-records' && request.method==='GET') return await readRecords(request,db,reply);
      return reply(405,{error:'Méthode non autorisée.'});
    } catch(error: unknown) {
      if(String(error).includes('BILLING_BUSINESS_CODE_IMPORT_LOCKED'))return reply(409,{error:'Cette facture importée est déjà rattachée à un code affaire. Actualisez la facture pour consulter son rattachement.'});
      if(String(error).includes('BILLING_ORDER_AMBIGUOUS'))return reply(422,{error:ambiguousOrderMessage});
      if(String(error).includes('BILLING_ORDER_LIMIT'))return reply(422,{error:orderLimitMessage});
      const failure = error as {status?:number;message?:string};
      return reply(failure.status || 503,{error:failure.status?failure.message:'Service indisponible. Vos modifications ne sont pas enregistrées.'});
    }
  }
};
