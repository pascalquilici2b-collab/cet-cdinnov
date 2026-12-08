/** Synthetic MSAL, Graph and SharePoint. No account, business file or external service. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {outlookConfig} from './microsoft-outlook-config.ts';

const alice='alice@example.test',bob='bob@example.test',project='market-1:alpha';
const scope={project:'ALFA-26',terms:['ALFA-26'],otherTerms:['BETA-26'],start:'2026-01-01',end:'2026-06-30',intervention:''};
const folder=(id,name=id)=>({id,name,folder:{childCount:500},parentReference:{id:'ROOT',driveId:'drive-alpha',path:'/drive/root:'}});
const line='18/03/2026\nNous avons transmis le rapport financier de la période au certificateur de premier niveau.';
const host='https://demo-my.sharepoint.com';
function file(id,name,text=line,extra={}){
 return {id,name,text,file:{mimeType:'text/plain'},parentReference:{id:'DOSSIER',driveId:'drive-alpha',path:'/drive/root:/Dossier du semestre'},size:Buffer.byteLength(text),eTag:'"v1"',webUrl:host+'/Documents/'+id,'@microsoft.graph.downloadUrl':host+'/download/'+id,lastModifiedDateTime:'2026-12-01T10:00:00Z',...extra};
}
async function fixture(t,options={}){
 const controls={login:alice,session:alice,scopes:['User.Read','Files.Read'],popups:[],silent:[],deny:new Set(),storage:new Map(),calls:[],files:new Map(),dirs:new Map(),extraRoot:[],terms:new Map(),hook:()=>{}};
 globalThis.__driveFixture=controls;
 const compiled=await build({entryPoints:['platform/client/billing-report-drive.ts'],bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'synthetic-msal',setup(builder){
  builder.onResolve({filter:/^@azure\/msal-browser$/},()=>({path:'test',namespace:'msal'}));
  builder.onLoad({filter:/.*/,namespace:'msal'},()=>({contents:`const c=globalThis.__driveFixture;const auth=()=>({accessToken:c.login,scopes:c.scopes,account:{homeAccountId:'owner-'+c.login,tenantId:${JSON.stringify(outlookConfig.tenantId)}}});export class PublicClientApplication{async initialize(){}async loginPopup(data){c.popups.push(data);return auth();}async acquireTokenSilent(data){c.silent.push(data);return auth();}async clearCache(){}}`}));
  if(options.deadline)builder.onLoad({filter:/billing-report-drive\.ts$/},async args=>({contents:(await readFile(args.path,'utf8')).replace('deadlineMs:25_000','deadlineMs:'+options.deadline),loader:'ts'}));
  builder.onLoad({filter:/billing-report-local\.ts$/},async args=>({contents:(await readFile(args.path,'utf8')).replaceAll("'/marches/reader.mjs'",JSON.stringify(new URL('../marches/reader.mjs',import.meta.url).href)),loader:'ts'}));
 }}]});
 const api=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text+'\n// '+randomUUID()).toString('base64'));
 const storage={getItem:k=>controls.storage.get(k)||null,setItem:(k,v)=>controls.storage.set(k,v),removeItem:k=>controls.storage.delete(k)};
 const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage');Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage});t.after(()=>{if(old)Object.defineProperty(globalThis,'localStorage',old);else delete globalThis.localStorage;});
 const transport={session:async()=>({email:controls.session})};
 const serial=i=>i?Object.fromEntries(Object.entries(i).filter(([k])=>k!=='text')):i;
 const list=records=>Response.json({value:records.map(serial)});
 const add=item=>{controls.files.set(item.id,item);return item;};
 t.mock.method(globalThis,'fetch',async(target,opts)=>{
  const u=new URL(target),path=u.pathname.slice(5);
  assert.equal(opts.method,'GET');assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');controls.calls.push({path:u.pathname,origin:u.origin,query:u.search});
  await controls.hook(u,opts);
  if(u.origin===host){assert.equal(opts.headers.Authorization,undefined);return new Response(controls.files.get(u.pathname.split('/').pop()).text);}
  assert.equal(u.origin,'https://graph.microsoft.com');assert.ok(opts.headers.Authorization?.startsWith('Bearer '));
  if(path==='/me')return Response.json({id:'graph-'+controls.login,mail:controls.login,proxyAddresses:[]});
  if(path==='/me/drive/root/children')return list([folder('DOSSIER','Dossier du semestre'),...controls.extraRoot]);
  if(path.startsWith('/me/drive/items/')){
   const [,id,suffix]=(path.match(/^\/me\/drive\/items\/([^/]+)(?:\/(.*))?$/)||[]);
   if(controls.deny.has(id))return new Response(null,{status:403});
   if(suffix==='children')return list(controls.dirs.get(id)||[...controls.files.values()]);
   if(suffix?.startsWith('search('))return list(controls.terms.get(decodeURIComponent(suffix))||[]);
   const item=controls.files.get(id)||folder(id,'Dossier du semestre');return Response.json(serial(item));
  }
  throw Error('Chemin synthétique inattendu '+path);
 });
 const connect=async()=>{await api.reportDriveStatus(transport,project);return api.connectReportDrive(transport);};
 const link=()=>api.setReportDriveFolder(transport,project,folder('DOSSIER'));
 const warnings=[],progress=[];
 const search=(hints=[])=>api.searchReportDrive(transport,project,scope,new AbortController().signal,p=>progress.push(p),s=>warnings.push(s),hints);
 return {controls,api,transport,add,connect,link,search,warnings,progress};
}

test('linking lists names only, uses delegated read scope and isolates the saved binding per consultant/project',async t=>{
 const h=await fixture(t);await h.connect();
 assert.deepEqual(h.controls.popups[0],{scopes:['User.Read','Files.Read'],loginHint:alice,prompt:'select_account'});
 assert.deepEqual((await h.api.listReportDriveFolders(h.transport,null)).folders,[{id:'DOSSIER',name:'Dossier du semestre'}]);
 await h.link();assert.equal(h.controls.calls.filter(c=>c.origin===host).length,0);
 assert.deepEqual(JSON.parse([...h.controls.storage.values()][0]),{id:'DOSSIER',name:'Dossier du semestre'});
 assert.equal((await h.api.reportDriveStatus(h.transport,'another-project')).folder,null);
 h.controls.session=bob;assert.equal(await h.api.reportDriveStatus(h.transport,project),null);
 await assert.rejects(h.api.connectReportDrive(h.transport),/compte|session/);
 h.controls.login=bob;await h.connect();assert.equal((await h.api.reportDriveStatus(h.transport,project)).folder,null);
 h.controls.session=alice;h.controls.login=alice;await h.connect();assert.equal((await h.api.reportDriveStatus(h.transport,project)).folder.id,'DOSSIER');
 await h.api.setReportDriveFolder(h.transport,project,null);assert.equal(h.controls.storage.size,0);
});
test('a large subtree ranks bounded candidates, skips old reports, and date comes from work, never file modification',async t=>{
 const h=await fixture(t);await h.connect();await h.link();
 h.controls.dirs.set('DOSSIER',Array.from({length:40},(_,i)=>({...folder('child'+i),parentReference:{id:'DOSSIER',driveId:'drive-alpha',path:'/drive/root:/Dossier du semestre'}})));
 for(let i=0;i<40;i++)h.controls.dirs.set('child'+i,[h.add(file('F'+i,'Compte rendu '+i+'.txt',line,{parentReference:{id:'child'+i,driveId:'drive-alpha',path:'/drive/root:/Dossier du semestre/child'+i}}))]);
 const target=h.add(file('HIDDEN','Rapport ALFA-26 transmis.txt'));
 const previous=h.add(file('REPORT','Relevé d’intervention ALFA-26.txt',line+'\nUn relevé final.'));
 const retired=h.add(file('OLD','Comité ALFA-26.txt','18/09/2025\nAncien comité, travaux de septembre 2025.',{lastModifiedDateTime:'2026-02-01T09:00:00Z'}));
 h.controls.terms.set("search(q='rapport')",[target,previous]);h.controls.terms.set("search(q='comité')",[retired]);
 const foreign=h.add(file('FOREIGN','Rapport ALFA-26.txt',line,{parentReference:{id:'OUTSIDE',driveId:'drive-alpha',path:'/drive/root:/Dossier du semestre 2'}}));
 h.controls.terms.get("search(q='rapport')").push(foreign);h.controls.dirs.get('child0').push(foreign);
 const rival=h.add(file('RIVAL','Rapport ALFA-26 du 18 mars 2026.txt',line,{parentReference:{id:'BETA-SUBFOLDER',driveId:'drive-alpha',path:'/drive/root:/Dossier du semestre/Partenaires/BETA-26/2026'}}));
 h.controls.terms.get("search(q='rapport')").push(rival);
 const sources=await h.search();assert.ok(sources.length);assert.ok(sources.every(s=>s.id.startsWith('drive:')&&s.date==='2026-03-18'&&s.projectEvidence?.kind==='folder'));
 const downloads=h.controls.calls.filter(c=>c.origin===host);assert.ok(downloads.some(c=>c.path.endsWith('HIDDEN')));assert.ok(!downloads.some(c=>c.path.endsWith('REPORT')||c.path.endsWith('FOREIGN')||c.path.endsWith('RIVAL')));assert.ok(downloads.length<=4);
 assert.ok(h.controls.calls.filter(c=>c.path.endsWith('/children')||c.path.includes('/search(')).length<=6);
 assert.ok(h.warnings.some(s=>s.includes('volumineux')));assert.ok(h.progress.some(p=>p.phase==='metadata')&&h.progress.some(p=>p.phase==='reading'));
 assert.equal(sources.some(s=>s.text.includes('septembre 2025')),false);
});
test('versions are checked on each run and cached text cannot survive revocation or a changed account',async t=>{
 const h=await fixture(t);await h.connect();await h.link();h.add(file('HELLO','Compte rendu.txt'));
 assert.equal((await h.search()).length,1);assert.equal((await h.search()).length,1);const count=()=>h.controls.calls.filter(c=>c.origin===host).length;
 assert.equal(count(),1);
 h.add(file('HELLO','Compte rendu.txt',line.replace('transmis','finalisé'),{eTag:'"v2"'}));assert.ok((await h.search())[0].text.includes('finalisé'));assert.equal(count(),2);
 h.controls.deny.add('HELLO');assert.deepEqual(await h.search(),[]);assert.equal(count(),2);
 h.controls.deny.clear();await h.search();assert.equal(count(),3);
 // Change the underlying app identity while content is in flight.
 h.add(file('HELLO','Compte rendu.txt',line,{eTag:'"v3"'}));h.controls.hook=u=>{if(u.origin===host)h.controls.session=bob;};
 await assert.rejects(h.search(),e=>e.code==='REPORT_SESSION_CHANGED');
});
test('does not follow a foreign download origin or accept a foreign pagination path',async t=>{
 const h=await fixture(t);await h.connect();await h.link();
 h.add(file('EVIL','Rapport.txt',line,{'@microsoft.graph.downloadUrl':'https://external.example.test/private'}));
 assert.deepEqual(await h.search(),[]);assert.equal(h.controls.calls.filter(c=>c.origin!== 'https://graph.microsoft.com').length,0);
 await assert.rejects(h.api.listReportDriveFolders(h.transport,'DOSSIER','https://graph.microsoft.com/v1.0/me/drive/items/OTHER/children?$skiptoken=x'),/Pagination/);
});

test('a document named in mail takes priority within the linked folder; explicit URLs are never accepted as search terms',async t=>{
 const h=await fixture(t);await h.connect();await h.link();
 h.controls.dirs.set('DOSSIER',[...Array.from({length:6},(_,i)=>h.add(file('R'+i,'Rapport ALFA-26 n°'+i+'.txt'))),h.add(file('RANDOM','Sans objet.txt'))]);
 const letter=h.add(file('LINKED','Annexe aux partenaires.txt',line+' Signature du partenaire.'));
 h.controls.terms.set("search(q='Annexe aux partenaires.txt')",[letter]);
 const sources=await h.search(['https://outside.example/files/private.pdf','Annexe aux partenaires.txt']);
 assert.ok(sources.some(s=>s.title===letter.name));assert.ok(h.controls.calls.filter(c=>c.origin===host)[0].path.endsWith('LINKED'));
 assert.ok(!h.controls.calls.some(c=>c.path.includes('outside')||c.path.includes('RANDOM')));
});
test('a deadline during a later file returns earlier verified sources, and unrelated or moved items never enter analysis',async t=>{
 const h=await fixture(t,{deadline:220});await h.connect();await h.link();
 const good=h.add(file('FIRST','Rapport ALFA-26 du 18 mars 2026.txt'));
 const second=h.add(file('STALLED','Compte rendu.txt',line+' complément'));
 const moving=h.add(file('MOVED','PV du 18 mars 2026.txt'));
 const changed=file('MOVED',moving.name,line,{parentReference:{id:'OTHER',driveId:'drive-alpha',path:'/drive/root:/Dossier inconnu'}});
 h.controls.dirs.set('DOSSIER',[good,second,moving,h.add(file('RANDOM','Sans objet.txt'))]);
 h.controls.hook=async(u,opts)=>{
  if(u.pathname.endsWith('/items/MOVED'))h.controls.files.set('MOVED',changed);
  if(u.origin===host&&u.pathname.endsWith('/STALLED'))await new Promise((_,reject)=>{const hold=setTimeout(()=>reject(Error('missing timeout')),1800);const abort=()=>{clearTimeout(hold);reject(opts.signal.reason);};opts.signal.addEventListener('abort',abort,{once:true});});
 };
 const sources=await h.search();assert.ok(sources.some(s=>s.title===good.name));assert.ok(!sources.some(s=>s.title===moving.name||s.title===second.name));assert.ok(h.warnings.some(w=>w.includes('délai')));
 assert.ok(!h.controls.calls.some(c=>c.origin===host&&/MOVED|RANDOM/.test(c.path)));
});
