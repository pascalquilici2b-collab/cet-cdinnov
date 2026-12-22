import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import {zipSync,strToU8} from 'fflate';
import {jsPDF} from 'jspdf';

const root=resolve(import.meta.dirname,'..');
const {chromium}=createRequire(process.env.PLAYWRIGHT_PACKAGE||resolve(root,'package.json'))('playwright');
const word=(parts)=>Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([name,value])=>[name,strToU8(value)])))).toString('base64');
const body='<w:p><w:r><w:t>Le 3 juin 2026, CDInnov a transmis le rapport.</w:t></w:r></w:p>';
function wordWithLetterhead(extraBody='',extraParts={}){
 return word({
  'word/document.xml':'<w:document xmlns:w="urn:word"><w:body>'+body+extraBody+'</w:body></w:document>',
  'word/header1.xml':'<w:hdr xmlns:w="urn:word"><w:p><w:r><w:drawing/></w:r><w:r><w:t>Projet FICTIF</w:t></w:r></w:p></w:hdr>',
  'word/footer1.xml':'<w:ftr xmlns:w="urn:word"><w:p><w:r><w:t>Coordination synthétique</w:t></w:r></w:p></w:ftr>',
  'word/media/image1.png':'illustration fictive',
  'word/endnotes.xml':'<w:endnotes xmlns:w="urn:word"/>',
  ...extraParts,
 });
}

test('la recherche documentaire lit le texte du papier à en-tête et borne les pages à reconnaître',{timeout:45000},async()=>{
 const server=createServer(async(req,res)=>{
  try{
   const path=new URL(req.url,'http://local').pathname;
   if(path==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><meta charset="utf-8">');return;}
   if(!path.startsWith('/marches/')||path.includes('..'))throw new Error();
   res.setHeader('content-type',extname(path)==='.mjs'?'text/javascript':'application/octet-stream');
   res.end(await readFile(resolve(root,'.'+path)));
  }catch{res.writeHead(404);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true});
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
  const pdf=new jsPDF();pdf.text('A',20,20);pdf.addPage();pdf.text('B',20,20);
  const fixtures={headed:wordWithLetterhead(),bodyArt:wordWithLetterhead('<w:p><w:r><w:drawing/></w:r></w:p>'),
   note:wordWithLetterhead('',{'word/footnotes.xml':'<w:footnotes xmlns:w="urn:word"><w:footnote><w:p><w:r><w:t>Correction importante</w:t></w:r></w:p></w:footnote></w:footnotes>'}),
   pdf:Buffer.from(pdf.output('arraybuffer')).toString('base64')};
  const result=await page.evaluate(async data=>{
   const {readDocument}=await import('/marches/reader.mjs');
   const file=(encoded,name)=>new File([Uint8Array.from(atob(encoded),s=>s.charCodeAt(0))],name);
   const read=(key,opts)=>readDocument(file(data[key],'Fictif.docx'),undefined,undefined,opts);
   const headed=await read('headed',{reportText:true}),other=await read('headed',{}),bodyArt=await read('bodyArt',{reportText:true}),note=await read('note',{reportText:true});
   let calls=0,error='';try{await readDocument(file(data.pdf,'scan.pdf'),undefined,undefined,{maxOcrPages:1,ocrPage:async()=>{calls++;return {text:'Action synthétique',complete:true,warnings:[]};}});}catch(e){error=e.message;}
   return{headed,original:other.complete,bodyArt:bodyArt.complete,note:note.complete,calls,error};
  },fixtures);
  assert.equal(result.headed.complete,true);
  for(const expected of ['Projet FICTIF','CDInnov a transmis','Coordination synthétique'])assert.ok(result.headed.text.includes(expected));
  assert.equal(result.original,false);assert.equal(result.bodyArt,false);assert.equal(result.note,false);
  assert.equal(result.calls,1);assert.match(result.error,/limite de pages scannées/);
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
