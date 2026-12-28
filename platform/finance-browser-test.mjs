import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,join,extname,sep} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {ui} from './ui-settle.mjs';
import {testEnvironment,users} from '../marches/test.mjs';
import {dashboardFixture} from './dashboard-fixture.mjs';
const require=createRequire(process.env.PLAYWRIGHT_PACKAGE||'C:/Users/quili/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json');
const {chromium}=require('playwright');
process.env.MARCHES_TEST_WORKER=fileURLToPath(new URL('../.build/entry.mjs',import.meta.url));process.env.MARCHES_TEST_COMPATIBILITY_DATE='2026-06-09';
const ctx=await testEnvironment(),sessions=await Promise.all(users.map(email=>ctx.login(email))),root=fileURLToPath(new URL('../',import.meta.url)).replace(/[\\/]$/,'');
const out=process.env.PORTAL_QA;assert.ok(out,'Private PORTAL_QA is required');await mkdir(out,{recursive:true});
const fixture=dashboardFixture(ctx.accounts,'2026-10-18');fixture.salaries[0].photo=fixture.salaries[1].photo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=';fixture.notesFrais[0].signature=null;
fixture.notesFrais[0].lignes[0].id='line1';fixture.notesFrais[0].lignes[0].categorie='Repas';fixture.notesFrais[0].lignes[0].justType='application/pdf';fixture.notesFrais[0].lignes[0].justName='preuve.pdf';fixture.notesFrais[0].lignes[1].id='line2';fixture.notesFrais[0].lignes[1].categorie='Taxi';
fixture.factures[0].pdfSource={name:'original.pdf',url:'data:application/pdf;base64,JVBERi0xLjc=',sha256:'original',metadata:{keep:true}};
fixture.factures[0].extension={keep:['future',123]};fixture.notesFrais[0].extension={preserve:'all fields'};
fixture.codesAffaires=[{id:'code-test',code1:26,code2:10,pilote:'QA',label:'Suivi fictif',client:'Client fictif',montantHT:9000,progress:35,unknown:{keep:true}}];
fixture.factures.push(...Array.from({length:36},(_,i)=>({id:'archive-'+i,number:'ARCH-'+i,client:'Archives de test',code:'2401',dateFacture:'2025-02-01',ht:100,ttc:120})));
const boot=`state={...freshState(),...${JSON.stringify(fixture)}};cloudEnabled=()=>false;budgetsObserveClients=()=>{};budgetsApi=()=>location.origin+'/budgets';budgetsEnsureSession=async()=>AUTH_USER===${JSON.stringify(users[0])}?${JSON.stringify(sessions[0])}:${JSON.stringify(sessions[1])};window.qaNotifications=[];notify=(subject,html,to)=>qaNotifications.push({subject,html,to});window.qaDeleted=[];deleteFileFromR2=url=>qaDeleted.push(url);window.qaSavedPdf=[];facturxApi=async()=>Response.json({candidates:{number:'PDF-TEST',issue_date:'2026-10-18',client:'Client PDF fictif',business_code:'2610',totals:{net:'250',gross:'300'}}});window.qaDownloads=[];dl=(name,content)=>qaDownloads.push({name,content});{const s=(new URLSearchParams(location.search).has('consultant')?${JSON.stringify(sessions[1])}:${JSON.stringify(sessions[0])});localStorage.setItem(AUTH_SESSION_KEY,JSON.stringify({email:s.email,t:Date.now(),budgets:{email:s.email,expiresAt:s.expiresAt,sessionId:s.sessionId}}));}unlockApp(new URLSearchParams(location.search).has('consultant')?${JSON.stringify(users[1])}:${JSON.stringify(users[0])});setView(new URLSearchParams(location.search).has('consultant')?'notesfrais':'facturier','codes');`;
const html=(await readFile(join(root,'index.html'),'utf8')).replace('\nbootAuth();','\n'+boot);assert.ok(html.includes(boot));
const requests=[],types={'.html':'text/html; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname.startsWith('/budgets/')){const chunks=[];for await(const b of req)chunks.push(b);const headers={Origin:'https://app.cdinnov.eu'};for(const key of ['cookie','x-cdinnov-request','content-type','if-match','if-none-match'])if(req.headers[key])headers[key]=req.headers[key];const r=await ctx.worker.dispatchFetch('https://test'+url.pathname+url.search,{method:req.method,headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})});requests.push({path:url.pathname,method:req.method,status:r.status});const body=Buffer.from(await r.arrayBuffer());res.writeHead(r.status,Object.fromEntries(r.headers));res.end(body);return;}
let name=url.pathname;if(name.endsWith('/'))name+='index.html';const path=resolve(root,'.'+decodeURIComponent(name));if(!path.startsWith(root+sep))throw Error('Outside root');res.setHeader('Content-Type',types[extname(path)]||'application/octet-stream');if(name==='/index.html')res.setHeader('Set-Cookie',sessions[url.searchParams.has('consultant')?1:0].cookie+'; Path=/; HttpOnly; Secure; SameSite=Strict');res.end(name==='/index.html'?html:await readFile(path));}catch(e){res.writeHead(404);res.end('Not found');}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'msedge'}),headless:true}),errors=[],warnings=[];
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'fr-FR'});await context.route('**/*',route=>route.request().url().startsWith(base+'/')||route.request().url().startsWith('data:')?route.continue():route.abort());
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/React|flushSync|unmount/i.test(m.text()))warnings.push(m.text())});
 const step=name=>console.log('OK '+name);
 await page.goto(base);await page.locator('[data-react-finance="facturier"]').waitFor();await page.getByRole('status').filter({hasText:'répertoire partagé'}).waitFor();

 await ui.equal(()=>page.locator('#userChip .uc-name').textContent(),'Camille Direction');
 await ui.equal(()=>page.locator('#userChip .uc-avatar img').getAttribute('src'),fixture.salaries[0].photo);
 await page.locator('#userChip [data-view="parametres"]').click();await page.locator('[data-react-personnel="parametres"]').waitFor();
 await ui.equal(()=>page.locator('#userChip .uc-settings').getAttribute('aria-current'),'page');
 await page.locator('.sidebar [data-view="facturier"]').click();await page.locator('[data-react-billing]').waitFor();await page.evaluate(()=>setBillingSection('codes'));await page.locator('[data-react-finance="facturier"]').waitFor();
 assert.deepEqual(await page.locator('#userChip .uc-action').allInnerTexts().then(list=>list.map(t=>t.trim())),['Profil','Paramètres & données','Déconnexion']);
 step('Profile identity, circular portrait and working settings shortcut');
 await page.getByRole('button',{name:'Ajouter un code affaire',exact:true}).click();await page.getByLabel('Nom de l’affaire',{exact:true}).fill('Création QA');await page.getByLabel('Code (1re partie)',{exact:true}).fill('26');await page.getByLabel('Code (2e partie)',{exact:true}).fill('11');await page.getByRole('button',{name:'Enregistrer',exact:true}).click();await page.locator('#overlay').waitFor({state:'hidden'});await ui.ok(()=>page.evaluate(()=>codesAff().some(c=>c.label==='Création QA')));
 const codeRow=page.locator('tbody tr').filter({hasText:'Suivi fictif'});await codeRow.getByRole('button',{name:'Modifier',exact:true}).click();await page.getByLabel('Avancement (%)',{exact:true}).fill('45');await page.getByRole('button',{name:'Enregistrer',exact:true}).click();await ui.deepEqual(()=>page.evaluate(()=>codesAff().find(c=>c.id==='code-test').unknown),{keep:true});step('Code creation/update preserves extension fields');
 await ui.equal(()=>page.locator('.billing-nav').getByRole('button',{name:'Factures importées',exact:true}).count(),0);await page.evaluate(()=>setView('facturier','factures'));await page.locator('#fvSearch').waitFor();const reads=requests.length;
 await page.locator('#fvSearch').pressSequentially('Archives',{delay:15});await ui.equal(()=>page.locator('#fvSearch').inputValue(),'Archives');await ui.equal(()=>page.locator('tbody tr').count(),20);assert.equal(requests.length,reads,'Filtering must not fetch clients');
 await page.getByRole('button',{name:'Suivant ›',exact:true}).click();await ui.equal(()=>page.locator('tbody tr').count(),16);await page.getByRole('button',{name:'Export facturier (CSV)',exact:true}).click();await ui.equal(()=>page.evaluate(()=>qaDownloads.at(-1)?.content.split('\r\n').length),37);const csv=await page.evaluate(()=>qaDownloads.at(-1));assert.ok(!csv.content.includes('F-2026-001'));await page.locator('#fvSearch').fill('F-2026-001');step('Search focus, pagination and filtered CSV without network calls');
 await page.locator('tbody tr').getByRole('button',{name:'Modifier',exact:true}).click();await ui.equal(()=>page.locator('[data-react-editor="invoice"]').count(),1);await page.locator('#fvClient').fill('Client modifié');await page.getByRole('button',{name:'Enregistrer',exact:true}).click();await page.locator('#overlay').waitFor({state:'hidden'});const invoice=await page.evaluate(()=>factures().find(f=>f.id==='invoice-1'));assert.deepEqual(invoice.extension,{keep:['future',123]});assert.deepEqual(invoice.pdfSource,fixture.factures[0].pdfSource);assert.equal(invoice.createdAt,fixture.factures[0].createdAt);
 await page.locator('#fvSearch').fill('');await page.getByRole('button',{name:'Ajouter une facture',exact:true}).click();await page.locator('#fvNum').fill('MANUAL-KEEP');await page.locator('#fvPdfInput').setInputFiles({name:'test.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nsynthetic fixture')});await page.locator('#fvPdfStatus').filter({hasText:'champs préremplis'}).waitFor();await ui.equal(()=>page.locator('#fvNum').inputValue(),'MANUAL-KEEP');await ui.equal(()=>page.locator('#fvHT').inputValue(),'250');await page.getByRole('button',{name:'Créer la facture',exact:true}).click();await page.locator('#overlay').waitFor({state:'hidden'});const added=await page.evaluate(()=>factures().find(f=>f.number==='MANUAL-KEEP'));assert.ok(added.createdAt);assert.match(added.pdfSource.url,/^idb:/);assert.equal(added.ht,250);step('Invoice editing, timestamps, PDF prefill respects manual fields and stores original');
 await page.screenshot({path:join(out,'factures-react-desktop.png'),fullPage:true});
 await page.locator('.sidebar [data-view="notesfrais"]').click();await page.locator('[data-react-finance="notesfrais"]').waitFor();

 // A cached/missing global theme must not remove expense-specific sizing or workflow colours.
 await page.evaluate(()=>{
  const canvas=document.createElement('canvas');canvas.width=800;canvas.height=600;
  const c=canvas.getContext('2d');c.fillStyle='#4c718b';c.fillRect(0,0,800,600);c.fillStyle='#ddeaf3';c.beginPath();c.arc(400,230,120,0,Math.PI*2);c.fill();
  const portrait=canvas.toDataURL('image/png');state.salaries.forEach(s=>s.photo=portrait);
  document.querySelector('link[href^="design/apple.css"]').disabled=true;setView('notesfrais');
 });
 await page.locator('.cdi-employee-identity img').first().waitFor();
 for(const width of [1440,390,320])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:900});await page.evaluate(theme=>CDITheme.set(theme),theme);
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('.cdi-employee-identity img')).every(i=>i.complete&&i.naturalWidth===800));
  await ui.until(async()=>{const portraits=await page.locator('.cdi-employee-identity img').evaluateAll(imgs=>imgs.map(i=>({width:i.getBoundingClientRect().width,height:i.getBoundingClientRect().height,radius:getComputedStyle(i).borderRadius,fit:getComputedStyle(i).objectFit})));
  assert.ok(portraits.length>0&&portraits.every(p=>p.width<=32&&p.height<=32&&Math.abs(p.width-p.height)<1&&p.radius==='50%'&&p.fit==='cover'),'Expense portraits stay small and circular even without the global theme: '+JSON.stringify(portraits));});
  await page.screenshot({path:join(out,'expense-without-global-theme-'+theme+'-'+width+'.png'),fullPage:true});
  for(const [state,color] of [['sent',theme==='light'?'rgb(7, 91, 181)':'rgb(145, 200, 255)'],['paid',theme==='light'?'rgb(23, 102, 59)':'rgb(164, 228, 194)']]){
   const status=page.locator('.expense-status.is-'+state);await ui.equal(()=>status.evaluate(e=>getComputedStyle(e).color),color);
   const icon=status.locator('svg');await ui.equal(()=>icon.count(),1);await ui.equal(async()=>(await icon.boundingBox()).width,15);
   await ui.equal(()=>icon.evaluate(e=>getComputedStyle(e).stroke),color);
  }
  await ui.ok(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 }
 await page.evaluate(()=>{document.querySelector('link[href^="design/apple.css"]').disabled=false;CDITheme.set('light')});await page.setViewportSize({width:1440,height:1000});
 step('Large source portraits and workflow icons retain size, circular crop and colour with a missing global theme');
 // Reproduce the reported long-form transparency: the footer must remain inside the opaque modal.
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>CDITheme.set(theme),theme);
  const sent=page.locator('.expense-status.is-sent'),paid=page.locator('.expense-status.is-paid');
  await ui.equal(()=>sent.innerText(),'Envoyé');await ui.equal(()=>paid.innerText(),'Payée');
  await ui.equal(()=>sent.locator('svg rect').count(),1);await ui.equal(()=>paid.locator('svg circle').count(),1);
  await ui.equal(()=>sent.evaluate(el=>getComputedStyle(el).color),theme==='light'?'rgb(7, 91, 181)':'rgb(145, 200, 255)');
  await ui.equal(()=>paid.evaluate(el=>getComputedStyle(el).color),theme==='light'?'rgb(23, 102, 59)':'rgb(164, 228, 194)');
  await ui.ok(()=>page.locator('.cdi-employee-identity img,.uc-avatar').evaluateAll(els=>els.every(el=>getComputedStyle(el).borderRadius==='50%')));
  await ui.ok(()=>page.locator('.cdi-application').evaluateAll(els=>els.every(el=>getComputedStyle(el).borderLeftWidth==='0px')));
  await page.screenshot({path:join(out,'expense-statuses-'+theme+'.png'),fullPage:true});
 }
 await page.getByRole('button',{name:'Créer une note de frais',exact:true}).click();await page.locator('#nfObjet').fill('Formulaire long, sans transparence');
 for(let i=0;i<3;i++)await page.getByRole('button',{name:'Ajouter une ligne',exact:true}).click();
 for(const width of [1440,390,320])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:900});await page.evaluate(theme=>CDITheme.set(theme),theme);
  await page.locator('.finance-editor .modal-foot').scrollIntoViewIfNeeded();
  await ui.until(async()=>{const surface=await page.locator('#overlay .modal').evaluate(el=>{const rect=el.getBoundingClientRect(),foot=el.querySelector('.modal-foot').getBoundingClientRect();return {bottom:rect.bottom,foot:foot.bottom,background:getComputedStyle(el).backgroundColor,overflow:document.documentElement.scrollWidth>innerWidth+1};});
  assert.ok(surface.bottom>=surface.foot-1,'Long expense form must stay inside its opaque modal');
  assert.equal(surface.background,theme==='dark'?'rgb(34, 34, 36)':'rgb(255, 255, 255)');assert.equal(surface.overflow,false);});
  await ui.equal(()=>page.locator('#nfObjet').inputValue(),'Formulaire long, sans transparence');
  await page.screenshot({path:join(out,'expense-form-bottom-'+theme+'-'+width+'.png'),fullPage:true});
 }
 const closing=[];page.on('dialog',dialog=>{closing.push(dialog.message());void dialog.accept();});
 await page.getByRole('button',{name:'Fermer',exact:true}).last().click();await page.locator('#overlay').waitFor({state:'hidden'});assert.deepEqual(closing,['Fermer la note de frais et perdre les modifications non enregistrées ?']);await page.setViewportSize({width:1440,height:1000});await page.evaluate(()=>CDITheme.set('light'));
 step('Opaque long expense form on desktop/mobile in both themes; sent/paid colours and icons; circular photos');
 await page.getByRole('button',{name:'N°12',exact:true}).click();await page.locator('[data-react-editor="expense"]').waitFor();await page.locator('#nfObjet').fill('Saisie à conserver');await page.locator('#nfAvance').fill('10');await page.getByRole('button',{name:'Ajouter une ligne',exact:true}).click();await page.locator('#nfl-category-2').click();await page.getByRole('option',{name:'Frais kilométriques',exact:true}).click();await page.locator('#nfl-km-2').fill('100');await ui.equal(()=>page.locator('#nfl-montant-2').inputValue(),'52.9');await page.locator('#nfl-elec-2').check();await page.locator('#nfl-km-2').waitFor();await ui.equal(()=>page.locator('#nfl-montant-2').inputValue(),'63.48');await ui.equal(()=>page.locator('#nfObjet').inputValue(),'Saisie à conserver');
 await page.locator('#nfD1').fill('2026-10-19');await page.locator('#nfD2').fill('2026-10-21');await ui.equal(()=>page.locator('#nfDuree').inputValue(),'3');
 await page.locator('#nfSign').scrollIntoViewIfNeeded();const canvas=await page.locator('#nfSign').boundingBox();await page.mouse.move(canvas.x+20,canvas.y+25);await page.mouse.down();await page.mouse.move(canvas.x+90,canvas.y+60,{steps:5});await page.mouse.up();await page.getByRole('combobox',{name:'Statut',exact:true}).click();await page.getByRole('option',{name:'Brouillon',exact:true}).click();await page.getByRole('button',{name:'Enregistrer',exact:true}).click();await page.locator('#overlay').waitFor({state:'hidden'});const note=await page.evaluate(()=>notesFrais().find(n=>n.id==='expense-1'));assert.equal(note.objet,'Saisie à conserver');assert.equal(note.duree,3);assert.equal(note.lignes[2].montant,63.48);assert.match(note.signature,/^data:image\/png/);assert.deepEqual(note.extension,{preserve:'all fields'});await ui.equal(()=>page.evaluate(()=>nfRembourse(notesFrais().find(n=>n.id==='expense-1'))),105.78);step('Expense editor, line changes, mileage, electricity, advance, dates and signature');
 await page.getByRole('button',{name:'N°12',exact:true}).click();await page.getByRole('button',{name:'Retirer le justificatif',exact:true}).click();await page.locator('#nfObjet').waitFor();await page.getByRole('button',{name:'Fermer',exact:true}).last().click();await page.locator('#overlay').waitFor({state:'hidden'});await ui.equal(()=>page.evaluate(()=>notesFrais().find(n=>n.id==='expense-1').lignes[0].justificatif),'PRIVATE_RECEIPT');await ui.deepEqual(()=>page.evaluate(()=>qaDeleted),[]);step('Cancelling a receipt removal preserves source file');
 const noteRow=page.locator('tbody tr').filter({hasText:'Saisie à conserver'});await noteRow.getByRole('button',{name:'Dupliquer',exact:true}).click();await page.locator('#nfObjet').waitFor();const duplicate=await page.evaluate(()=>notesFrais().at(-1));assert.notEqual(duplicate.id,'expense-1');assert.equal(duplicate.signature,null);assert.equal(duplicate.statut,'Brouillon');assert.ok(duplicate.createdAt);await page.getByRole('button',{name:'Fermer',exact:true}).last().click();await page.locator('tbody tr').filter({hasText:'N°'+duplicate.numero}).getByRole('button',{name:'Supprimer',exact:true}).click();await page.locator('#overlay').getByRole('button',{name:/Confirmer|Supprimer/}).last().click();await page.locator('tbody tr').filter({hasText:'N°'+duplicate.numero}).waitFor({state:'detached'});await ui.deepEqual(()=>page.evaluate(()=>qaDeleted),[]);step('Duplicate/reset and shared attachment retained on deletion');
 for(const width of [390,320]){await page.setViewportSize({width,height:844});await page.waitForFunction(()=>document.querySelector('.sidebar').getBoundingClientRect().right<=1);await ui.ok(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));if(width===390)await page.screenshot({path:join(out,'notes-react-mobile.png'),fullPage:true});}
 await page.evaluate(()=>openNoteFrais('expense-1'));await page.locator('#nfObjet').waitFor();await ui.ok(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:join(out,'note-react-form-mobile.png'),fullPage:true});await page.evaluate(()=>closeModal());
 const employeeContext=await browser.newContext({viewport:{width:1440,height:1000},locale:'fr-FR'});await employeeContext.route('**/*',route=>route.request().url().startsWith(base+'/')||route.request().url().startsWith('data:')?route.continue():route.abort());const employee=await employeeContext.newPage();employee.on('pageerror',e=>errors.push(e.message));await employee.goto(base+'/?consultant=1');await employee.locator('[data-react-finance="notesfrais"]').waitFor();await ui.equal(()=>employee.locator('tbody tr').count(),1);await ui.equal(()=>employee.locator('#userChip .uc-settings').count(),0);await employee.evaluate(()=>openNoteFrais('expense-2'));await ui.equal(()=>employee.locator('#overlay.show').count(),0);await employee.getByRole('button',{name:'N°12',exact:true}).click();await employee.locator('.finance-locked-person').waitFor();await ui.match(()=>employee.locator('.finance-locked-person').innerText(),/Consultant/);await ui.equal(()=>employee.locator('#nfSal').getAttribute('type'),'hidden');await ui.equal(()=>employee.locator('#nfSal').inputValue(),fixture.notesFrais[0].matricule);await ui.equal(()=>employee.locator('#overlay').getByRole('combobox',{name:'Salarié',exact:true}).count(),0);await ui.equal(()=>employee.locator('#nfStatut option[value="Payée"]').count(),0);await employee.evaluate(()=>closeModal());await employee.locator('#userChip .uc-logout').click();await ui.equal(()=>employee.locator('#userChip').innerText(),'');await ui.equal(()=>employee.locator('[data-react-editor]').count(),0);await ui.equal(()=>employee.locator('[data-react-finance]').count(),0);step('Employee scope and logout destroy private React roots');
 await ui.equal(()=>page.evaluate(()=>qaNotifications.length),0);
 // Payment marking remains available to the accounting profile; no email leaves this test.
 await page.setViewportSize({width:1440,height:1000});await page.evaluate(()=>{AUTH_USER='boulanger.albert@cdinnov.com';movAccess='admin';return openNoteFrais('expense-1')});
 await page.getByRole('combobox',{name:'Statut',exact:true}).click();await page.getByRole('option',{name:'Payée',exact:true}).click();await page.getByRole('button',{name:'Enregistrer',exact:true}).click();await page.locator('#overlay').waitFor({state:'hidden'});
 await ui.equal(()=>page.evaluate(()=>notesFrais().find(n=>n.id==='expense-1').statut),'Payée');await ui.equal(()=>page.evaluate(()=>qaNotifications.length),1);const paymentNotifications=await page.evaluate(()=>qaNotifications);
 assert.equal(paymentNotifications[0].to,users[1]);
 assert.match(paymentNotifications[0].subject,/N°12 payée — 115,78 €/);
 assert.match(paymentNotifications[0].html,/Net remboursé.*105,78 €/);
 // Keep the existing PDF generator behind the React export action.
 await page.evaluate(()=>{window.qaPdf=[];exportNoteFraisPDF=id=>qaPdf.push(id);renderNotesFrais()});await page.locator('tbody tr').filter({hasText:'N°12'}).getByRole('button',{name:'Exporter PDF',exact:true}).click();await ui.deepEqual(()=>page.evaluate(()=>qaPdf),['expense-1']);step('Accounting payment and PDF export action retain existing integrations');
 // SQL import still requires confirmation and retains its existing parsing contract.
 await page.evaluate(()=>{AUTH_USER='quilici.pascal@cdinnov.com';setView('facturier','factures')});await page.locator('[data-react-finance="facturier"]').waitFor();
 const sql="INSERT INTO `wagaia_biller_code` VALUES (91,26,91,'QA','Import fictif','Client SQL',500,20,NULL,NULL,NULL);\nINSERT INTO `wagaia_biller_invoice` VALUES (92,'Client SQL','2691','SQL-92',500,600,'2026-10-18',NULL,NULL,NULL,NULL);";
 await page.getByLabel('Importer l’ancienne base SQL',{exact:true}).setInputFiles({name:'fixture.sql',mimeType:'text/plain',buffer:Buffer.from(sql)});await page.locator('#overlay').getByRole('button',{name:/Confirmer|Importer/}).last().click();
 await ui.equal(()=>page.evaluate(()=>factures().length),1);await ui.equal(()=>page.evaluate(()=>factures()[0].number),'SQL-92');await ui.equal(()=>page.evaluate(()=>codesAff()[0].label),'Import fictif');step('Confirmed legacy SQL import remains functional');
 // Upload completions are tied to their draft, not to a reused line number.
 await page.evaluate(()=>{uploadFileToR2=()=>new Promise(resolve=>window.qaUploadFinish=resolve);return openNoteFrais('expense-1')});
 await page.getByLabel('Joindre un justificatif',{exact:true}).first().setInputFiles({name:'later.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-later')});
 await page.evaluate(()=>{closeModal();return openNoteFrais('expense-2')});await page.locator('#nfObjet').waitFor();await page.evaluate(async()=>{qaUploadFinish('https://example.invalid/late-receipt.pdf');await Promise.resolve()});
 await ui.equal(()=>page.evaluate(()=>nfDraft.id),'expense-2');await ui.ok(()=>page.evaluate(()=>!nfDraft.lignes.some(l=>String(l.justificatif).includes('late-receipt'))));
 await page.evaluate(()=>{closeModal();geocodeOSM=async()=>({lat:42,lon:9});routeKmOSM=()=>new Promise(resolve=>window.qaRouteFinish=resolve);return openNoteFrais('expense-1')});
 await page.locator('#nfl-dep-2').fill('Bastia');await page.locator('#nfl-arr-2').fill('Corte');await page.getByRole('button',{name:'Calculer les km',exact:true}).click();await page.waitForFunction(()=>typeof window.qaRouteFinish==='function');await page.locator('#nfObjet').fill('Saisie pendant le calcul');await page.evaluate(()=>qaRouteFinish(10));await page.locator('#nfObjet').waitFor();await ui.equal(()=>page.locator('#nfObjet').inputValue(),'Saisie pendant le calcul');await ui.equal(()=>page.locator('#nfl-km-2').inputValue(),'10');await page.evaluate(()=>closeModal());step('Late file and route responses preserve the active draft and pending edits');
 assert.deepEqual(errors,[]);assert.deepEqual(warnings,[]);console.log(JSON.stringify({requests,javascriptErrors:errors,reactWarnings:warnings}));
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await ctx.worker.dispose();}
