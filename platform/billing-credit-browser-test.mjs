/** Synthetic credit notes in the real portal, using a local Worker, D1, R2 and ReportLab.
 * BILLING_TEST_PYTHON points to a Python with the dependencies in facturx-service/requirements-lock.txt.
 * Set FRONTEND_ARTIFACT and MARCHES_TEST_WORKER to retest the release bundles.
 */
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {basename,delimiter,join,resolve,sep} from 'node:path';
import {test} from 'node:test';
import {build} from 'esbuild';
import {billingPreview} from './billing-preview.mjs';
import {invoiceFixture} from './billing-payments-fixture.mjs';
import {billingToday} from './billing-quote-domain.ts';
import {addBillingDays,formatMinor} from './billing-domain.ts';

const root=resolve(import.meta.dirname,'..');
const python=process.env.BILLING_TEST_PYTHON||join(root,'.private/facturx-venv/bin/python');
const key='local-only-credit-note-fixture-0123456789';
const out=join(root,'.private/credit-qa');
const {chromium,expect}=createRequire(process.env.PLAYWRIGHT_PACKAGE||join(root,'package.json'))('playwright/test');
const compact=text=>text.replace(/\s+/gu,'');
const today=billingToday();

async function localPDF(){
 const env={...process.env,PYTHONPATH:[join(root,'facturx-service'),process.env.PYTHONPATH].filter(Boolean).join(delimiter),
  PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8',FACTURX_DEPLOYMENT:'server',FACTURX_API_KEY:key,FACTURX_ALLOWED_HOSTS:'127.0.0.1'};
 const child=spawn(python,['-m','uvicorn','cdi_facturx.api:app','--host','127.0.0.1','--port','0'],{env,stdio:['ignore','pipe','pipe']});
 const close=()=>child.kill('SIGTERM');
 let logs='',timer;
 try{
  const base=await new Promise((ok,fail)=>{
   timer=setTimeout(()=>fail(new Error('Local renderer did not start: '+logs)),20000);
   child.once('error',fail);
   child.once('exit',code=>fail(new Error('Renderer exited '+code+' '+logs)));
   const read=bytes=>{logs=(logs+bytes).slice(-4096);const url=logs.match(/Uvicorn running on (http:\/\/127\.0\.0\.1:\d+)/);if(url)ok(url[1]);};
   child.stdout.on('data',read);child.stderr.on('data',read);
  });
  const calls=[];
  let rejectOnce;
  const outboundService=async request=>{
   const url=new URL(request.url);
   assert.equal(url.origin,'https://billing-fixture.invalid');
   assert.match(url.pathname,/^\/api\/billing\/(preview-pdf|preflight-pdf|generate-issued-pdf)$/);
   assert.equal(request.headers.get('x-api-key'),key);
   assert.equal(request.headers.has('cookie'),false);
   const payload=await request.json();
   if(rejectOnce&&payload.documentId===rejectOnce&&url.pathname.endsWith('/generate-issued-pdf')){
    rejectOnce=null;
    calls.push({path:url.pathname,status:500,number:payload.number});
    return Response.json({detail:'Panne de test après réservation du numéro'},{status:500});
   }
   const upstream=await fetch(base+url.pathname,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-API-Key':key},body:JSON.stringify(payload)});
   calls.push({path:url.pathname,status:upstream.status,number:payload.number});
   return new Response(await upstream.arrayBuffer(),{status:upstream.status,headers:upstream.headers});
  };
  return {close,calls,outboundService,failOnceFor:id=>{rejectOnce=id;}};
 }catch(error){close();throw error;}
 finally{clearTimeout(timer);}
}

function inspectPDF(bytes){
 const script=`import io,json,sys
from pypdf import PdfReader
pdf=PdfReader(io.BytesIO(sys.stdin.buffer.read()))
print(json.dumps({'title':pdf.metadata.title,'text':'\\n'.join(p.extract_text() for p in pdf.pages)}))`;
 const result=spawnSync(python,['-c',script],{input:bytes,encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
 assert.equal(result.status,0,result.stderr);
 return JSON.parse(result.stdout);
}

async function assetsForTest(){
 if(process.env.FRONTEND_ARTIFACT)return new Map();
 const built=await build({entryPoints:[join(root,'platform/client/billing.tsx')],outdir:out,write:false,bundle:true,jsx:'automatic',
  target:'es2022',platform:'browser',format:'esm',external:['/platform/pdf-editor-font.ttf'],loader:{'.component.css':'text'},
  define:{'process.env.NODE_ENV':'"production"'}});
 return new Map(built.outputFiles.map(f=>['/platform/'+basename(f.path),Buffer.from(f.contents)]));
}

test('avoir partiel, solde puis remboursement sur une facture native sans altérer son PDF', {timeout:140000},async()=>{
 await mkdir(out,{recursive:true});
 const assets=await assetsForTest(),pdf=await localPDF();
 let preview,browser,page;
 const errors=[];
 try{
  preview=await billingPreview({bindings:{BILLING_PDF_SERVICE_KEY:key},outboundService:pdf.outboundService});
  const headers={Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1',Cookie:preview.sessions[0].cookie,'Content-Type':'application/json'};
  const call=(path,method='GET',body,version)=>preview.ctx.worker.dispatchFetch('https://preview.test/api/v1/billing/documents'+path,
   {method,headers:{...headers,...(version===undefined?{}:{'If-Match':String(version)})},...(body?{body:JSON.stringify(body)}:{})});
  const json=async(response,status=200)=>{assert.equal(response.status,status,await response.clone().text());return response.json();};
  const get=id=>call('/'+id).then(response=>json(response));
  const file=async id=>{const response=await call('/'+id+'/files/pdf');assert.equal(response.status,200);return Buffer.from(await response.arrayBuffer());};
  const counter=async()=>(await preview.ctx.db.prepare("SELECT coalesce(sum(next_value-first_value),0) AS n FROM billing_number_series WHERE kind='invoice'").first()).n;
  const data=invoiceFixture('Mission fictive de suivi des financements');
  data.issueDate=today;data.dueDate=addBillingDays(today,30);
  data.lines[0].quantity='2';
  data.lines.push({...data.lines[0],id:randomUUID(),description:'Suivi administratif de la période',quantity:'1'});
  data.references.additionalReferences=[{label:'N° OTP',value:'DOSSIER-FICTIF-01'}];
  const id=randomUUID(),draft=await json(await call('','POST',{id,data}),201);
  const reservation=await json(await call('/'+id+'/issue','POST',{id:randomUUID(),seriesId:'automatic'},draft.version));
  const original=await json(await call('/'+id+'/finalize','POST',{},reservation.version));
  assert.equal(original.status,'issued');
  const sourcePDF=await file(id);
  assert.equal(inspectPDF(sourcePDF).title,'FACTURE '+original.issuance.number);
  assert.equal(original.totals.grossMinor,'270000');
  const receipt={id:randomUUID(),kind:'receipt',documentVersion:original.version,amount:'1000',occurredOn:today,method:'transfer',reference:'Virement fictif',note:''};
  const paid=await json(await call('/'+id+'/payments','POST',receipt,0),201);
  assert.equal(paid.settlement.dueMinor,'170000');
  assert.equal(await counter(),1);

  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,
   env:{...process.env,LANG:'fr_FR.UTF-8',LANGUAGE:'fr_FR:fr',LC_ALL:'fr_FR.UTF-8'},args:['--lang=fr-FR']});
  const desktop={width:1440,height:1280};
  const context=await browser.newContext({locale:'fr-FR',timezoneId:'Europe/Paris',viewport:desktop,acceptDownloads:true});
  const artifact=process.env.FRONTEND_ARTIFACT&&resolve(process.env.FRONTEND_ARTIFACT);
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==preview.base)return route.abort();
   if(assets.has(url.pathname))return route.fulfill({body:assets.get(url.pathname),contentType:url.pathname.endsWith('.css')?'text/css':'application/javascript'});
   if(artifact&&url.pathname.startsWith('/platform/')){
    const filename=resolve(artifact,'.'+decodeURIComponent(url.pathname));
    if(!filename.startsWith(artifact+sep))return route.abort();
    return route.fulfill({path:filename});
   }
   return route.continue();
  });
  page=await context.newPage();page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&/React|same key|unmounted component/.test(m.text()))errors.push(m.text());});
  const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
  const invoices=button('Factures',page.getByRole('navigation',{name:'Documents commerciaux'}));
  const shot=async label=>page.screenshot({path:join(out,label+'.png'),fullPage:true});
  const payment=page.getByRole('region',{name:'Règlements de la facture'});
  const create=button('Créer un avoir');
  page.on('dialog',dialog=>dialog.accept());
  const source=button('Facture '+original.issuance.number);
  const editor=page.getByRole('region',{name:'Éditeur d’avoir'});
  const total=button('Avoir total',editor),partial=button('Avoir partiel',editor);
  const reason=editor.getByLabel('Motif de l’avoir',{exact:true});
  const save=button('Enregistrer le brouillon',editor);
  const amount=editor.getByLabel('Montant HT à créditer 1',{exact:true});
  const amount2=editor.getByLabel('Montant HT à créditer 2',{exact:true});
  const fullLine=button('Créditer toute la ligne 1',editor);
  const finalize=button('Finaliser l’avoir');
  const balance=payment.locator('.bill-payment-balance strong');
  const seePreview=async text=>{
   const pdfViewer=page.getByRole('region',{name:'Aperçu PDF paginé'});
   await expect(pdfViewer.locator('.bill-pdf-viewport')).toHaveAttribute('aria-busy','false',{timeout:15000});
   await expect(pdfViewer).toContainText(text);
  };
  const mutation=async(path,method,status,act)=>{
   const [response]=await Promise.all([
    page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/billing/documents/'+path&&r.request().method()===method,{timeout:20000}),
    act()
   ]);
   assert.equal(response.status(),status,await response.text());
   return response.json();
  };
  const saveDraft=async(existing)=>existing
   ?mutation(existing.id+'/credit','PUT',200,()=>save.click())
   :mutation(id+'/credits','POST',201,()=>save.click());
  const ledger=()=>call('/'+id+'/credits').then(response=>json(response));
  const checkDraft=(doc,motif,netMinor,taxMinor,grossMinor)=>{
   assert.equal(doc.status,'draft');
   assert.equal(doc.issuance,null);
   assert.equal(doc.data.schemaVersion,3);
   assert.deepEqual(doc.data.creditNote,{invoiceId:id,invoiceVersion:original.version,invoiceNumber:original.issuance.number,invoiceDate:today,reason:motif});
   for(const prop of ['buyer','seller','references'])assert.deepEqual(doc.data[prop],original.data[prop]);
   assert.deepEqual([doc.totals.netMinor,doc.totals.taxMinor,doc.totals.grossMinor],[netMinor,taxMinor,grossMinor]);
  };
  const checkWidth=async(scope,label)=>{
   await page.evaluate(()=>document.fonts.ready);
   const broken=await scope.evaluate(scope=>{
    const candidates=[scope,...scope.querySelectorAll('button,input,textarea,.bill-credit-box,.bill-credit-stats,.bill-credit-line,.bill-credit-totals')];
    return candidates.filter(node=>{
     const {x,right,width}=node.getBoundingClientRect();
     return width&&(x< -1||right>window.innerWidth+1||node.scrollWidth>node.clientWidth+2);
    }).map(node=>node.getAttribute('aria-label')||String(node.className));
   });
   await shot(label);
   assert.deepEqual(broken,[],label+' débordement horizontal');
  };
  await page.goto(preview.base,{waitUntil:'domcontentloaded'});
  await invoices.click();
  await button('Ouvrir '+data.title).click();
  await expect(payment.locator('.bill-payment-balance')).toContainText('1 700,00');
  await shot('01-facture');
  await create.click();
  await expect(total).toHaveAttribute('aria-pressed','true');
  await expect(editor.getByLabel('Date de l’avoir',{exact:true})).toHaveValue(today);
  await expect(save).toBeDisabled();
  await partial.click();
  const tentative='Remise accordée sur une journée d’accompagnement';
  await reason.fill(tentative);
  await expect(save).toBeDisabled();
  await fullLine.click();
  await expect(fullLine).toHaveAttribute('aria-pressed','true');
  await expect(amount).toHaveValue('1500,00');
  await amount.fill('1500,01');
  await expect(amount).toHaveAttribute('aria-invalid','true');
  await expect(save).toBeDisabled();
  await amount.fill('750,00');
  await expect(amount2).toHaveValue('');
  await expect(editor.locator('.bill-credit-totals dd')).toHaveText(['750,00 €','150,00 €','900,00 €']);
  await expect(save).toBeEnabled();
  await seePreview(tentative);
  await amount.blur();
  await page.mouse.move(1,1);
  await checkWidth(editor,'02-partiel-bureau');
  await page.evaluate(()=>CDITheme.set('dark'));
  for(const width of [390,320]){
   await page.setViewportSize({width,height:844});
   await checkWidth(editor,'03-partiel-mobile-'+width);
  }
  await page.setViewportSize(desktop);
  await page.evaluate(()=>CDITheme.set('light'));
  const firstDraft=await saveDraft();
  checkDraft(firstDraft,tentative,'75000','15000','90000');
  assert.deepEqual(firstDraft.totals.lines.map(line=>line.id),[data.lines[0].id]);
  await expect(finalize).toBeEnabled();
  assert.equal(await counter(),1);
  assert.equal((await get(id)).settlement.dueMinor,'170000');
  assert.equal((await ledger()).availableMinor,'270000');
  await button('Modifier l’avoir').click();
  await expect(partial).toHaveAttribute('aria-pressed','true');
  await expect(amount).toHaveValue('750,00');
  const reduction='Remise commerciale sur la première prestation';
  await reason.fill(reduction);
  const first=await saveDraft(firstDraft);
  assert.equal(first.id,firstDraft.id);
  assert.equal(first.version,firstDraft.version+1);
  checkDraft(first,reduction,'75000','15000','90000');
  await expect(finalize).toBeEnabled();
  await shot('04-brouillon');
  // Pause the final request after numbering to verify that an in-progress
  // credit reserves capacity without reducing what the customer owes.
  const reservations=[];
  await page.route('**/documents/*/finalize',async route=>{
   try{
    const before=(await get(id)).settlement;
    const pending=await ledger();
    reservations.push([before.dueMinor,pending.creditedMinor,pending.reservedMinor,pending.availableMinor]);
   }finally{await route.continue();}
  });
  const issueCredit=async(doc,retry=false)=>{
   if(retry)pdf.failOnceFor(doc.id);
   await finalize.click();
   let issued=await mutation(doc.id+'/finalize','POST',200,()=>button('Finaliser').click());
   if(retry){
    const failed=issued;
    assert.equal(failed.status,'issue_failed');
    assert.equal(failed.issuance.attempts,1);
    await expect(button('Reprendre')).toBeEnabled();
    await expect(button('Modifier l’avoir')).toHaveCount(0);
    await expect(finalize).toHaveCount(0);
    assert.equal((await get(id)).settlement.dueMinor,'80000');
    assert.equal((await ledger()).reservedMinor,'180000');
    await shot('07-reprise');
    issued=await mutation(doc.id+'/finalize','POST',200,()=>button('Reprendre').click());
    assert.equal(issued.issuance.number,failed.issuance.number);
    assert.equal(issued.issuance.id,failed.issuance.id);
    assert.equal(issued.issuance.attempts,2);
   }
   assert.equal(issued.status,'issued');
   assert.equal(issued.settlement,null);
   assert.equal(issued.id,doc.id);
   assert.notEqual(issued.issuance.number,original.issuance.number);
   assert.deepEqual(issued.data,doc.data);
   await expect(source).toBeEnabled();
   await expect(finalize).toHaveCount(0);
   for(const action of ['Créer un avoir','Modifier l’avoir','Rectifier la facture','Enregistrer un paiement','Enregistrer un remboursement','Générer le relevé','Dupliquer']){
    await expect(button(action)).toHaveCount(0);
   }
   await expect(payment).toHaveCount(0);
   const invalidPayment=await call('/'+issued.id+'/payments','POST',{...receipt,id:randomUUID(),documentVersion:issued.version},0);
   assert.equal(invalidPayment.status,409);
   const creditPDF=await file(doc.id),content=inspectPDF(creditPDF);
   assert.equal(content.title,'AVOIR '+issued.issuance.number);
   for(const term of ['Facture corrigée',original.issuance.number,today.split('-').reverse().join('/'),'Motif de l’avoir',doc.data.creditNote.reason,
    'DOSSIER-FICTIF-01','MONTANT DE L’AVOIR TTC',formatMinor(doc.totals.grossMinor)]){
     assert.ok(compact(content.text).includes(compact(term)),'Absent du PDF de l’avoir : '+term);
   }
   await seePreview(issued.issuance.number);
   return issued;
  };
  const partialCredit=await issueCredit(first);
  assert.deepEqual(reservations,[['170000','0','90000','180000']]);
  assert.equal(await counter(),2);
  await shot('05-avoir-partiel');
  await button('Statut du document').click();
  await expect(page.getByRole('menuitem',{name:'Envoyé',exact:true})).toBeVisible();
  await expect(page.getByRole('menuitem',{name:/régl|encaiss|payé/i})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await source.click();
  await expect(balance).toHaveText('800,00 €');
  await expect(payment).toContainText('Avoirs émis TTC');
  const adjusted=await get(id);
  assert.equal(adjusted.settlement.creditedMinor,'90000');
  assert.equal(adjusted.settlement.dueMinor,'80000');
  assert.equal(adjusted.settlement.state,'partial');
  await shot('06-facture-partielle');

  await create.click();
  await expect(total).toHaveAttribute('aria-pressed','true');
  await expect(editor.locator('.bill-credit-stats dd')).toHaveText(['2 700,00 €','900,00 €','0,00 €','1 800,00 €']);
  const cancel='Annulation du solde des deux prestations';
  await reason.fill(cancel);
  await expect(editor.locator('.bill-credit-totals dd')).toHaveText(['1 500,00 €','300,00 €','1 800,00 €']);
  await seePreview(cancel);
  await checkWidth(editor,'07-solde');
  const second=await saveDraft();
  checkDraft(second,cancel,'150000','30000','180000');
  assert.deepEqual(second.totals.lines.map(line=>line.netMinor),['75000','75000']);
  await expect(finalize).toBeEnabled();
  const remainingCredit=await issueCredit(second,true);
  assert.notEqual(remainingCredit.issuance.number,partialCredit.issuance.number);
  assert.deepEqual(reservations[1],['80000','90000','180000','0']);
  assert.deepEqual(reservations[2],reservations[1]);
  assert.equal(await counter(),3);
  await source.click();
  await expect(balance).toHaveText('1 000,00 €');
  await expect(payment).toContainText('Trop-perçu à rembourser');
  await expect(button('Enregistrer un paiement',payment)).toHaveCount(0);
  const closed=await ledger();
  assert.equal(closed.creditedMinor,'270000');
  assert.equal(closed.availableMinor,'0');
  assert.equal(closed.credits.length,2);
  assert.ok(closed.credits.every(c=>c.status==='issued'));
  const excess=await call('/'+id+'/credits','POST',{id:randomUUID(),reason:'Dépassement',issueDate:today,lines:[{id:data.lines[1].id,netMinor:'1'}]},original.version);
  assert.equal(excess.status,409);
  await expect(page.getByRole('region',{name:'Avoirs liés'})).toContainText('Aucun montant disponible pour un nouvel avoir.');
  await expect(create).toHaveCount(0);
  await shot('08-trop-percu');
  await button('Enregistrer un remboursement',payment).click();
  await expect(payment.getByLabel('Montant (€)',{exact:true})).toHaveValue('1000,00');
  const refunded=await mutation(id+'/payments','POST',201,()=>button('Enregistrer',payment).click());
  await expect(balance).toHaveText('0,00 €');
  assert.equal(refunded.settlement.state,'paid');
  assert.equal(refunded.settlement.creditedMinor,'270000');
  assert.equal(refunded.settlement.refundedMinor,'100000');
  assert.equal(refunded.settlement.overpaidMinor,'0');
  assert.equal(refunded.settlement.netPaidMinor,'0');
  assert.equal(refunded.settlement.dueMinor,'0');
  await shot('09-facture-soldee');
  for(const field of ['data','totals','status','version','issuance'])assert.deepEqual(refunded[field],original[field]);
  assert.ok((await file(id)).equals(sourcePDF),'Le PDF de la facture a changé');
  assert.equal(await counter(),3);

  await invoices.click();
  const table=page.locator('.bill-list-table');
  await expect(table).toHaveAttribute('data-kind','invoice');
  for(const credit of [partialCredit,remainingCredit]){
   const row=table.locator('tbody > tr').filter({hasText:credit.issuance.number});
   await expect(row).toHaveCount(1);
   await expect(row).toContainText('Avoir');
   await expect(row).not.toContainText('à encaisser');
   await expect(row).not.toContainText('Générer le relevé');
   const [download]=await Promise.all([page.waitForEvent('download'),button('Télécharger le PDF '+credit.issuance.number,row).click()]);
   assert.ok((await readFile(await download.path())).equals(await file(credit.id)));
  }
  await checkWidth(table,'10-liste');
  await page.setViewportSize({width:390,height:844});
  await checkWidth(table,'11-liste-mobile');
  await page.getByLabel('Filtrer par statut',{exact:true}).selectOption('credits');
  await expect(table.locator('tbody > tr')).toHaveCount(2);
  const firstRow=table.locator('tbody > tr').filter({hasText:partialCredit.issuance.number});
  await button('Ouvrir '+partialCredit.data.title,firstRow).click();
  await button('Résumé').click();
  await expect(source).toBeVisible();
  const panel=page.getByRole('region',{name:'Avoir',exact:true});
  await expect(panel).toContainText(reduction);
  await checkWidth(panel,'12-avoir-mobile');
  await source.click();
  const linked=page.getByRole('region',{name:'Avoirs liés'});
  await expect(linked).toContainText(partialCredit.issuance.number);
  await expect(linked).toContainText(remainingCredit.issuance.number);
  await checkWidth(linked,'13-facture-mobile');
  await linked.getByRole('button').filter({hasText:remainingCredit.issuance.number}).click();
  await expect(panel).toContainText(cancel);
  await expect(source).toBeEnabled();
  assert.deepEqual(errors,[]);
  assert.deepEqual(preview.requests.filter(r=>r.status>=400),[]);
  assert.equal(pdf.calls.filter(c=>c.path.endsWith('/generate-issued-pdf')&&c.status===200).length,3);
  assert.deepEqual(await page.evaluate(()=>window.qaNotifications),[]);

 }catch(error){
  if(page){
   await writeFile(join(out,'failure.txt'),await page.locator('body').innerText());
   await page.screenshot({path:join(out,'failure.png'),fullPage:true});
  }
  console.error({requests:preview?.requests.slice(-12),renderer:pdf.calls.slice(-6),errors});
  throw error;
 }finally{await browser?.close();await preview?.close();pdf.close();}
});
