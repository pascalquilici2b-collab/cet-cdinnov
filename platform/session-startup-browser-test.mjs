// After building the three entry points, run with FRONTEND_ARTIFACT to test the
// release under its own CSP. All browser requests are handled locally.
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
const require=createRequire(process.env.PLAYWRIGHT_PACKAGE||new URL('../package.json',import.meta.url));
const {chromium}=require('playwright');
const root=resolve(import.meta.dirname,'..');
const assets=process.env.FRONTEND_ARTIFACT?resolve(process.env.FRONTEND_ARTIFACT):root;
const frontend=process.env.FRONTEND_ARTIFACT?(await import(pathToFileURL(join(assets,'_worker.js')))).default:null;
const origin='https://session.test';
const out=join(root,'.private/session-startup-qa');
await mkdir(out,{recursive:true});
const browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{});

async function check(path,mode){
  const narrow=mode==='missing';
  const context=await browser.newContext({locale:'fr-FR',colorScheme:narrow?'dark':'light',viewport:narrow?{width:320,height:640}:{width:1366,height:768},serviceWorkers:'block'});
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const css=Promise.withResolvers(),challenge=Promise.withResolvers();
  const name=(path.split('/')[1]||'portal')+'-'+mode;
  const email='camille@example.test';
  try{
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/budgets/session'&&request.method()==='POST'){
        await challenge.promise;
        return route.fulfill({status:401,json:{error:'Connexion refusée pour le test local.'}});
      }
      if(request.method()!=='GET')return route.abort();
      if(url.pathname==='/platform/session-ui.css'){
        if(mode==='missing')return route.abort();
        await css.promise;
      }
      const file=resolve(assets,'.'+decodeURIComponent(url.pathname)+(url.pathname.endsWith('/')?'index.html':''));
      if(!file.startsWith(assets+sep))return route.abort();
      if(frontend&&file.endsWith('.html')){
        const raw=new Response(await readFile(file),{headers:{'Content-Type':'text/html; charset=utf-8'}});
        const response=await frontend.fetch(new Request(url),{ASSETS:{fetch:async()=>raw}});
        return route.fulfill({body:await response.text(),headers:Object.fromEntries(response.headers)});
      }
      return route.fulfill({path:file}).catch(()=>route.abort());
    });
    await page.addInitScript(email=>{
      const budgets={email,sessionId:'expired-local-session',expiresAt:Date.now()-60000};
      localStorage.setItem('cet_auth_session',JSON.stringify({email,budgets}));
      const avatar=document.createElement('canvas');
      avatar.width=avatar.height=128;
      const ctx=avatar.getContext('2d');
      ctx.fillStyle='#cee8ff';ctx.fillRect(0,0,128,128);
      ctx.fillStyle='#164c8a';ctx.font='bold 54px sans-serif';ctx.textAlign='center';ctx.fillText('CT',64,84);
      localStorage.setItem('cdi-last-account-v1',JSON.stringify({email,name:'Camille Test',photo:avatar.toDataURL()}));
      // Capture transient failures from the first paint, even if a subsequent
      // stylesheet would correct the icon by the time the test clicks it.
      window.sessionPaint={frames:0,maxIcon:0,backgroundVisible:false};
      function record(){
        const dialog=document.querySelector('#cdi-session-dialog[open]');
        if(dialog){
          const sample=window.sessionPaint;
          sample.frames++;
          for(const icon of dialog.querySelectorAll('svg,.cdi-session-avatar img')){
            const box=icon.getBoundingClientRect();
            sample.maxIcon=Math.max(sample.maxIcon,box.width,box.height);
          }
          const background=document.querySelector('body > #authGate,body > #root');
          if(background?.checkVisibility({visibilityProperty:true}))sample.backgroundVisible=true;
        }
        requestAnimationFrame(record);
      }
      requestAnimationFrame(record);
    },email);
    await page.goto(origin+path,{waitUntil:'commit'});
    const dialog=page.getByRole('dialog',{name:'Session expirée'});
    const button=dialog.getByRole('button',{name:'Se reconnecter',exact:true});
    await button.waitFor();
    await page.waitForFunction(()=>window.sessionPaint.frames>=3);
    await page.screenshot({path:join(out,name+'.png')});
    async function checkPaint(){
      const paint=await page.evaluate(()=>window.sessionPaint);
      assert.ok(paint.maxIcon>0&&paint.maxIcon<=64,name+' oversized icon '+JSON.stringify(paint));
      assert.equal(paint.backgroundVisible,false,'Content behind the expired session must stay hidden');
    }
    await checkPaint();
    assert.ok(await dialog.evaluate(el=>el.matches(':modal')&&el.contains(document.activeElement)));
    await button.locator('.cdi-session-avatar img').waitFor();
    const triangle=await dialog.locator('.cdi-session-icon svg').boundingBox();
    assert.ok(triangle&&triangle.width>0&&triangle.width<=48&&Math.abs(triangle.width-triangle.height)<=1);
    async function checkAction(){
      const icon=await button.locator('.cdi-session-action-icon').boundingBox();
      const label=await button.locator('.cdi-session-action-label').boundingBox();
      assert.ok(icon&&icon.width>=12&&icon.width<=30&&Math.abs(icon.width-icon.height)<=1);
      assert.ok(icon.x+icon.width<=label.x+1&&label.x+label.width<=page.viewportSize().width);
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    }
    await checkAction();
    await button.click();
    const password=dialog.getByLabel('Mot de passe',{exact:true});
    assert.equal(await dialog.getByLabel('Adresse e-mail',{exact:true}).inputValue(),email);
    assert.ok(await password.evaluate(input=>input===document.activeElement&&input.type==='password'));
    await checkAction();
    await page.screenshot({path:join(out,name+'-form.png')});
    await password.fill('fictional-test-value');
    await button.click();
    assert.ok(await dialog.locator('button[type=submit]').isDisabled());
    challenge.resolve();
    await dialog.getByRole('alert').waitFor();
    assert.match(await dialog.getByRole('alert').innerText(),/Connexion refusée pour le test local/);
    assert.equal(await password.inputValue(),'');
    assert.ok(await button.isEnabled());
    css.resolve();
    await page.waitForLoadState('load');
    await checkAction();
    await page.keyboard.press('Escape');
    assert.equal(await dialog.count(),1);
    await checkPaint();
    assert.ok(await page.evaluate(()=>CDISession.isExpired()&&!CDISession.read()));
    assert.deepEqual(errors,[]);
    console.log('PASS',name);
  }finally{
    css.resolve();challenge.resolve();
    await context.close();
  }
}
try{
  for(const path of ['/','/feuilles/','/budgets-projets/']){
    for(const mode of ['delayed','missing'])await check(path,mode);
  }
}finally{await browser.close();}
