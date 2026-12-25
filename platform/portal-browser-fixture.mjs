// Whole portal in a browser, on a local Worker with fictitious data and no external service.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {dirname,resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const A=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const {testEnvironment,users}=await import('../marches/test.mjs');
const {dashboardFixture}=await import('./dashboard-fixture.mjs');
const {chromium}=createRequire(process.env.PLAYWRIGHT_PACKAGE)('playwright');
process.env.MARCHES_TEST_WORKER=A+'/.build/entry.mjs';process.env.MARCHES_TEST_COMPATIBILITY_DATE||='2026-06-09';
export {users};
export const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris'}).format(new Date());
export async function start(edit=()=>{}){
 const ctx=await testEnvironment();
 const f=dashboardFixture(ctx.accounts,today);
 f.auth.accounts[users[0]].role='admin';
 const src=await readFile(A+'/index.html','utf8');
 const types=eval(src.match(/const TYPES_DEFAULT = (\[[\s\S]*?\n\]);/)[1]);
 Object.assign(f,{params:{entreprise:'Test',unite:'Jours',plafondGlobal:150,plafondCPan:10,anneeSuivi:2026,dispositifs:''},types,mouvements:[],codesAffaires:[]});
 for(const s of f.salaries){delete s.photo;delete s.payslip;s.cpAcquis=10;s.cpEnCours=5;}
 for(const x of f.factures)delete x.pdfSource;for(const n of f.notesFrais){delete n.signature;for(const l of n.lignes)delete l.justificatif;}
 edit(f);
 await ctx.setPortal(JSON.stringify(f));
 const sessions=await Promise.all(users.map(e=>ctx.login(e)));
 const log=[],hooks={before:null,notifications:[]};
 const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'};
 const server=createServer(async(req,res)=>{try{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname.startsWith('/budgets/')||url.pathname.startsWith('/api/v1/')||url.pathname.startsWith('/files/')||url.pathname==='/notify'){
   const body=[];for await(const b of req)body.push(b);const buf=Buffer.concat(body);
   if(url.pathname==='/notify'){hooks.notifications.push(JSON.parse(buf));res.writeHead(200,{'content-type':'application/json'});return res.end('{"ok":true}');}
   if(hooks.before){const h=await hooks.before(req,url,buf);if(h==='drop'){res.writeHead(503,{'content-type':'application/json'});return res.end('{"error":"Service indisponible"}');}}
   const headers={Origin:'https://app.cdinnov.eu'};for(const n of ['cookie','x-cdinnov-request','content-type','if-match','if-none-match'])if(req.headers[n])headers[n]=req.headers[n];
   const r=await ctx.worker.dispatchFetch('https://test'+url.pathname+url.search,{method:req.method,headers,...(buf.length?{body:buf}:{})});
   const b=Buffer.from(await r.arrayBuffer());log.push(req.method+' '+url.pathname+' '+r.status+(r.status>=400?' '+b.toString().slice(0,160):''));
   if(hooks.after)await hooks.after(req,url,r);
   res.writeHead(r.status,Object.fromEntries(r.headers));return res.end(b);
  }
  let name=url.pathname;if(name.endsWith('/'))name+='index.html';const file=resolve(A,'.'+decodeURIComponent(name));if(!file.startsWith(A+sep))throw Error('outside');
  res.setHeader('Content-Type',mime[extname(file)]||'application/octet-stream');
  if(name==='/index.html')res.setHeader('Set-Cookie',sessions[url.searchParams.has('consultant')?1:0].cookie+'; Path=/; HttpOnly; Secure; SameSite=Strict');
  res.end(await readFile(file));
 }catch(e){console.error('adapter',e.message);res.writeHead(500);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});const errors=[];
 async function open(i=0,opt={}){
  const c=await browser.newContext({viewport:{width:1440,height:1000},locale:'fr-FR',timezoneId:'Europe/Paris',acceptDownloads:true,...opt});
  await c.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
  const s=sessions[i];
  await c.addInitScript(s=>localStorage.setItem('cet_auth_session',JSON.stringify({email:s.email,t:Date.now(),budgets:{email:s.email,expiresAt:s.expiresAt,sessionId:s.sessionId}})),{email:s.email,expiresAt:s.expiresAt,sessionId:s.sessionId});
  const page=await c.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+(i?'/?consultant=1':'/'));await page.waitForFunction(()=>document.body.classList.contains('authed'),null,{timeout:20000});
  return page;
 }
 const doc=async()=>JSON.parse((await ctx.db.prepare("SELECT payload FROM app_portal_workspace WHERE id='shared'").first()).payload);
 return {ctx,open,doc,log,hooks,errors,base,async stop(){await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await ctx.worker.dispose();}};
}
