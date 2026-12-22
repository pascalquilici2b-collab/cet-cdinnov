// Parcours complet dans la vraie coque : données fictives, faux JEMS, aucun appel extérieur.
import {createServer} from 'node:http';
import {mkdir,readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {extname,join,resolve,sep} from 'node:path';
import assert from 'node:assert/strict';
import {testEnvironment,users} from '../marches/test.mjs';
import {dashboardFixture} from './dashboard-fixture.mjs';
import {migrateCertifications} from './certifications-schema.mjs';
import {migrateBilling} from './billing-schema.mjs';
const require=createRequire(process.env.PLAYWRIGHT_PACKAGE||import.meta.url),{chromium}=require('playwright');
const root=fileURLToPath(new URL('../',import.meta.url)).replace(/[\\/]$/,''),out=process.env.PORTAL_QA||join(root,'.build/certifications-ui');await mkdir(out,{recursive:true});
delete process.env.MARCHES_TEST_WORKER;process.env.MARCHES_TEST_COMPATIBILITY_DATE='2026-06-09';
const pm='vincenti.paulmichel@cdinnov.com';let status='Certified';
const jems=async request=>{const u=new URL(request.url);if(u.hostname!=='jems.interreg-marittimo.eu')return new Response('',{status:503});
 if(u.pathname==='/api/auth/login'){const b=await request.json();return b.password==='jems-fictif'?Response.json({id:1},{headers:{'Set-Cookie':'JSESSIONID=x; Path=/'}}):Response.json({},{status:401});}
 if(u.pathname==='/api/project/mine/unpaged')return Response.json([{id:1,acronym:'ALPHA'},{id:2,acronym:'BETA'},{id:3,acronym:'OMEGA'}]);
 if(/versions$/.test(u.pathname))return Response.json([{version:'1.0',status:'CONTRACTED',createdAt:'2026-01-01T00:00:00Z'}]);
 if(/1.contracting.reporting$/.test(u.pathname))return Response.json([{type:'Both',periodNumber:3,date:'2026-10-14',linkedSubmittedProjectReportNumbers:[]},{type:'Both',periodNumber:4,date:plus(60),linkedSubmittedProjectReportNumbers:[]}]);
 if(/1.contracting.monitoring.periods$/.test(u.pathname))return Response.json([{number:3,endDate:'2026-07-31'},{number:4,endDate:plus(-5)}]);
 if(/contracting/.test(u.pathname))return Response.json({},{status:403});
 if(/byProjectId.1$/.test(u.pathname))return Response.json([{id:5,abbreviation:'Collectivité démo'}]);if(/byProjectId.2$/.test(u.pathname))return Response.json([{id:6,abbreviation:'Agence test'}]);
 if(/byProjectId.3$/.test(u.pathname))return Response.json(Array.from({length:14},(_,i)=>({id:100+i,abbreviation:'Partenaire '+(i+1)})));if(/byPartnerId.1\d\d$/.test(u.pathname)){await new Promise(r=>setTimeout(r,/11[23]$/.test(u.pathname)?1200:50));return Response.json({content:[]});}
 if(/byPartnerId.5$/.test(u.pathname))return Response.json({content:[{id:8,reportNumber:3,status,firstSubmission:'2026-10-02T08:00:00Z',controlEnd:'2026-11-05T08:00:00Z',periodDetail:{number:3}}]});
 return Response.json({content:[{id:9,reportNumber:7,status:'Submitted',firstSubmission:'2026-12-01T08:00:00Z',periodDetail:null}]});};
const ctx=await testEnvironment({outboundService:jems,bindings:{JEMS_CREDENTIALS_KEY:'k'.repeat(48)}});await migrateBilling(ctx.db);await migrateCertifications(ctx.db);
const fixture=dashboardFixture(ctx.accounts,'2026-10-19');fixture.salaries.forEach(s=>{s.photo=null;s.payslip=null;});
fixture.salaries[0].email=users[0];fixture.salaries[0].photo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVwQAAAAASUVORK5CYII=';fixture.salaries[1].email=users[1];
Object.assign(fixture,{params:{anneeSuivi:2026,entreprise:'CDInnov test'},types:[{code:'ALIM_TRANSFO_CP',libelle:'Alimentation – Transformation CP en CET',categorie:'Alimentation',signe:1,compteCP:'Non',epargne:'Oui',monetisation:'Oui'}],mouvements:[],codesAffaires:[]});
fixture.auth={accounts:{...ctx.accounts,[pm]:{...ctx.accounts[users[1]],name:'Binôme test'}},allowed:[...users,pm]};
await ctx.setPortal(JSON.stringify(fixture));
const boot=`state={...freshState(),...${JSON.stringify(fixture)}};cloudEnabled=()=>true;budgetsObserveClients=()=>{};budgetsSyncClients=async()=>[];budgetsApi=()=>location.origin+'/budgets';facturxWarmLogin=()=>{};authSaveCredential=async()=>{};notify=()=>{throw Error('External notifications disabled')};bootAuth();`;
const html=(await readFile(join(root,'index.html'),'utf8')).replace(/const CLOUD_ENDPOINT\s*=\s*['"][^'"]+['"]/,'const CLOUD_ENDPOINT=location.origin').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/,'').replace('\nbootAuth();',()=>'\n'+boot);assert.ok(html.includes(boot));
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');
 if(/^\/(budgets|sheets|files|api\/v1)\//.test(url.pathname)){const chunks=[];for await(const b of req)chunks.push(b);const body=Buffer.concat(chunks),headers={Origin:'https://app.cdinnov.eu'};for(const k of ['cookie','x-cdinnov-request','content-type','if-match','if-none-match'])if(req.headers[k])headers[k]=req.headers[k];
  const r=await ctx.worker.dispatchFetch('https://test'+req.url,{method:req.method,headers,...(body.length?{body}:{})});res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));return;}
 const name=url.pathname.endsWith('/')?url.pathname+'index.html':url.pathname,file=resolve(root,'.'+decodeURIComponent(name));if(!file.startsWith(root+sep))throw Error('outside');
 const bytes=name==='/index.html'?html:await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'});res.end(bytes);}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://localhost:'+server.address().port;
const plus=n=>new Date(Date.now()+n*864e5).toISOString().slice(0,10);
const seed=await ctx.login(users[0]);const clients=['Collectivité démo','Agence test','Office fictif de l’environnement et du développement'];
await ctx.worker.dispatchFetch('https://test/api/v1/certifications/import',{method:'POST',headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1','Content-Type':'application/json',Cookie:seed.cookie},body:JSON.stringify({dossiers:[
 {id:'d-1',projet:'ALPHA',client:clients[0],rapport:'P3',statut:'envoye',transmisLe:'2026-10-02',prochaineAction:'Relancer le certificateur si rien avant la fin du mois'},
 {id:'d-2',projet:'BETA',client:clients[1],rapport:'P2',statut:'controle',demandeLe:'2026-12-10',echeance:'2026-12-20',pointsDemandes:['Fiche de temps signée'],prochaineAction:'Envoyer la fiche de temps signée'},
 {id:'d-3',projet:'GAMMA PLUS',client:clients[2],rapport:'P1',statut:'certifie',certifieLe:'2026-09-01'},{id:'d-4',projet:'DELTA',client:clients[0],rapport:'P1',statut:'controle',reponduLe:'2026-12-12'},{id:'d-5',projet:'EPSILON',client:clients[1],rapport:'P4',statut:'envoye'},
 {id:'d-6',projet:'ZETA',client:clients[0],rapport:'P4',numero:'3',statut:'a_creer',finPeriode:plus(-20),dateLimite:plus(12)},{id:'d-7',projet:'ETA',client:clients[1],rapport:'P2',numero:'2',statut:'brouillon',finPeriode:plus(-40),dateLimite:plus(35)},{id:'d-8',projet:'THETA',client:clients[0],rapport:'P5',numero:'4',statut:'a_creer',finPeriode:plus(30),dateLimite:plus(100)}]})});
const browser=await chromium.launch(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{}),errors=[];
const open=async(email,width,dark)=>{const context=await browser.newContext({viewport:{width,height:900},locale:'fr-FR',colorScheme:dark?'dark':'light'}),page=await context.newPage();page.setDefaultTimeout(12000);await context.route(url=>url.hostname!=='localhost',route=>route.abort());page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/?view=certifications');
 await page.locator('#authEmail').fill(email);await page.locator('#authEmail').press('Enter');await page.locator('#authPw').waitFor();await page.locator('#authPw').fill(ctx.password);await page.locator('#authPw').press('Enter');await page.waitForFunction(()=>AUTH_USER&&document.body.classList.contains('authed'));return page;};
const fits=async(page,name)=>{assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'débordement '+name);await page.screenshot({path:join(out,name+'.png')});};
try{
 await Promise.all([(async()=>{
  const page=await open(users[0],1440);await page.locator('.nav-item[data-view="certifications"]').click();await page.locator('.cert-list>li').first().waitFor();
  assert.equal(await page.locator('.cert-list>li').count(),7,'période en cours masquée');assert.equal(await page.locator('.cert-alert li').count(),2);await page.locator('.cert-todo').hover();await page.waitForTimeout(250);assert.equal(await page.locator('.cert-todo').evaluate(e=>getComputedStyle(e,'::after').opacity),'1');assert.equal(await page.locator('#pageTitle').innerText(),'Suivi des certifications');
  assert.equal(await page.locator('.cert-legend .cert-client').count(),3);assert.equal(new Set(await page.locator('.cert-chips button').evaluateAll(b=>b.map(x=>x.offsetTop))).size,1);assert.ok(await page.locator('.cert-chips').evaluate(e=>e.scrollWidth<=e.clientWidth),'filtres sur une ligne');await fits(page,'bureau');
  const check=page.getByRole('button',{name:'Faire le check sur JEMS'});await check.click();await page.locator('.cert-menu').waitFor();await fits(page,'menu');
  await page.getByRole('button',{name:/Compte principal/}).click();assert.equal(await page.locator('.cert-dialog').getByLabel('Adresse e-mail').inputValue(),users[0]);assert.equal(await page.locator('.cert-dialog').getByLabel('Adresse e-mail').isEditable(),false);
  await page.getByLabel('Mot de passe JEMS').fill('mauvais');await page.locator('.cert-dialog').getByRole('button',{name:'Connexion',exact:true}).click();await page.getByText('JEMS a refusé').waitFor();await fits(page,'compte');
  await page.getByLabel('Mot de passe JEMS').fill('jems-fictif');await page.locator('.cert-dialog').getByRole('button',{name:'Connexion',exact:true}).click();await page.locator('.cert-projects').waitFor();await page.getByText(/Pas sur ce compte/).waitFor();await fits(page,'choix');
  await page.getByRole('button',{name:'Contrôler 2 projets'}).click();await page.getByText('1 rapport attendu ajouté').waitFor();await page.getByText(/Calendrier des rapports vide.*BETA/).waitFor();await page.locator('.cert-loose').first().waitFor();await fits(page,'resultat');
  await page.locator('.cert-loose select').selectOption({label:'Agence test, P2'});await page.getByRole('button',{name:'Rattacher'}).click();await page.locator('.cert-loose').waitFor({state:'detached'});await page.getByRole('button',{name:'Terminer'}).click();
  assert.equal(await page.locator('.cert-list>li',{hasText:'ALPHA'}).filter({hasText:'R.4'}).filter({hasText:'Rapport pas encore créé'}).count(),1);const alpha=page.locator('.cert-list>li',{hasText:'Période 3'});await alpha.locator('.cert-chip',{hasText:'Certifié'}).waitFor();await fits(page,'apres');await alpha.getByRole('button').click();await fits(page,'fiche');await page.locator('.cert-dialog').getByLabel('Note').fill('vu');await page.getByRole('button',{name:'Enregistrer'}).click();
  await page.getByText('Dossier enregistré.').waitFor();await page.locator('.cert-chips button',{hasText:'Certifié'}).click();assert.equal(await page.locator('.cert-list>li').count(),2);
  await check.click();await page.getByRole('button',{name:/Un autre compte/}).click();await page.locator('.cert-dialog').getByLabel('Adresse e-mail').fill('autre@jems.invalid');await page.getByLabel('Mot de passe JEMS').fill('jems-fictif');await fits(page,'autre');await page.locator('.cert-dialog').getByRole('button',{name:'Connexion',exact:true}).click();await page.locator('.cert-dialog').getByText('autre@jems.invalid').waitFor();await page.locator('.cert-projects').waitFor();await page.getByRole('button',{name:'Fermer'}).click();
  await page.locator('.nav-item[data-view="dashboard"]').first().click();await page.waitForFunction(()=>!certificationsMounted);
 })(),(async()=>{const page=await open(pm,375,true);await page.evaluate(()=>setView('certifications'));await page.locator('.cert-list>li').first().waitFor();await fits(page,'telephone');await page.getByRole('button',{name:'Faire le check sur JEMS'}).click();await fits(page,'telephone-menu');await page.keyboard.press('Escape');assert.ok(await page.getByText('JEMS non connecté').count());
  await page.locator('.cert-list>li').first().getByRole('button').click();await fits(page,'telephone-fiche');
 })(),(async()=>{const page=await open(users[1],1280);assert.equal(await page.locator('.nav-item[data-view="certifications"]').isVisible(),false);})()]);
 {// Projet lu en plusieurs requêtes, panne expliquée, puis import avec une ligne en double.
  const page=await open(users[0],1280);await page.evaluate(()=>setView('certifications'));await page.locator('.cert-list>li').first().waitFor();const start=async()=>{await page.getByRole('button',{name:'Faire le check sur JEMS'}).click();await page.getByRole('button',{name:/Compte principal/}).click();await page.locator('.cert-projects').waitFor();while(await page.locator('.cert-projects input:checked').count())await page.locator('.cert-projects input:checked').first().uncheck();await page.locator('.cert-projects li',{hasText:'OMEGA'}).locator('input').check();await page.getByRole('button',{name:'Contrôler 1 projet'}).click();};
  await start();await page.getByText('Lecture de OMEGA : 1 sur 1, 12 partenaires lus sur 14').waitFor();await page.getByText('1 projet contrôlé').waitFor();await fits(page,'nombreux-partenaires');await page.getByRole('button',{name:'Terminer'}).click();
  let asked=0;await page.route('**/certifications/jems/check',route=>++asked>1?route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({error:'JEMS ne répond pas pour le moment. Réessayez dans quelques minutes.'})}):route.continue());
  await start();await page.getByText('Non contrôlé, aucun de ses dossiers n’a changé : OMEGA.').waitFor();assert.ok(await page.getByText('0 projet contrôlé').count());await fits(page,'panne');await page.getByRole('button',{name:'Terminer'}).click();await page.unroute('**/certifications/jems/check');
  await ctx.db.prepare('DELETE FROM cert_dossiers').run();await page.evaluate(()=>{setView('dashboard');setView('certifications');});const row={projet:'ALPHA',client:clients[0],rapport:'P3',statut:'envoye'};
  await page.locator('input[type=file][accept*=json]').setInputFiles({name:'suivi.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({dossiers:[row,row]}))});await page.getByText('ALPHA, Collectivité démo, P3 : non ajouté, présent plusieurs fois dans le fichier.').waitFor();await fits(page,'import');await page.locator('.cert-note').getByRole('button',{name:'Fermer'}).click();assert.equal(await page.locator('.cert-list>li').count(),1);}
 assert.deepEqual(errors,[]);console.log('Parcours des certifications vérifié.');
}catch(e){let i=0;for(const c of browser.contexts())for(const p of c.pages())await p.screenshot({path:join(out,'echec-'+(i++)+'.png')});console.log(errors);throw e;}finally{await browser.close();server.close();await ctx.worker.dispose();}
