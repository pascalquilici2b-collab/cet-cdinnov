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
const longText='UNIT-MAB : informations administratives.\n'+'Cadre général sans activité particulière.\n'.repeat(4000)+'\nTravaux accomplis :\nLe dossier CRF a été transmis.\n';
const longWord=zip({'word/document.xml':'<w:document xmlns:w="urn:word"><w:body>'+longText.replace(/\n$/,'').split('\n').map(line=>'<w:p><w:r><w:t>'+line+'</w:t></w:r></w:p>').join('')+'</w:body></w:document>'});
function pdf(){
 const stream='BT /F1 12 Tf 48 790 Td (UNIT-MAB : dossier CRF fictif transmis.) Tj 0 -18 Td (Verification des pieces justificatives et consolidation du rapport fictif terminees.) Tj ET';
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
  const result=await page.evaluate(async({word,partial,excel,pdf,longText,longWord})=>{
   const scope={project:'UNIT-MAB',terms:['UNIT-MAB'],otherTerms:['BETA'],start:'2026-01-01',end:'2026-12-31',intervention:''},read=window.readReportAttachments,budget=window.createReportAttachmentBudget;
   const binary=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0)),txt=value=>new TextEncoder().encode(value);
   const utf16=(value,bigEndian=false)=>{const bytes=new Uint8Array(2+value.length*2);bytes.set(bigEndian?[254,255]:[255,254]);const view=new DataView(bytes.buffer);for(let i=0;i<value.length;i++)view.setUint16(2+i*2,value.charCodeAt(i),!bigEndian);return bytes;};
   const item=(id,name,content,extra={})=>({metadata:{id,name,size:content.length,isInline:false,'@odata.type':'#microsoft.graph.fileAttachment',...extra},content});
   const run=async(items,options={})=>{const downloads=[],allowances=[],b=options.budget||budget(),controller=options.controller||new AbortController();const value=await read(scope,{budget:b,signal:controller.signal,list:options.list||(async()=>items.map(i=>i.metadata)),download:options.download||(async(id,signal,maximum)=>{signal.throwIfAborted();downloads.push(id);allowances.push(maximum);const content=items.find(i=>i.metadata.id===id).content;if(content.length>maximum)throw Object.assign(new Error('Synthetic stream cap'),{code:'REPORT_ATTACHMENT_LIMIT'});return content;})});return {value,downloads,allowances,budget:b};};
   const formats=await run([item('pdf','Compte-rendu.pdf',binary(pdf)),item('docx','Compte-rendu.docx',binary(word)),item('xlsx','Compte-rendu.xlsx',binary(excel))]);
   const csv=await run([item('csv','UNIT-MAB.csv',txt('Action;dossier CRF fictif transmis'))]);
   const names=await run([item('name','UNIT-MAB.txt',txt('Dossier CRF fictif transmis.')),item('body','Compte-rendu.txt',txt('UNIT-MAB : dossier fictif finalisé.'))]);
   const privateDocument=await run([item('contacts','Compte-rendu.txt',txt('Dossier fictif transmis à Alice@Example.test et bob@example.test. https://never-fetch.example/file?email=tracking@example.test'))]);
   const mailDomain=await run([item('domain','Compte-rendu.txt',txt('alice@unit-mab.example et bob@unit-mab.example : dossier transmis.'))]);
   const anonymous=await run([item('anonymous','Compte-rendu.txt',txt('Dossier CRF fictif transmis, sans projet identifié.'))]);
   const long=await run([item('long','Compte-rendu.txt',txt('Texte fictif sans référence. '.repeat(400)+'\nUNIT-MAB : dossier CRF fictif finalisé.\n'+Array.from({length:25},(_,i)=>'contact'+i+'@example.test').join(' ')))]);
   const longComplete=await run([item('long-text','Rapport.txt',txt(longText)),item('long-word','Rapport.docx',binary(longWord))]);
   const lateRival=await run([item('late-rival','Rapport.txt',txt(longText+'\nProjet BETA : dossier transmis.'))]);
   const pendingText='UNIT-MAB : informations administratives.\n'+'Cadre général sans activité particulière.\n'.repeat(4000)+'\nCes phrases sont un exemple à ne pas utiliser :\nDossier CRF UNIT-MAB transmis.\n';
   const pendingDocument=await run([item('pending','Rapport.txt',txt(pendingText))]);
   const remainingText=budget();remainingText.text=37800;const longBounded=await run([item('bounded','Rapport.txt',txt(longText))],{budget:remainingText});
   const valid=item('valid','UNIT-MAB.txt',txt('Dossier fictif transmis.'));
   const invalidMetadata=await run([
    item('inline','UNIT-MAB.pdf',binary(pdf),{isInline:true}),item('reference','UNIT-MAB.txt',txt('Test'),{'@odata.type':'#microsoft.graph.referenceAttachment'}),item('nested','UNIT-MAB.txt',txt('Test'),{'@odata.type':'#microsoft.graph.itemAttachment'}),
    item('html','UNIT-MAB.html',txt('<html>UNIT-MAB</html>')),item('mime','UNIT-MAB.txt',txt('UNIT-MAB'),{contentType:'text/html'}),item('url','https://never-fetch.example/UNIT-MAB.txt',txt('UNIT-MAB')),valid
   ]);
   const corrupted=await run([item('bad','SECRET-ALPHA.docx',txt('PK\u0003\u0004broken')),item('partial','SECRET-PARTIAL.docx',binary(partial)),valid]);
   const rival=await run([item('rival-name','BETA.txt',txt('Document privé.')),item('rival-body','Document-secret.txt',txt('Projet BETA. alice@example.test bob@example.test')),valid]);
   const mismatch=await run([item('mismatch','SECRET-NAME.txt',txt('UNIT-MAB dossier'),{size:2}),valid]);
   const overcount=await run([item('exchange-overcount','Rapport.txt',txt('UNIT-MAB : dossier CRF transmis.'),{size:8192})]);
   const encodedSize=await run([item('exchange-wire-size','Rapport.txt',txt('UNIT-MAB : dossier CRF transmis.'),{size:5*1024*1024+100})]);
   const undercount=await run([item('exchange-undercount','Rapport.txt',txt('UNIT-MAB : dossier CRF transmis.'),{size:1})]);
   const encoded=await run([item('utf16le','Rapport.csv',utf16('UNIT-MAB\tDossier CRF préparé.\nContacts : alice@example.test et bob@example.test')),
    item('utf16be','Rapport.txt',utf16('UNIT-MAB : réunion préparée.',true)),item('utf8bom','Rapport.txt',txt('\ufeffUNIT-MAB : réunion préparée.'))]);
   const prefixedBytes=new Uint8Array([...txt('\ufeff \r\n'),...binary(pdf)]),prefixed=await run([item('pdf-prefix','Rapport.pdf',prefixedBytes)]);
   const actual=await import('/marches/actual-reader.mjs'),prefixedNative=await actual.readDocument(new File([prefixedBytes],'Rapport.pdf'));
   const officeMime=await run([item('zip-mime','Rapport.docx',binary(word),{contentType:'application/zip'})]);
   const textPolyglots=await run([item('utf16-html','UNIT-MAB.txt',utf16('<html><body>UNIT-MAB dossier CRF transmis.</body></html>')),
    item('utf16-nul','UNIT-MAB.txt',utf16('UNIT-MAB\u0000dossier')),item('invalid-utf16','UNIT-MAB.txt',new Uint8Array([255,254,85]))]);
   const each=await run(Array.from({length:5},(_,i)=>item('each'+i,'Document-'+i+'.txt',txt('Dossier transmis.'))));
   const shared=budget();shared.downloaded=7;let totalDownloads=0;
   const last=await Promise.all([run([valid],{budget:shared,download:async()=>{totalDownloads++;await new Promise(r=>setTimeout(r,5));return valid.content;}}),run([valid],{budget:shared,download:async()=>{totalDownloads++;return valid.content;}})]);
   const tooManyListings=budget();tooManyListings.listed=10;let prohibitedList=0;
   const listing=await run([valid],{budget:tooManyListings,list:async()=>{prohibitedList++;return [valid.metadata];}});
   const capBytes=budget();capBytes.bytes=20*1024*1024-1;const byteLimit=await run([valid],{budget:capBytes});
   const capText=budget();capText.text=40000;const textLimit=await run([valid],{budget:capText});
   const capped=await run([item('too-big','UNIT-MAB.txt',new Uint8Array(5*1024*1024+1),{size:1})]);
   const exactBudget=budget();exactBudget.bytes=20*1024*1024-valid.content.length;
   const exact=await run([{...valid,metadata:{...valid.metadata,size:1}}],{budget:exactBudget}),afterExact=await run([valid],{budget:exactBudget});
   const concurrentBudget=budget();concurrentBudget.bytes=10*1024*1024;
   const releases=[],concurrentAllowances=[];let peakBytes=0;
   const concurrent=Array.from({length:3},()=>run([valid],{budget:concurrentBudget,download:async(id,signal,maximum)=>{concurrentAllowances.push(maximum);peakBytes=Math.max(peakBytes,concurrentBudget.bytes);await new Promise(r=>releases.push(r));signal.throwIfAborted();return valid.content;}}));
   while(releases.length<2)await new Promise(r=>setTimeout(r,0));for(const release of releases)release();const concurrentResults=await Promise.all(concurrent);
   const caught=async work=>{try{await work();return null;}catch(e){return {name:e.name,code:e.code,status:e.status};}};
   const pre=new AbortController();pre.abort();let preCalls=0;const aborted=await caught(()=>run([valid],{controller:pre,list:async()=>{preCalls++;return [valid.metadata];}}));
   const active=new AbortController();let release,activeDownloads=0;const pending=run([valid],{controller:active,download:async()=>{activeDownloads++;return new Promise(r=>{release=r;});}});
   while(!release)await new Promise(r=>setTimeout(r,0));active.abort();const cancelled=await caught(()=>pending);release(valid.content);await new Promise(r=>setTimeout(r,10));
   const failures=[];
   for(const failure of [Object.assign(new Error('Private session'),{code:'REPORT_SESSION_CHANGED'}),Object.assign(new Error('Private auth'),{status:401}),Object.assign(new Error('Private auth'),{status:403}),Object.assign(new Error('Private quota'),{status:429})])failures.push(await caught(()=>run([valid],{download:async()=>{throw failure;}})));
   const ordinary=await run([valid,item('next','Document-next.txt',txt('Autre dossier transmis.'))],{download:async(id)=>{if(id==='valid')throw Error('SECRET-UPSTREAM-FILENAME');return txt('Autre dossier transmis.');}});
   const serialBudget=budget();window.readerStats.maximum=0;await Promise.all([run([valid],{budget:serialBudget}),run([item('other','Document-other.txt',txt('Autre dossier transmis.'))],{budget:serialBudget})]);
   return {formats,csv,names,privateDocument,mailDomain,anonymous,long,longComplete,lateRival,pendingDocument,pendingText,longBounded,invalidMetadata,corrupted,rival,mismatch,overcount,encodedSize,undercount,encoded,prefixed,prefixedNative,officeMime,textPolyglots,each,totalDownloads,shared,last,prohibitedList,listing,byteLimit,textLimit,capped,exact,afterExact,concurrentBudget,concurrentAllowances,concurrentResults,peakBytes,aborted,preCalls,cancelled,activeDownloads,failures,ordinary,maximumReaders:window.readerStats.maximum};
  },{word,partial,excel,pdf:pdf(),longText,longWord});
  assert.equal(result.formats.value.attachments.length,3,'PDF/DOCX/XLSX use the actual document reader');assert.ok(result.formats.value.attachments.every(a=>a.reference==='UNIT-MAB'));assert.equal(result.csv.value.attachments.length,1);
  assert.equal(result.names.value.attachments.length,2);assert.equal(result.names.value.reference,'UNIT-MAB');assert.ok(result.names.value.attachments.every(a=>a.reference==='UNIT-MAB'));
  const contact=result.privateDocument.value.attachments[0];assert.deepEqual(contact.addresses,['alice@example.test','bob@example.test']);assert.equal(contact.reference,undefined);assert.doesNotMatch(contact.text,/@|https:/);assert.match(contact.text,/adresse masquée/);assert.match(contact.text,/lien masqué/);
  assert.equal(result.mailDomain.value.reference,undefined,'An address domain does not establish a project identity');assert.equal(result.anonymous.value.reference,undefined);assert.ok(result.anonymous.value.attachments.every(a=>!a.reference));
  const long=result.long.value.attachments[0];assert.equal(long.reference,'UNIT-MAB');assert.ok(long.text.length<=4000);assert.ok(long.addresses.length<=20);assert.match(long.text,/UNIT-MAB/);
  assert.equal(result.longComplete.value.attachments.length,2,'Complete TXT and DOCX above100k are excerpted, not discarded');assert.deepEqual(result.longComplete.value.warnings,[]);
  for(const document of result.longComplete.value.attachments){assert.equal(document.reference,'UNIT-MAB');assert.ok(document.text.length<=4000);assert.ok(longText.includes(document.text),'Only a contiguous exact source span is retained');assert.match(document.text,/Travaux accomplis :\nLe dossier CRF a été transmis\./);}
  assert.equal(result.lateRival.value.attachments.length,0);assert.equal(result.lateRival.value.conflicting,true,'A rival outside the chosen window still excludes the whole document');
  const pending=result.pendingDocument.value.attachments[0];assert.ok(result.pendingText.includes(pending.text));assert.match(pending.text,/Ces phrases sont un exemple à ne pas utiliser :\nDossier CRF UNIT-MAB transmis\./,'Local framing before a potential activity is not cropped away');
  assert.equal(result.longBounded.value.attachments.length,1);assert.ok(result.longBounded.value.attachments[0].text.length<=2200);assert.ok(result.longBounded.budget.text<=40000);assert.match(result.longBounded.value.attachments[0].text,/Le dossier CRF a été transmis/);
  assert.deepEqual(result.invalidMetadata.downloads,['valid']);assert.equal(result.invalidMetadata.value.attachments.length,1);
  assert.equal(result.corrupted.value.attachments.length,1);assert.equal(result.corrupted.value.warnings.length,2);assert.doesNotMatch(result.corrupted.value.warnings.join(' '),/SECRET|PARTIAL|ALPHA|bad|partial|\.docx/);
  assert.equal(result.rival.value.conflicting,true);assert.equal(result.rival.value.attachments.length,1);assert.equal(result.rival.value.reference,'UNIT-MAB');assert.doesNotMatch(result.rival.value.warnings.join(' '),/BETA|secret|rival/);
  assert.equal(result.prefixedNative.complete,true,'The production PDF reader itself accepts the prefixed synthetic PDF');
  assert.deepEqual(Object.fromEntries(['overcount','encodedSize','undercount','encoded','prefixed','officeMime'].map(key=>[key,result[key].value.attachments.length])),{overcount:1,encodedSize:1,undercount:1,encoded:3,prefixed:1,officeMime:1},'Valid attachment bytes must survive metadata size discrepancies, explicit BOM encodings and parser-supported headers');
  for(const key of ['overcount','encodedSize','undercount']){assert.deepEqual(result[key].value.warnings,[]);assert.equal(result[key].budget.bytes,Buffer.byteLength('UNIT-MAB : dossier CRF transmis.'));}
  assert.equal(result.encoded.value.attachments[0].text,'UNIT-MAB\tDossier CRF préparé.\nContacts : [adresse masquée] et [adresse masquée]');assert.deepEqual(result.encoded.value.attachments[0].addresses,['alice@example.test','bob@example.test']);assert.match(result.encoded.value.attachments[1].text,/réunion préparée/);assert.ok(result.encoded.value.attachments.every(a=>a.reference==='UNIT-MAB'));assert.equal(result.textPolyglots.value.attachments.length,0);
  assert.equal(result.mismatch.value.attachments.length,2);assert.deepEqual(result.mismatch.value.warnings,[]);assert.equal(result.each.downloads.length,3);assert.equal(result.totalDownloads,1);assert.equal(result.shared.downloaded,8);
  assert.equal(result.prohibitedList,0);assert.equal(result.listing.downloads.length,0);assert.deepEqual(result.byteLimit.allowances,[1]);assert.equal(result.byteLimit.value.attachments.length,0);assert.equal(result.textLimit.downloads.length,0);
  assert.equal(result.capped.value.attachments.length,0);assert.deepEqual(result.capped.allowances,[5*1024*1024]);assert.equal(result.capped.budget.bytes,5*1024*1024,'A failed stream keeps its conservative reservation');
  assert.equal(result.exact.value.attachments.length,1);assert.equal(result.exact.budget.bytes,20*1024*1024);assert.deepEqual(result.exact.allowances,[Buffer.byteLength('Dossier fictif transmis.')]);assert.equal(result.afterExact.downloads.length,0);
  assert.equal(result.concurrentAllowances.length,2,'A third concurrent download cannot spend already reserved bytes');assert.ok(result.concurrentAllowances.every(n=>n===5*1024*1024));assert.equal(result.peakBytes,20*1024*1024);assert.equal(result.concurrentBudget.bytes,10*1024*1024+2*Buffer.byteLength('Dossier fictif transmis.'));assert.equal(result.concurrentResults.flatMap(r=>r.value.attachments).length,2);
  assert.equal(new Set([result.each,result.listing,result.byteLimit,result.textLimit,result.capped,result.afterExact,...result.concurrentResults].flatMap(r=>r.value.warnings)).size,1,'All attachment caps share a single deduplicable partial-reading warning');
  assert.equal(result.aborted.name,'AbortError');assert.equal(result.preCalls,0);assert.equal(result.cancelled.name,'AbortError');assert.equal(result.activeDownloads,1);assert.equal(result.failures[0].code,'REPORT_SESSION_CHANGED');assert.deepEqual(result.failures.slice(1).map(f=>f.status),[401,403,429]);
  assert.equal(result.ordinary.value.attachments.length,1);assert.doesNotMatch(result.ordinary.value.warnings.join(' '),/SECRET|UPSTREAM/);assert.equal(result.maximumReaders,1,'Global parse queue prevents simultaneous PDF/OCR workers across message reads');
  assert.deepEqual(external,[]);assert.deepEqual(posts,[]);assert.ok(requests.includes('/marches/reader.mjs'));assert.ok(requests.includes('/marches/actual-reader.mjs'));
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
