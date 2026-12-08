/** Browser-only local reader regression. All files and services are synthetic; no external request is permitted. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {build} from 'esbuild';
import {zipSync,strToU8} from 'fflate';

const root=resolve(import.meta.dirname,'..');
const {chromium}=createRequire(process.env.PLAYWRIGHT_PACKAGE||resolve(root,'package.json'))('playwright/test');
const scope={project:'Projet Éole des îles',terms:['EOLE-26'],start:'2026-01-01',end:'2026-12-31',intervention:''};
const zipped=files=>Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name,value])=>[name,strToU8(value)])))).toString('base64');
const word=zipped({'word/document.xml':'<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>2026-03-02</w:t></w:r></w:p><w:p><w:r><w:t>EOLE-26 : compte rendu fictif relu et transmis.</w:t></w:r></w:p></w:body></w:document>'});
const partialWord=zipped({'word/document.xml':'<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>2026-03-02 EOLE-26 : travail fictif.</w:t></w:r></w:p></w:body></w:document>','word/header1.xml':'<header>Image non lue</header>'});
const excel=zipped({'xl/workbook.xml':'<workbook xmlns:r="urn:rels"><sheets><sheet name="Fictif" r:id="r1"/></sheets></workbook>','xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>','xl/worksheets/sheet1.xml':'<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>2026-04-03</t></is></c><c r="B1" t="inlineStr"><is><t>EOLE-26 : suivi fictif du partenariat termine.</t></is></c></row></sheetData></worksheet>'});

function textPDF(){
 const rows=['2026-05-04','EOLE-26 : reunion technique fictive tenue avec les partenaires.','Le compte rendu et le tableau de suivi ont ete relus et transmis.','Document de test local, aucune donnee de production.'];
 const stream=rows.map((row,index)=>`BT /F1 12 Tf 48 ${790-index*24} Td <${Buffer.from(row,'latin1').toString('hex')}> Tj ET`).join('\n');
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 let pdf='%PDF-1.4\n';const offsets=[];
 for(const [index,object]of objects.entries()){offsets.push(Buffer.byteLength(pdf));pdf+=`${index+1} 0 obj\n${object}\nendobj\n`;}
 const offset=Buffer.byteLength(pdf);pdf+=`xref\n0 6\n0000000000 65535 f \n${offsets.map(value=>String(value).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF`;
 return Buffer.from(pdf).toString('base64');
}

test('selected local files produce only dated matching bounded excerpts without upload or timestamp inference',{timeout:90000},async()=>{
 const bundle=await build({stdin:{contents:"import {loadReportFolder,reportFolderSources,searchReportFiles} from './platform/client/billing-report-local';Object.assign(window,{loadReportFolder,reportFolderSources,searchReportFiles});",resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'browser',format:'esm',logLevel:'silent'});
 const requests=[],external=[],posts=[];
 const server=createServer(async(request,response)=>{
  try{
   requests.push(request.url);if(request.method!=='GET')posts.push(request.url);
   if(request.url==='/'){response.writeHead(200,{'Content-Type':'text/html'});response.end('<!doctype html><meta charset="utf-8"><script type="module" src="/bundle.js"></script>');return;}
   if(request.url==='/bundle.js'){response.writeHead(200,{'Content-Type':'text/javascript'});response.end(bundle.outputFiles[0].contents);return;}
   const path=new URL(request.url,'http://fixture.invalid').pathname;
   if(path.startsWith('/marches/')&&!path.includes('..')){const bytes=await readFile(resolve(root,'.'+path));response.writeHead(200,{'Content-Type':['.mjs','.js'].includes(extname(path))?'text/javascript':'application/octet-stream'});response.end(bytes);return;}
   response.writeHead(404);response.end();
  }catch{response.writeHead(404);response.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:process.platform==='linux'?{executablePath:'/usr/bin/chromium'}:{channel:'msedge'});
  const page=await browser.newPage();
  await page.route('**/*',route=>{if(new URL(route.request().url()).origin!==origin){external.push(route.request().url());return route.abort();}return route.continue();});
  await page.goto(origin);await page.waitForFunction(()=>typeof window.searchReportFiles==='function');
  const result=await page.evaluate(async({scope,word,partialWord,excel,pdf})=>{
   const file=(name,text,modified=Date.parse('2026-03-02'))=>new File([text],name,{lastModified:modified});
   const binary=(name,base64)=>new File([Uint8Array.from(atob(base64),char=>char.charCodeAt(0))],name);
   const search=window.searchReportFiles;
   const named=await search([file('EOLE-26_2026-03-02.txt','Compte rendu fictif relu et transmis.')],scope);
   const body=await search([file('Compte-rendu.txt','2026-01-01\nEOLE-26 : reunion tenue.\n2027-01-01\nEOLE-26 : element hors periode.')],scope);
   const wrong=await search([file('Autre_2026-03-02.csv','CRF;coordination;dossier;C1N')],scope);
   const missing=await search([file('EOLE-26.txt','EOLE-26 : travail effectue mais sans date ecrite.')],scope);
   const ambiguous=await search([file('EOLE-26_2026-03-02_2026-03-05.txt','Travaux fictifs sans date propre.')],scope);
   const formats=await search([binary('Lecture.docx',word),binary('Lecture.xlsx',excel),binary('Lecture.pdf',pdf),file('EOLE-26_2026-06-02.csv','Action;suivi fictif realise')],scope);
   const duplicate=await search([file('EOLE-26_2026-03-02.txt','Texte fictif identique.'),file('EOLE-26_2026-03-02.txt','Texte fictif identique.')],scope);
   const long=await search([file('EOLE-26_2026-03-02.txt','Travaux fictifs realises. '.repeat(4000))],scope);
   const many=await search([file('EOLE-26.txt',Array.from({length:35},(_,i)=>'2026-03-'+String(i%28+1).padStart(2,'0')+'\nAction fictive '+i+' terminee.').join('\n'))],scope);
   const caught=async operation=>{try{await operation();return '';}catch(error){return error.name+': '+error.message;}};
   const overCount=await caught(()=>search(Array.from({length:16},(_,i)=>file('fictif-'+i+'.txt','Test')),scope));
   const overSize=await caught(()=>search([file('fictif.txt',new Uint8Array(5*1024*1024+1))],scope));
   const warnings=[];
   const incomplete=await search([new File(['broken'],'fictif.docx'),binary('lecture-partielle.docx',partialWord),file('EOLE-26_2026-03-02.txt','Travaux fictifs conserves.')],scope,undefined,message=>warnings.push(message));
   const controller=new AbortController();controller.abort();
   const aborted=await caught(()=>search([file('fictif.txt','Test')],scope,controller.signal));
   const active=new AbortController(),slow=file('EOLE-26.txt','unused');
   slow.text=()=>new Promise(resolve=>setTimeout(()=>{active.abort();resolve('2026-03-02\nEOLE-26 : texte tardif.');},10));
   const during=await caught(()=>search([slow],scope,active.signal));
   const progress=[],loadWarnings=[];let reads=0;
   const counted=(name,text)=>{const value=file(name,text);value.text=async()=>{reads++;return text;};return value;};
   const first=counted('EOLE-26_2026-03-02.txt','Dossier EOLE-26 fictif transmis.');
   const second=counted('BOREAL_2026-07-04.txt','Dossier BOREAL fictif finalise.');
   const documents=await window.loadReportFolder([first,new File(['broken'],'fictif.docx'),second,binary('lecture-partielle.docx',partialWord),file('ignore.png','unsupported')],{onProgress:(completed,total)=>progress.push([completed,total]),onWarning:message=>loadWarnings.push(message)});
   const readAfterLoad=reads;
   first.text=second.text=async()=>{throw new Error('Un fichier déjà lu ne doit pas être relu.');};
   const filtered=await window.reportFolderSources(documents,scope);
   const otherProject=await window.reportFolderSources(documents,{...scope,project:'BOREAL',terms:['BOREAL']});
   const otherDates=await window.reportFolderSources(documents,{...scope,start:'2027-01-01',end:'2027-12-31'});
   const repeated=await window.reportFolderSources(documents,scope);
   const filterAborted=await caught(()=>window.reportFolderSources(documents,scope,controller.signal));
   const badScope=await caught(()=>search([counted('EOLE-26.txt','Test')],{...scope,start:''}));
   const cancelLoad=new AbortController(),cancelProgress=[];let cancelReads=0;
   const cancelFile=file('EOLE-26.txt','Test');cancelFile.text=async()=>{cancelReads++;return '2026-03-02\nEOLE-26 : travail fictif.';};
   const loadAborted=await caught(()=>window.loadReportFolder([cancelFile,cancelFile],{signal:cancelLoad.signal,onProgress:(completed,total)=>{cancelProgress.push([completed,total]);if(completed===1)cancelLoad.abort();}}));
   const evidence={kind:'folder',reference:'EOLE-26'},scoped={...scope,otherTerms:['BOR-52']};
   const mixedDocs=[
    {name:'Compte rendu commun.txt',text:'Compte rendu du 24/10/2026\nProjet BOR-52\nCDInnov a animé la réunion.\nProjet EOLE-26\nCDInnov a participé au comité.'},
    {name:'Suivi.txt',text:'07/11/2026\nNous avons déposé la version révisée.'},
    {name:'Ancien relevé AMO.docx',text:'07/11/2026\nNous avons déposé le rapport.'},
    {name:'Autre.txt',text:'07/11/2026\nProjet BOR-52. Nous avons transmis le rapport.'},
    {name:'Sans date.txt',text:'Nous avons déposé la version révisée.'}
   ];
   const linked=await window.reportFolderSources(mixedDocs,scoped,undefined,evidence);
   return {linked,named,body,wrong,missing,ambiguous,formats,duplicate,long,many,overCount,overSize,incomplete,warnings,aborted,during,progress,loadWarnings,documents,readAfterLoad,reads,filtered,otherProject,otherDates,repeated,filterAborted,badScope,loadAborted,cancelReads,cancelProgress};
  },{scope,word,partialWord,excel,pdf:textPDF()});
  assert.deepEqual(result.linked.map(source=>source.date).sort(),['2026-10-24','2026-11-07']);
  assert.ok(result.linked.every(source=>source.projectEvidence?.kind==='folder'));
  assert.doesNotMatch(JSON.stringify(result.linked),/BOR-52|a animé|Ancien relevé|Autre.txt|Sans date/);
  assert.equal(result.named.length,1);assert.equal(result.named[0].date,'2026-03-02');
  assert.equal(result.body.length,1);assert.equal(result.body[0].date,'2026-01-01');assert.doesNotMatch(result.body[0].text,/hors periode/);
  assert.deepEqual(result.wrong,[]);assert.deepEqual(result.missing,[]);assert.deepEqual(result.ambiguous,[]);
  assert.equal(result.formats.length,4,'real PDF, DOCX, XLSX and CSV readers produce dated excerpts');
  assert.equal(result.duplicate.length,1);assert.ok(result.long.every(source=>source.text.length<=2000));assert.equal(result.many.length,30);
  assert.match(result.overCount,/15 fichiers/);assert.match(result.overSize,/5 Mo/);assert.equal(result.incomplete.length,1);assert.equal(result.warnings.length,2);assert.match(result.warnings.join(' '),/impossible/);assert.match(result.warnings.join(' '),/incomplète/);
  assert.match(result.aborted,/AbortError/);assert.match(result.during,/AbortError/);
  assert.deepEqual(result.progress,[[0,4],[1,4],[2,4],[3,4],[4,4]],'Progress advances only after actual per-file reads, including failed/skipped documents');
  assert.equal(result.loadWarnings.length,2);assert.equal(result.documents.length,2);assert.equal(result.readAfterLoad,2);assert.equal(result.reads,2);
  assert.ok(result.documents.every(document=>Object.keys(document).sort().join()==='name,text'),'Prepared folder memory carries only name and extracted text');
  assert.equal(result.filtered.length,1);assert.equal(result.otherProject.length,1);assert.equal(result.otherProject[0].title,'BOREAL_2026-07-04.txt');assert.deepEqual(result.otherDates,[]);assert.deepEqual(result.repeated,result.filtered);
  assert.match(result.filterAborted,/AbortError/);assert.match(result.badScope,/date/);assert.match(result.loadAborted,/AbortError/);assert.equal(result.cancelReads,1);assert.deepEqual(result.cancelProgress,[[0,2],[1,2]]);
  assert.ok(result.named.every(source=>source.kind==='file'&&/^file:[a-f0-9]{64}$/.test(source.id)));
  assert.deepEqual(external,[]);assert.deepEqual(posts,[]);assert.ok(requests.includes('/marches/reader.mjs'));
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
