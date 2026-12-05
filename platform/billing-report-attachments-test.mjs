/** Real browser document readers and injected synthetic Graph bytes, no external traffic. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {zipSync,strToU8} from 'fflate';

const root=resolve(import.meta.dirname,'..');
const {chromium}=createRequire(process.env.PLAYWRIGHT_PACKAGE||resolve(root,'package.json'))('playwright/test');
const zip=files=>Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name,value])=>[name,strToU8(value)])))).toString('base64');
const word=zip({'word/document.xml':'<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>UNIT-MAB : dossier CRF fictif transmis.</w:t></w:r></w:p></w:body></w:document>','word/_rels/document.xml.rels':'<Relationships><Relationship Target="https://never-fetch.example/private" TargetMode="External"/></Relationships>'});
const partial=zip({'word/document.xml':'<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>UNIT-MAB : travail fictif.</w:t></w:r></w:p></w:body></w:document>','word/header1.xml':'<header>Missing textual evidence</header>'});
const excel=zip({'xl/workbook.xml':'<workbook xmlns:r="urn:rels"><sheets><sheet name="Fictif" r:id="r1"/></sheets></workbook>','xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>','xl/worksheets/sheet1.xml':'<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>UNIT-MAB : suivi fictif finalise.</t></is></c></row></sheetData></worksheet>'});
function pdf(){
 const stream='BT /F1 12 Tf 48 790 Td (UNIT-MAB : dossier CRF fictif transmis.) Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 let text='%PDF-1.4\n';const offsets=[];for(const [i,obj]of objects.entries()){offsets.push(Buffer.byteLength(text));text+=`${i+1} 0 obj\n${obj}\nendobj\n`;}
 const offset=Buffer.byteLength(text);text+=`xref\n0 6\n0000000000 65535 f \n${offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF`;return Buffer.from(text).toString('base64');
}

test('Outlook attachments stay local, bounded, inert and cancellation/session aware',{timeout:120000},async()=>{
 const bundle=await build({stdin:{contents:"import {readReportAttachments,createReportAttachmentBudget,REPORT_ATTACHMENT_LIMITS} from './platform/client/billing-report-attachments';Object.assign(window,{readReportAttachments,createReportAttachmentBudget,REPORT_ATTACHMENT_LIMITS});",resolveDir:root,loader:'ts'},bundle:true,format:'esm',platform:'browser',write:false});
 const requests=[],external=[],posts=[];
 const server=createServer(async(req,res)=>{
  try{
   requests.push(req.url);if(req.method!=='GET')posts.push(req.url);
   if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><meta charset="utf-8"><script type="module" src="/bundle.js"></script>');return;}
   if(req.url==='/bundle.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents);return;}
   if(req.url==='/marches/reader.mjs'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end("import {readDocument as actual} from '/marches/actual-reader.mjs';window.readerStats={active:0,maximum:0};export async function readDocument(...args){window.readerStats.active++;window.readerStats.maximum=Math.max(window.readerStats.maximum,window.readerStats.active);try{await new Promise(r=>setTimeout(r,5));return await actual(...args);}finally{window.readerStats.active--;}}");return;}
   const path=new URL(req.url,'http://fixture.invalid').pathname;
   if(path.startsWith('/marches/')&&!path.includes('..')){const file=path==='/marches/actual-reader.mjs'?'marches/reader.mjs':'.'+path;res.writeHead(200,{'Content-Type':['.mjs','.js'].includes(extname(file))?'text/javascript':'application/octet-stream'});res.end(await readFile(resolve(root,file)));return;}
   res.writeHead(404);res.end();
  }catch{res.writeHead(404);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true});const page=await browser.newPage();
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():(external.push(route.request().url()),route.abort()));
  await page.goto(origin);await page.waitForFunction(()=>typeof window.readReportAttachments==='function');
  const result=await page.evaluate(async({word,partial,excel,pdf})=>{
   const scope={project:'UNIT-MAB',terms:['UNIT-MAB'],otherTerms:['BETA'],start:'2026-01-01',end:'2026-12-31',intervention:''},read=window.readReportAttachments,budget=window.createReportAttachmentBudget;
   const binary=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0)),txt=value=>new TextEncoder().encode(value);
   const item=(id,name,content,extra={})=>({metadata:{id,name,size:content.length,isInline:false,'@odata.type':'#microsoft.graph.fileAttachment',...extra},content});
   const run=async(items,options={})=>{const downloads=[],b=options.budget||budget(),controller=options.controller||new AbortController();const value=await read(scope,{budget:b,signal:controller.signal,list:options.list||(async()=>items.map(i=>i.metadata)),download:options.download||(async(id,signal)=>{signal.throwIfAborted();downloads.push(id);return items.find(i=>i.metadata.id===id).content;})});return {value,downloads,budget:b};};
   const formats=await run([item('pdf','Compte-rendu.pdf',binary(pdf)),item('docx','Compte-rendu.docx',binary(word)),item('xlsx','Compte-rendu.xlsx',binary(excel))]);
   const csv=await run([item('csv','UNIT-MAB.csv',txt('Action;dossier CRF fictif transmis'))]);
   const names=await run([item('name','UNIT-MAB.txt',txt('Dossier CRF fictif transmis.')),item('body','Compte-rendu.txt',txt('UNIT-MAB : dossier fictif finalisé.'))]);
   const privateDocument=await run([item('contacts','Compte-rendu.txt',txt('Dossier fictif transmis à Alice@Example.test et bob@example.test. https://never-fetch.example/file?email=tracking@example.test'))]);
   const mailDomain=await run([item('domain','Compte-rendu.txt',txt('alice@unit-mab.example et bob@unit-mab.example : dossier transmis.'))]);
   const anonymous=await run([item('anonymous','Compte-rendu.txt',txt('Dossier CRF fictif transmis, sans projet identifié.'))]);
   const long=await run([item('long','Compte-rendu.txt',txt('Texte fictif sans référence. '.repeat(400)+'\nUNIT-MAB : dossier CRF fictif finalisé.\n'+Array.from({length:25},(_,i)=>'contact'+i+'@example.test').join(' ')))]);
   const valid=item('valid','UNIT-MAB.txt',txt('Dossier fictif transmis.'));
   const invalidMetadata=await run([
    item('inline','UNIT-MAB.pdf',binary(pdf),{isInline:true}),item('reference','UNIT-MAB.txt',txt('Test'),{'@odata.type':'#microsoft.graph.referenceAttachment'}),item('nested','UNIT-MAB.txt',txt('Test'),{'@odata.type':'#microsoft.graph.itemAttachment'}),
    item('html','UNIT-MAB.html',txt('<html>UNIT-MAB</html>')),item('mime','UNIT-MAB.txt',txt('UNIT-MAB'),{contentType:'text/html'}),item('url','https://never-fetch.example/UNIT-MAB.txt',txt('UNIT-MAB')),item('large','UNIT-MAB.txt',txt('Small'),{size:5*1024*1024+1}),valid
   ]);
   const corrupted=await run([item('bad','SECRET-ALPHA.docx',txt('PK\u0003\u0004broken')),item('partial','SECRET-PARTIAL.docx',binary(partial)),valid]);
   const rival=await run([item('rival-name','BETA.txt',txt('Document privé.')),item('rival-body','Document-secret.txt',txt('Projet BETA. alice@example.test bob@example.test')),valid]);
   const mismatch=await run([item('mismatch','SECRET-NAME.txt',txt('UNIT-MAB dossier'),{size:2}),valid]);
   const each=await run(Array.from({length:5},(_,i)=>item('each'+i,'Document-'+i+'.txt',txt('Dossier transmis.'))));
   const shared=budget();shared.downloaded=7;let totalDownloads=0;
   const last=await Promise.all([run([valid],{budget:shared,download:async()=>{totalDownloads++;await new Promise(r=>setTimeout(r,5));return valid.content;}}),run([valid],{budget:shared,download:async()=>{totalDownloads++;return valid.content;}})]);
   const tooManyListings=budget();tooManyListings.listed=10;let prohibitedList=0;
   const listing=await run([valid],{budget:tooManyListings,list:async()=>{prohibitedList++;return [valid.metadata];}});
   const capBytes=budget();capBytes.bytes=20*1024*1024-1;const byteLimit=await run([valid],{budget:capBytes});
   const capText=budget();capText.text=40000;const textLimit=await run([valid],{budget:capText});
   const caught=async work=>{try{await work();return null;}catch(e){return {name:e.name,code:e.code,status:e.status};}};
   const pre=new AbortController();pre.abort();let preCalls=0;const aborted=await caught(()=>run([valid],{controller:pre,list:async()=>{preCalls++;return [valid.metadata];}}));
   const active=new AbortController();let release,activeDownloads=0;const pending=run([valid],{controller:active,download:async()=>{activeDownloads++;return new Promise(r=>{release=r;});}});
   while(!release)await new Promise(r=>setTimeout(r,0));active.abort();const cancelled=await caught(()=>pending);release(valid.content);await new Promise(r=>setTimeout(r,10));
   const failures=[];
   for(const failure of [Object.assign(new Error('Private session'),{code:'REPORT_SESSION_CHANGED'}),Object.assign(new Error('Private auth'),{status:401}),Object.assign(new Error('Private auth'),{status:403}),Object.assign(new Error('Private quota'),{status:429})])failures.push(await caught(()=>run([valid],{download:async()=>{throw failure;}})));
   const ordinary=await run([valid,item('next','Document-next.txt',txt('Autre dossier transmis.'))],{download:async(id)=>{if(id==='valid')throw Error('SECRET-UPSTREAM-FILENAME');return txt('Autre dossier transmis.');}});
   const serialBudget=budget();window.readerStats.maximum=0;await Promise.all([run([valid],{budget:serialBudget}),run([item('other','Document-other.txt',txt('Autre dossier transmis.'))],{budget:serialBudget})]);
   return {formats,csv,names,privateDocument,mailDomain,anonymous,long,invalidMetadata,corrupted,rival,mismatch,each,totalDownloads,shared,last,prohibitedList,listing,byteLimit,textLimit,aborted,preCalls,cancelled,activeDownloads,failures,ordinary,maximumReaders:window.readerStats.maximum};
  },{word,partial,excel,pdf:pdf()});
  assert.equal(result.formats.value.attachments.length,3,'PDF/DOCX/XLSX use the actual document reader');assert.ok(result.formats.value.attachments.every(a=>a.reference==='UNIT-MAB'));assert.equal(result.csv.value.attachments.length,1);
  assert.equal(result.names.value.attachments.length,2);assert.equal(result.names.value.reference,'UNIT-MAB');assert.ok(result.names.value.attachments.every(a=>a.reference==='UNIT-MAB'));
  const contact=result.privateDocument.value.attachments[0];assert.deepEqual(contact.addresses,['alice@example.test','bob@example.test']);assert.equal(contact.reference,undefined);assert.doesNotMatch(contact.text,/@|https:/);assert.match(contact.text,/adresse masquée/);assert.match(contact.text,/lien masqué/);
  assert.equal(result.mailDomain.value.reference,undefined,'An address domain does not establish a project identity');assert.equal(result.anonymous.value.reference,undefined);assert.ok(result.anonymous.value.attachments.every(a=>!a.reference));
  const long=result.long.value.attachments[0];assert.equal(long.reference,'UNIT-MAB');assert.ok(long.text.length<=4000);assert.ok(long.addresses.length<=20);assert.match(long.text,/UNIT-MAB/);
  assert.deepEqual(result.invalidMetadata.downloads,['valid']);assert.equal(result.invalidMetadata.value.attachments.length,1);
  assert.equal(result.corrupted.value.attachments.length,1);assert.equal(result.corrupted.value.warnings.length,2);assert.doesNotMatch(result.corrupted.value.warnings.join(' '),/SECRET|PARTIAL|ALPHA|bad|partial|\.docx/);
  assert.equal(result.rival.value.conflicting,true);assert.equal(result.rival.value.attachments.length,1);assert.equal(result.rival.value.reference,'UNIT-MAB');assert.doesNotMatch(result.rival.value.warnings.join(' '),/BETA|secret|rival/);
  assert.equal(result.mismatch.value.attachments.length,1);assert.doesNotMatch(result.mismatch.value.warnings.join(' '),/SECRET|mismatch/);assert.equal(result.each.downloads.length,3);assert.equal(result.totalDownloads,1);assert.equal(result.shared.downloaded,8);
  assert.equal(result.prohibitedList,0);assert.equal(result.listing.downloads.length,0);assert.equal(result.byteLimit.downloads.length,0);assert.equal(result.textLimit.downloads.length,0);
  assert.equal(result.aborted.name,'AbortError');assert.equal(result.preCalls,0);assert.equal(result.cancelled.name,'AbortError');assert.equal(result.activeDownloads,1);assert.equal(result.failures[0].code,'REPORT_SESSION_CHANGED');assert.deepEqual(result.failures.slice(1).map(f=>f.status),[401,403,429]);
  assert.equal(result.ordinary.value.attachments.length,1);assert.doesNotMatch(result.ordinary.value.warnings.join(' '),/SECRET|UPSTREAM/);assert.equal(result.maximumReaders,1,'Global parse queue prevents simultaneous PDF/OCR workers across message reads');
  assert.deepEqual(external,[]);assert.deepEqual(posts,[]);assert.ok(requests.includes('/marches/reader.mjs'));assert.ok(requests.includes('/marches/actual-reader.mjs'));
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
