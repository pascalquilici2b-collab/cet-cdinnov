import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,extname,sep} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {testEnvironment,users} from '../marches/test.mjs';
import {dashboardFixture} from './dashboard-fixture.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {sessionTestAssets} from './session-test-assets.mjs';
const root=resolve(import.meta.dirname,'..'),out=join(root,'.private/session-ui-20261129');await mkdir(out,{recursive:true});
const require=createRequire(process.env.PLAYWRIGHT_PACKAGE||new URL('../package.json',import.meta.url));
const {chromium}=require('playwright');
process.env.MARCHES_TEST_COMPATIBILITY_DATE='2026-06-09';
const [assets,ctx]=await Promise.all([sessionTestAssets(root),testEnvironment()]);
await migrateBilling(ctx.db);
const fixture=dashboardFixture(ctx.accounts,'2026-11-05');fixture.salaries.forEach(s=>{s.photo=null;s.payslip=null;});fixture.factures=[];fixture.notesFrais=[];Object.assign(fixture,{params:{anneeSuivi:2026,entreprise:'CDInnov test'},types:[],mouvements:[],codesAffaires:[]});await ctx.setPortal(JSON.stringify(fixture));
const html=assets.get('/index.html').replace(/const CLOUD_ENDPOINT\s*=\s*["'][^"']+["']/,'const CLOUD_ENDPOINT=location.origin').replace('\nbootAuth();',"\nfacturxWarmLogin=()=>{};authSaveCredential=async()=>{};notify=()=>{throw Error('External notifications disabled')};bootAuth();");assets.set('/index.html',html);
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const portrait='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAA/klEQVR4nO3YSwrCQBRE0ezDDbpG9yU4S3Au2J+qV6T7Dt5U6x4CSo7H83XufEd6QPoASA9IHwDpAekDID0gfQCkB6QPgPSA9+fcC+Ab/O+WBGgJT0CUAIzEVyHYAWbiKxCsAIp4NwIAd4h3IgAAAAD3iHch8AQAAAAAlg9WI7g2AuAEUCE49/E+oAJgFKFiF+8EqwF+gSS/Pw6QPgDSA9IHQNUXbfkzuO1fYWW4G0IK4Ax3QcgAKuOVCBKARLwKYRogGa9AmAJIhysQhgHSwSqEIYB0qBKhGyAdqEYAYLX4XgQAVozvQQAAgEXjWxEAAAAAAABYNb4FgSdgd4ALdBjodlOYmbIAAAAASUVORK5CYII=';
const requests=[],errors=[],checks=[];let forcedStatus=0,holdSheet=null,sheetReached=null;
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost');
 if(/^\/(budgets|api\/v1|sheets|files)\//.test(url.pathname)){
   if(forcedStatus&&url.pathname==='/api/v1/portal'){res.writeHead(forcedStatus,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Réponse de contrôle local'}));return;}
   const parts=[];for await(const part of req)parts.push(part);const body=Buffer.concat(parts);const headers={Origin:'https://app.cdinnov.eu'};
   for(const key of ['cookie','content-type','if-match','if-none-match','x-cdinnov-request'])if(req.headers[key])headers[key]=req.headers[key];
   const response=await ctx.worker.dispatchFetch('https://app.cdinnov.eu'+url.pathname+url.search,{method:req.method,headers,...(body.length?{body}:{})});requests.push({path:url.pathname,method:req.method,status:response.status});
   res.writeHead(response.status,Object.fromEntries(response.headers));if(holdSheet&&url.pathname==='/sheets/state'){res.flushHeaders();sheetReached();await holdSheet;}res.end(Buffer.from(await response.arrayBuffer()));return;
 }
 let name=url.pathname;if(name.endsWith('/'))name+='index.html';const file=resolve(root,'.'+decodeURIComponent(name));if(!file.startsWith(root+sep))throw Error('outside');res.setHeader('Content-Type',mime[extname(file)]||'application/octet-stream');res.end(assets.has(name)?assets.get(name):await readFile(file));
}catch(error){res.writeHead(500);res.end('Local test error: '+error.message);}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'fr-FR'});
 await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===base)return route.continue();if(route.request().resourceType()==='image')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg"/>'});return route.abort();});
 const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>{errors.push(e.message);console.log('BROWSER',e.message)});page.on('dialog',dialog=>dialog.accept());await page.goto(base);
 assert.equal(await page.locator('#cdi-session-dialog').count(),0,'initial login has no expired notice');
 await page.locator('#authEmail').fill(users[0]);await page.locator('#authEmail').press('Enter');await page.locator('#authPw').fill(ctx.password);await page.locator('#authPw').press('Enter');await page.waitForFunction(()=>document.body.classList.contains('authed'));
 let session=await page.evaluate(()=>CDISession.read());assert.ok(session.sessionId);assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('"token"')),false);
 const inspect=async(name,theme,width=1440,photo='valid')=>{
   await page.setViewportSize({width,height:width<500?844:1000});await page.evaluate(theme=>CDITheme.set(theme),theme);
   await page.evaluate(({portrait,photo})=>{const current=CDISession.current(),account={email:current.email.toUpperCase(),name:'Camille Direction',photo:photo==='valid'?portrait:photo==='broken'?'data:image/png;base64,AA==':photo==='remote'?'https://untrusted.example.test/photo.png':photo==='oversized'?'data:image/png;base64,'+'A'.repeat(33000):''};if(photo==='other-account'){account.email='other@example.test';account.photo=portrait;}localStorage.setItem('cdi-last-account-v1',JSON.stringify(account));},{portrait,photo});
   await page.evaluate(()=>{CDISession.expire({sessionId:CDISession.current().sessionId});CDISession.expire();});
   const dialog=page.getByRole('dialog',{name:'Session expirée'});await dialog.waitFor();assert.equal(await dialog.count(),1);
   assert.equal(await page.locator('#cdi-session-description').innerText(),'Reconnectez-vous pour reprendre votre travail.');
   const action=dialog.locator('[data-reconnect]');await action.getByText('Se reconnecter',{exact:true}).waitFor();
   if(photo==='valid')await page.waitForFunction(()=>{const img=document.querySelector('[data-reconnect] .cdi-session-avatar img');return img?.complete&&img.naturalWidth===64;});
   else await page.waitForFunction(()=>!document.querySelector('[data-reconnect] .cdi-session-avatar img'));
   const state=await page.evaluate(()=>{const dialog=document.querySelector('#cdi-session-dialog'),box=dialog.getBoundingClientRect(),button=dialog.querySelector('[data-reconnect]'),avatar=button.querySelector('.cdi-session-avatar'),action=button.querySelector('.cdi-session-action'),icon=action.querySelector('svg.cdi-session-action-icon'),label=action.querySelector('.cdi-session-action-label'),warning=dialog.querySelector('.cdi-session-icon'),ar=avatar.getBoundingClientRect(),ir=icon.getBoundingClientRect(),lr=label.getBoundingClientRect();return {focused:dialog.contains(document.activeElement),x:box.x,right:box.right,width:innerWidth,color:getComputedStyle(dialog).backgroundColor,warningHidden:warning.getAttribute('aria-hidden'),warningPaths:[...warning.querySelectorAll('svg path')].map(p=>p.getAttribute('d')),avatarBeforeAction:avatar.nextElementSibling===action,iconBeforeLabel:icon.nextElementSibling===label,avatarRight:ar.right,iconLeft:ir.left,iconRight:ir.right,labelLeft:lr.left,photo:!!avatar.querySelector('img'),initials:avatar.textContent.trim(),buttonName:button.textContent.trim().replace(/\s+/g,' '),dialogOverflow:dialog.scrollWidth>dialog.clientWidth+1};});
   assert.ok(state.focused&&state.warningPaths.length&&state.x>=0&&state.right<=state.width);assert.equal(state.warningHidden,'true');assert.equal(state.color,theme==='dark'?'rgb(36, 36, 38)':'rgb(255, 255, 255)');assert.ok(state.avatarBeforeAction&&state.iconBeforeLabel);assert.ok(state.avatarRight<=state.iconLeft+1&&state.iconRight<=state.labelLeft+1);assert.equal(state.photo,photo==='valid');assert.equal(state.dialogOverflow,false);if(photo!=='valid')assert.match(state.initials,/^[\p{L}\d]{1,3}$/u);
   await page.keyboard.press('Escape');assert.equal(await dialog.count(),1);await page.screenshot({path:join(out,name+'-'+photo+'-'+theme+'-'+width+'.png')});checks.push({name,theme,width,photoCase:photo,...state});
   await page.evaluate(session=>CDISession.accept(session),session);await dialog.waitFor({state:'detached'});
 };
 for(const view of ['dashboard','mouvements','salaries','cet','notesfrais','agenda','tamponnage','facturier','marches','budgetsprojets','parametres']){
   await page.evaluate(view=>setView(view),view);await page.waitForTimeout(180);
   assert.equal(await page.evaluate(()=>currentView),view);for(const theme of ['light','dark'])await inspect(view,theme);console.log('PASS section',view);
 }
 await inspect('portal-mobile','light',390);await inspect('portal-mobile','dark',390);await inspect('portal-mobile','light',320);await inspect('portal-mobile','dark',320);
 for(const photo of ['none','other-account','remote','oversized','broken'])for(const theme of ['light','dark'])await inspect('portrait-fallback',theme,390,photo);
 await page.setViewportSize({width:1440,height:1000});await page.evaluate(()=>setView('facturier'));const nav=page.getByRole('navigation',{name:'Documents commerciaux'});await nav.getByRole('button',{name:'Factures',exact:true}).click();await page.getByRole('button',{name:'Nouvelle facture',exact:true}).first().click();await page.getByLabel('Objet du document',{exact:true}).fill('Brouillon fictif conservé après reconnexion');
 const documentBefore=(await ctx.db.prepare("SELECT id,data_json,version FROM billing_documents WHERE kind='invoice' ORDER BY created_at DESC LIMIT 1").all()).results[0];assert.ok(documentBefore);assert.notEqual(JSON.parse(documentBefore.data_json).title,'Brouillon fictif conservé après reconnexion');const oldSessionId=await page.evaluate(()=>CDISession.read().sessionId);
 await page.evaluate(()=>{const original=CDISession.read();CDISession.accept({...original,expiresAt:Date.now()+250});});
 await page.getByRole('dialog',{name:'Session expirée'}).waitFor();await page.getByRole('button',{name:'Se reconnecter',exact:true}).click();const reconnectForm=page.locator('#cdi-session-dialog form');assert.equal(await reconnectForm.locator('.cdi-session-avatar').count(),0);assert.equal(await reconnectForm.locator('button[type=submit] svg.cdi-session-action-icon').count(),1);await reconnectForm.getByLabel('Mot de passe',{exact:true}).fill(ctx.password);await reconnectForm.locator('button[type=submit]').click();await page.getByRole('dialog',{name:'Session expirée'}).waitFor({state:'detached'});
 assert.equal(await page.getByLabel('Objet du document',{exact:true}).inputValue(),'Brouillon fictif conservé après reconnexion');const documentAfter=await ctx.db.prepare('SELECT id,data_json,version FROM billing_documents WHERE id=?').bind(documentBefore.id).first();assert.deepEqual(documentAfter,documentBefore);session=await page.evaluate(()=>CDISession.read());assert.notEqual(session.sessionId,oldSessionId);await page.screenshot({path:join(out,'real-reconnect-preserved-invoice-draft.png')});checks.push({name:'actual-timer-and-same-account-reconnect-preserves-unsaved-invoice',passed:true,documentUnchanged:true});
 forcedStatus=403;await page.evaluate(()=>portalFetch('/api/v1/portal').catch(()=>{}));assert.equal(await page.locator('#cdi-session-dialog').count(),0);forcedStatus=401;await page.evaluate(()=>portalFetch('/api/v1/portal').catch(()=>{}));await page.getByRole('dialog').waitFor();forcedStatus=0;await page.evaluate(session=>CDISession.accept(session),session);checks.push({name:'403-versus-401',passed:true});
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('cdinnov-session-expired',{detail:{sessionId:'old-session-id'}})));assert.equal(await page.locator('#cdi-session-dialog').count(),0);
 for(const [url,name,ready] of [['/feuilles/','sheets','.home-hero'],['/budgets-projets/','budgets','.app-main']]){
   await page.goto(base+url);await page.locator(ready).waitFor();session=await page.evaluate(()=>CDISession.read());
   for(const theme of ['light','dark'])await inspect(name,theme,390);
   await page.evaluate(()=>CDISession.expire());await page.getByRole('button',{name:'Se reconnecter',exact:true}).click();await page.locator('#cdi-session-dialog').getByLabel('Mot de passe',{exact:true}).fill(ctx.password);await page.locator('#cdi-session-dialog button[type=submit]').click();await page.getByRole('dialog').waitFor({state:'detached'}).catch(async error=>{console.log('DIALOG ERROR',await page.locator('#cdi-session-dialog').innerText());throw error;});await page.locator(ready).waitFor();session=await page.evaluate(()=>CDISession.read());checks.push({name:name+'-real-reconnect',passed:true});
 }
 let releaseSheet;holdSheet=new Promise(r=>{releaseSheet=r;});const reachedSheet=new Promise(r=>{sheetReached=r;});
 await page.evaluate(()=>{window.qaPending=import('/platform/session-api.js').then(api=>api.requestState()).then(()=>({ok:true}),error=>({error:error.message}));});await reachedSheet;
 await page.evaluate(()=>CDISession.accept({...CDISession.read(),sessionId:'replaced-test-session'}));releaseSheet();holdSheet=null;
 const lateResult=await page.evaluate(()=>window.qaPending);assert.match(lateResult.error,/session a changé/);assert.equal(await page.locator('#cdi-session-dialog').count(),0);await page.evaluate(session=>CDISession.accept(session),session);checks.push({name:'late-sheets-body-cannot-update-replacement-session',passed:true});
 await page.goto(base);await page.waitForFunction(()=>document.body.classList.contains('authed'));await page.evaluate(()=>{const input=document.createElement('input');input.id='qa-secret';input.value='PRIVATE OLD ACCOUNT';document.querySelector('#content').append(input);CDISession.expire();});await page.getByRole('button',{name:'Se reconnecter',exact:true}).click();await page.locator('#cdi-session-dialog').getByLabel('Adresse e-mail',{exact:true}).fill(users[1]);await page.locator('#cdi-session-dialog').getByLabel('Mot de passe',{exact:true}).fill(ctx.password);await page.locator('#cdi-session-dialog button[type=submit]').click();await page.getByRole('dialog').waitFor({state:'detached'}).catch(async error=>{console.log('DIALOG ERROR',await page.locator('#cdi-session-dialog').innerText());throw error;});assert.equal(await page.locator('#qa-secret').count(),0);assert.equal(await page.evaluate(()=>AUTH_USER),users[1]);checks.push({name:'different-account-clears-private-dom',passed:true});
 await page.evaluate(()=>authLogout());assert.equal(await page.locator('#cdi-session-dialog').count(),0);assert.equal(await page.evaluate(()=>CDISession.read()),null);checks.push({name:'intentional-logout-no-dialog',passed:true});
 // A consultant with default permissions matches freshState() even when no
 // workspace has been loaded. An expired session must never resume that shell.
 for(const expired of [true,false]){
   const since=requests.length;
   await page.evaluate(({email,expired})=>{
     const budgets={email,sessionId:'cold-start',expiresAt:Date.now()+(expired?-60000:60000)};
     localStorage.setItem('cet_auth_session',JSON.stringify({email,budgets}));
   },{email:users[1],expired});
   await page.reload();
   const lock=page.getByRole('dialog',{name:'Session expirée'});
   await lock.waitFor();
   const identityRequests=requests.slice(since).filter(r=>r.path==='/api/v1/session'&&r.method==='GET');
   assert.deepEqual(identityRequests.map(r=>r.status),expired?[]:[401]);
   const peer=await context.newPage();
   try{
     await peer.goto(base);await peer.getByRole('dialog',{name:'Session expirée'}).waitFor();
     await lock.locator('[data-reconnect]').click();
     const password=lock.getByLabel('Mot de passe',{exact:true});
     assert.equal(await lock.getByLabel('Adresse e-mail',{exact:true}).inputValue(),users[1]);
     await password.fill(ctx.password);await lock.locator('button[type=submit]').click();
     for(const tab of [page,peer]){
       await tab.waitForFunction(()=>document.body.classList.contains('authed')&&!!portalClean);
       assert.equal(await tab.locator('#cdi-session-dialog').count(),0);
       assert.equal(await tab.evaluate(()=>CDISession.read()?.email),users[1]);
       assert.equal(await tab.evaluate(()=>state.params.entreprise),'CDInnov test');
     }
     assert.equal(requests.slice(since).filter(r=>r.path==='/api/v1/portal'&&r.method==='GET'&&r.status===200).length,2);
     checks.push({name:'cold-reconnect-and-peer-'+(expired?'expired-metadata':'missing-cookie'),passed:true});
   }finally{await peer.close();}
   await page.evaluate(()=>authLogout());
 }
 assert.deepEqual(errors,[]);await writeFile(join(out,'checks.json'),JSON.stringify({checks,requests,errors},null,2));console.log('PASS all session UI checks:',checks.length);
}catch(error){const page=browser.contexts()[0]?.pages()[0];if(page){await page.screenshot({path:join(out,'failure.png')}).catch(()=>{});await writeFile(join(out,'failure.txt'),error.stack+'\n'+await page.locator('body').innerText());}throw error;}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await ctx.worker.dispose();}
