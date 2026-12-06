/** Read-side projections must never mutate historical invoice/PDF metadata. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {blankDraft} from './billing-domain.ts';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const bundle=await build({stdin:{contents:"export {listWithImports} from './platform/client/billing-imports';export {documentBusinessCode} from './platform/client/billing-business-code';",resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',jsx:'automatic',write:false});
const {listWithImports,documentBusinessCode}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const association={codeId:'code-linked',code:'26 500',assignedAt:'2026-12-06T12:00:00Z'};
const query={kind:'invoice',q:'',state:'all',offset:0,limit:10};
const freeze=value=>{if(value&&typeof value==='object'){for(const item of Object.values(value))freeze(item);Object.freeze(value);}return value;};
const fixture=()=>{
 const draft=blankDraft('invoice','2026-12-01');draft.references.businessCode='HISTORICAL-NATIVE';
 const native={id:'native',data:draft,updatedAt:'2026-12-02T00:00:00Z',businessCodeAssociation:association};
 const invoices=[{id:'bound',number:'FA-IMPORTED-001',code:'HISTORICAL-IMPORT',client:'Client fictif',dateFacture:'2026-12-01',pdfSource:{name:'source-fictive.pdf',sha256:'frozen-historical-hash'}},{id:'free',number:'FA-IMPORTED-002',code:'UNBOUND-42',client:'Autre client fictif',dateFacture:'2026-11-30'}];
 const source={invoices,act:()=>{}};
 const transport={list:async q=>({documents:q.q?[]:[native],total:q.q?0:1,offset:q.offset,limit:q.limit,filters:{clients:[],projects:[],importedClients:{bound:'name:Client fictif'},importedBusinessCodes:{bound:association}}})};
 return{native,source,transport};
};

test('native and imported display codes use current attachments while source data and PDF metadata stay unchanged',async()=>{
 const f=fixture(),before=JSON.stringify(f);freeze(f.native);freeze(f.source);
 const page=await listWithImports(f.transport,query,f.source);
 assert.deepEqual(page.documents.map(documentBusinessCode),['26 500','26 500','UNBOUND-42']);
 assert.equal(page.documents[0].data.references.businessCode,'HISTORICAL-NATIVE');
 const bound=page.documents.find(doc=>doc.imported?.id==='bound');assert.equal(bound.data.references.businessCode,'HISTORICAL-IMPORT');assert.equal(bound.imported,f.source.invoices[0]);assert.equal(bound.imported.code,'HISTORICAL-IMPORT');assert.equal(bound.imported.pdfSource.sha256,'frozen-historical-hash');
 assert.deepEqual(page.filters.importedBusinessCodes,{bound:association});assert.deepEqual(page.filters.importedClients,{bound:'name:Client fictif'});assert.equal(JSON.stringify(f),before);
 assert.equal(documentBusinessCode({data:f.native.data,businessCodeAssociation:{...association,code:''}}),'','An explicit projection never falls back through a truthiness test');
 assert.equal(documentBusinessCode({data:f.native.data}),'HISTORICAL-NATIVE','Old API responses retain their existing code');
});

test('imported search follows the assigned code in spaced or compact form, while unlinked fallback and quote isolation remain intact',async()=>{
 const f=fixture(),before=JSON.stringify(f.source);freeze(f.source);
 for(const q of ['26 500','26500']){
  const page=await listWithImports(f.transport,{...query,q},f.source);assert.equal(page.total,1);assert.equal(page.documents[0].imported.id,'bound');
 }
 assert.equal((await listWithImports(f.transport,{...query,q:'HISTORICAL-IMPORT'},f.source)).total,0);
 assert.equal((await listWithImports(f.transport,{...query,q:'UNBOUND-42'},f.source)).documents[0].imported.id,'free');
 const noLegacy={list:async()=>({documents:[],total:0,offset:0,limit:10,filters:{clients:[],projects:[]}})};
 assert.equal((await listWithImports(noLegacy,{...query,kind:'quote'},f.source)).total,0);assert.equal(JSON.stringify(f.source),before);
});

test('the real portal bridge forwards an attachment only to edit and opens a transient invoice copy without changing history',async()=>{
 const original={id:'legacy',number:'IMP-FICTIVE-001',code:'ORIGINAL',client:'Client fictif'},calls=[];
 const context=vm.createContext({invoiceBusinessCodeAPI:{},AUTH_USER:'facturier@example.test',facturierAdmin:()=>true,factures:()=>[original],facturxSnapshotMatches:()=>false,openRhPaymentDocument:()=>{},billingOpenFacturX:()=>{},setBillingSection:()=>{},toast:()=>{},financeOpenEditor:(...args)=>calls.push(['editor',...args]),delFacture:(...args)=>calls.push(['delete',...args]),openFacturX:(...args)=>calls.push(['facturx',...args]),facturxFinal:(...args)=>calls.push(['final',...args]),openFacturePdf:(...args)=>calls.push(['upload',...args])});
 vm.runInContext(await readFile('platform/client/billing-bridge.js','utf8'),context);
 const portal=await readFile('index.html','utf8'),open=portal.match(/function openFacture\(id[^)]*\)\{[\s\S]*?\n\}/)?.[0];assert.ok(open,'The actual invoice editor opener must be checked');vm.runInContext(open,context);
 const props=vm.runInContext('billingWorkspaceProps()',context),before=JSON.stringify(original);
 props.imported.act('edit','legacy',association);assert.equal(calls[0][0],'editor');assert.equal(calls[0][1],'invoice');assert.equal(calls[0][2].businessCodeAssociation,association);assert.equal(calls[0][2].code,'ORIGINAL');assert.notEqual(calls[0][2],original);assert.equal(calls[0][3],true);
 props.imported.act('facturx','legacy',association);props.imported.act('upload','legacy',association);assert.deepEqual(calls.slice(1),[['facturx','legacy'],['upload','legacy']],'PDF/Factur-X configuration arguments must not receive association metadata');
 assert.equal(JSON.stringify(original),before);assert.equal('businessCodeAssociation' in original,false);
 context.AUTH_USER='';props.imported.act('edit','legacy',association);assert.equal(calls.length,3,'A lost session cannot open another editor');
});
