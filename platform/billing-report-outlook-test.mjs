/** Synthetic OAuth/Graph only. No Microsoft login, mailbox or network is used. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {randomUUID} from 'node:crypto';
import {outlookConfig} from './microsoft-outlook-config.ts';
const alice='alice@example.test',bob='bob@example.test',scope={project:'ALFA-26',terms:['ALFA-26'],start:'2026-04-01',end:'2026-04-01',intervention:'CRF'};
const result=email=>({accessToken:'TOKEN-PRIVATE-'+email,account:{homeAccountId:'account-'+email,tenantId:outlookConfig.tenantId,username:email},scopes:['User.Read','Mail.Read']});
const profile=email=>({id:'owner-'+email,mail:email,userPrincipalName:email,proxyAddresses:['SMTP:'+email]});
const message=(id,extra={})=>({id,parentFolderId:'INBOX',isDraft:false,subject:'Projet ALFA-26',receivedDateTime:'2026-04-01T10:00:00Z',sentDateTime:'2026-04-01T09:00:00Z',from:{emailAddress:{name:'Correspondant fictif',address:'contact@example.test'}},sender:{emailAddress:{address:'contact@example.test'}},uniqueBody:{contentType:'text',content:'Projet ALFA-26 : le dossier CRF a été vérifié et finalisé.'},...extra});
async function fixture(t,options={}){
 const auth={configs:[],popups:[],silent:[],cleared:[],value:result(alice),error:null,events:[]};let current=alice;
 globalThis.__reportOutlookTestAuth=auth;
 const compiled=await build({entryPoints:['platform/client/billing-report-outlook.ts'],bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'synthetic-msal-only',setup(build){build.onResolve({filter:/^@azure\/msal-browser$/},()=>({path:'synthetic-msal',namespace:'synthetic'}));build.onLoad({filter:/.*/,namespace:'synthetic'},()=>({contents:`const auth=globalThis.__reportOutlookTestAuth;export class PublicClientApplication{constructor(config){auth.configs.push(config);}async initialize(){auth.events.push('initialized');}loginPopup(input){auth.popups.push(input);auth.events.push('popup');return auth.error?Promise.reject(auth.error):Promise.resolve(auth.value);}acquireTokenSilent(input){auth.silent.push(input);return Promise.resolve(auth.value);}async clearCache(input){auth.cleared.push(input);}}`,loader:'js'}));}}]});
 const api=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text+'\n// '+randomUUID()).toString('base64'));
 const calls=[],bodies=[],folders={drafts:'DRAFTS',junkemail:'JUNK',deleteditems:'TRASH',outbox:'OUTBOX',sentitems:'SENT'};
 const transport={session:async()=>{auth.events.push('session');return {email:current};}};
 t.mock.method(globalThis,'fetch',async(target,init)=>{
  const url=new URL(target);calls.push({url,init});assert.equal(url.origin,'https://graph.microsoft.com');assert.ok(/^\/v1\.0\/me(?:\/|$)/.test(url.pathname));assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');assert.equal(init.cache,'no-store');assert.ok(init.headers.Authorization.startsWith('Bearer TOKEN-PRIVATE-'));
  if(url.pathname==='/v1.0/me'){const email=init.headers.Authorization.slice('Bearer TOKEN-PRIVATE-'.length);return Response.json(options.profile?options.profile(email):profile(email));}
  const folder=url.pathname.match(/^\/v1\.0\/me\/mailFolders\/(drafts|junkemail|deleteditems|outbox|sentitems)$/);
  if(folder)return Response.json({id:folders[folder[1]],childFolderCount:folder[1]==='deleteditems'?1:0});
  if(url.pathname==='/v1.0/me/mailFolders/TRASH/childFolders')return Response.json({value:[{id:'TRASH-CHILD',childFolderCount:0}]});
  if(url.pathname==='/v1.0/me/messages')return options.page?options.page(url,init,{setUser:value=>{current=value;}}):Response.json({value:[]});
  const match=url.pathname.match(/^\/v1\.0\/me\/messages\/([^/]+)$/);if(match){const id=decodeURIComponent(match[1]);bodies.push(id);return options.body?options.body(id,url,init,{setUser:value=>{current=value;}}):Response.json(message(id));}
  throw Error('Unexpected synthetic Graph path: '+url.pathname);
 });
 return {api,auth,transport,calls,bodies,setUser:value=>{current=value;},connect:async()=>{await api.reportOutlookConnection(transport);return api.connectReportOutlook(transport);}};
}

test('report connection is a separate memory client and every consultant explicitly selects an account on click',async t=>{
 const h=await fixture(t);assert.equal(await h.api.reportOutlookConnection(h.transport),null);h.auth.events=[];
 const pending=h.api.connectReportOutlook(h.transport);assert.deepEqual(h.auth.events,['popup']);assert.deepEqual(await pending,{email:alice});
 assert.deepEqual(h.auth.popups[0],{scopes:['User.Read','Mail.Read'],loginHint:alice,prompt:'select_account'});assert.equal(h.auth.configs[0].cache.cacheLocation,'memoryStorage');assert.equal(h.auth.configs[0].auth.authority,'https://login.microsoftonline.com/'+outlookConfig.tenantId);assert.equal(h.auth.configs[0].system.loggerOptions.piiLoggingEnabled,false);
 assert.deepEqual(await h.api.reportOutlookConnection(h.transport),{email:alice});h.setUser(bob);h.auth.value=result(bob);assert.equal(await h.api.reportOutlookConnection(h.transport),null);assert.deepEqual(await h.api.connectReportOutlook(h.transport),{email:bob});assert.equal(h.auth.popups.length,2);assert.equal(h.auth.popups[1].loginHint,bob);assert.equal(h.bodies.length,0);
 await h.api.disconnectReportOutlook(h.transport);assert.equal(await h.api.reportOutlookConnection(h.transport),null);assert.ok(h.auth.cleared.some(entry=>entry.account.homeAccountId==='account-'+alice));
});

test('SMTP aliases must be evidenced by the signed-in directory profile, not otherMails or a typed identity',async t=>{
 const h=await fixture(t,{profile:()=>({id:'owner-alice',mail:'canonical@example.test',userPrincipalName:'login@example.test',proxyAddresses:['smtp:'+alice]})});assert.deepEqual(await h.connect(),{email:'canonical@example.test'});
 const wrong=await fixture(t,{profile:()=>({id:'someone-else',mail:bob,userPrincipalName:bob,otherMails:[alice]})});await assert.rejects(wrong.connect(),/ne correspond pas/);assert.equal(await wrong.api.reportOutlookConnection(wrong.transport),null);assert.equal(wrong.bodies.length,0);
});

test('popup cancellation and incompatible selection preserve a verified connection; a CDInnov identity change never does',async t=>{
 const h=await fixture(t);await h.connect();h.auth.error=Object.assign(new Error('Cancelled fictitious popup'),{errorCode:'user_cancelled'});await assert.rejects(h.api.connectReportOutlook(h.transport),/Cancelled/);assert.deepEqual(await h.api.reportOutlookConnection(h.transport),{email:alice});
 h.auth.error=null;h.auth.value=result(bob);await assert.rejects(h.api.connectReportOutlook(h.transport),/ne correspond pas/);assert.deepEqual(await h.api.reportOutlookConnection(h.transport),{email:alice});assert.ok(h.auth.cleared.some(entry=>entry.account.homeAccountId==='account-'+bob));
 h.setUser(bob);h.auth.value=result(alice);await assert.rejects(h.api.connectReportOutlook(h.transport),/session CDInnov/);assert.equal(await h.api.reportOutlookConnection(h.transport),null);
});

test('search includes classified and archived messages, excludes drafts/junk/trash/outbox before bodies, and preserves local dates and direction',async t=>{
 const rows=new Map([
  ['ARCHIVE',message('ARCHIVE',{subject:'Projet ALFA-26 – χρήστης@example.test',parentFolderId:'CUSTOM-ARCHIVE',receivedDateTime:'2026-03-31T22:30:00Z',uniqueBody:undefined,body:{contentType:'html',content:'<script>PRIVATE-SCRIPT</script><p>Projet ALFA-26 : dossier finalisé par notre équipe contact@example.test, χρήστης@example.test et 用户@例子.测试.</p><p>De : ancien@example.test</p><p>Envoyé : 2020-01-01</p><p>ANCIEN-FIL-HORS-PERIODE</p>'}})],
  ['SENT-ONE',message('SENT-ONE',{parentFolderId:'SENT',sentDateTime:'2026-03-31T22:30:00Z',sender:{emailAddress:{address:'delegate@example.test'}}})],
  ['OWN-ARCHIVED',message('OWN-ARCHIVED',{parentFolderId:'CUSTOM-ARCHIVE',sender:{emailAddress:{address:alice}}})],
  ['SPOOF',message('SPOOF',{from:{emailAddress:{address:alice}},sender:{emailAddress:{address:'external@example.test'}}})],
  ['OTHER',message('OTHER',{subject:'Projet ALFA-260',uniqueBody:{contentType:'text',content:'Projet ALFA-260 : autre dossier.'}})],
  ['NEXT-DAY',message('NEXT-DAY',{receivedDateTime:'2026-04-01T22:30:00Z'})],
  ...['DRAFTS','JUNK','TRASH','TRASH-CHILD','OUTBOX'].map(folder=>[folder,message(folder,{parentFolderId:folder,isDraft:folder==='DRAFTS'})])
 ]);
 let receivedPages=0;
 const h=await fixture(t,{page:url=>{
  const query=JSON.parse(url.searchParams.get('$search'));assert.match(query,/alfa 26/i);assert.match(query,/>=2026-03-31/);assert.match(query,/<2026-04-03/);assert.ok(!url.searchParams.get('$select').split(',').some(key=>key==='body'||key==='uniqueBody'));
  if(query.startsWith('sent'))return Response.json({value:[rows.get('SENT-ONE'),rows.get('OWN-ARCHIVED'),rows.get('SPOOF')]});
  receivedPages++;if(receivedPages===1){const next=new URL(url);next.searchParams.set('$skiptoken','synthetic-next');return Response.json({value:[...rows.values()].filter(row=>!['SENT-ONE','OWN-ARCHIVED','SPOOF'].includes(row.id)),'@odata.nextLink':next.href});}
  return Response.json({value:[rows.get('SPOOF')]});
 },body:id=>Response.json(rows.get(id))});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,scope);assert.deepEqual(sources.map(source=>source.direction).sort(),['received','received','sent','sent']);assert.ok(sources.every(source=>source.date==='2026-04-01'&&source.kind==='mail'&&/^mail:[a-f0-9]{64}$/.test(source.id)));assert.ok(sources.every(source=>!source.text.includes('@')&&!source.title.includes('@')&&!source.text.includes('TOKEN-PRIVATE')));
 const archive=sources.find(source=>source.text.includes('notre équipe'));assert.ok(archive);assert.doesNotMatch(archive.text,/PRIVATE-SCRIPT|ANCIEN-FIL|<p>/);assert.ok(archive.text.includes('[adresse masquée]'));
 for(const excluded of ['DRAFTS','JUNK','TRASH','TRASH-CHILD','OUTBOX','NEXT-DAY'])assert.ok(!h.bodies.includes(excluded));assert.equal(receivedPages,2);assert.equal(new Set(h.bodies).size,h.bodies.length);
});

test('pagination cannot leave Graph /me, move to another endpoint or remove its explicit search restrictions',async t=>{
 for(const makeNext of [()=> 'https://evil.test/collect',()=> 'https://graph.microsoft.com/v1.0/users/another/messages',()=> 'https://graph.microsoft.com/v1.0/me/messages?$skiptoken=unbounded']){
  const h=await fixture(t,{page:()=>Response.json({value:[],'@odata.nextLink':makeNext()})});await h.connect();await assert.rejects(h.api.searchReportOutlook(h.transport,scope),/Pagination/);assert.equal(h.bodies.length,0);assert.ok(h.calls.every(call=>call.url.origin==='https://graph.microsoft.com'));
 }
});

test('a session switch during a page or concurrent body batch discards all results and prevents another batch',async t=>{
 const h=await fixture(t,{page:(_,__,control)=>{control.setUser(bob);return Response.json({value:[message('STALE')]});}});await h.connect();await assert.rejects(h.api.searchReportOutlook(h.transport,scope),/session CDInnov/);assert.equal(h.bodies.length,0);
 const bodies=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?Array.from({length:8},(_,i)=>message('B'+i)):[]}),body:(id,_,__,control)=>{control.setUser(bob);return Response.json(message(id));}});await bodies.connect();await assert.rejects(bodies.api.searchReportOutlook(bodies.transport,scope),/session CDInnov/);assert.ok(bodies.bodies.length<=4);
});

test('metadata, bodies, concurrency and text are bounded and previously consented ReadWrite does not request write permission',async t=>{
 let pages=0,active=0,peak=0;
 const h=await fixture(t,{page:url=>{pages++;const field=JSON.parse(url.searchParams.get('$search')).startsWith('received')?'received':'sent',offset=Number(url.searchParams.get('$skiptoken')||0);const next=new URL(url);next.searchParams.set('$skiptoken',String(offset+25));return Response.json({value:Array.from({length:25},(_,i)=>message(field+(offset+i))), '@odata.nextLink':next.href});},body:async id=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,2));active--;return Response.json(message(id,{uniqueBody:{contentType:'text',content:'Projet ALFA-26 : dossier effectué. '+ 'x'.repeat(5000)}}));}});
 h.auth.value={...result(alice),scopes:['User.Read','Mail.ReadWrite','Mail.Send']};await h.connect();const sources=await h.api.searchReportOutlook(h.transport,scope);assert.equal(pages,8);assert.equal(h.bodies.length,40);assert.equal(sources.length,40);assert.ok(peak>=2&&peak<=4);assert.ok(sources.every(source=>source.text.length===4000));assert.deepEqual(h.auth.popups[0].scopes,['User.Read','Mail.Read']);assert.deepEqual(h.auth.silent[0].scopes,['User.Read','Mail.Read']);
});

test('caller cancellation stops an in-flight Graph page, and invalid scope never reads the mailbox',async t=>{
 const controller=new AbortController();let cancelled=false;
 const h=await fixture(t,{page:(_,init)=>new Promise((_,reject)=>{init.signal.addEventListener('abort',()=>{cancelled=true;reject(init.signal.reason);},{once:true});setTimeout(()=>controller.abort(new Error('Fictitious cancellation')),5);})});await h.connect();await assert.rejects(h.api.searchReportOutlook(h.transport,scope,controller.signal),error=>error===controller.signal.reason);assert.equal(cancelled,true);assert.equal(h.bodies.length,0);
 const before=h.calls.length;await assert.rejects(h.api.searchReportOutlook(h.transport,{...scope,start:'2026-02-30'}),/date/);assert.equal(h.calls.length,before);
});

test('wrong tenant or missing mail-read grants fail before mailbox access',async t=>{
 for(const value of [{...result(alice),account:{...result(alice).account,tenantId:'different-tenant'}},{...result(alice),scopes:['User.Read','Mail.Send']}]){
  const h=await fixture(t);h.auth.value=value;await assert.rejects(h.connect(),/autorisez la lecture/);assert.equal(h.calls.length,0);assert.equal(h.bodies.length,0);
 }
});

test('progress reports actual validated pages, deduplicated candidates and completed body batches without mailbox data',async t=>{
 const progress=[];let page=0;
 const h=await fixture(t,{page:url=>{
  assert.equal(progress.at(-1).phase,'search');
  if(JSON.parse(url.searchParams.get('$search')).startsWith('sent'))return Response.json({value:[]});
  page++;
  if(page===1){const next=new URL(url);next.searchParams.set('$skiptoken','second');return Response.json({value:[...['A','B','C'].map(id=>message(id)),message('PRIVATE-DRAFT',{parentFolderId:'DRAFTS',isDraft:true})],'@odata.nextLink':next.href});}
  return Response.json({value:['A','D','E','OTHER'].map(id=>message(id))});
 },body:id=>{
  const current=progress.at(-1);assert.equal(current.phase,'reading');assert.equal(current.total,6);assert.ok(current.read===(['A','B','C','D'].includes(id)?0:4));
  return Response.json(message(id,id==='OTHER'?{subject:'Autre projet',uniqueBody:{contentType:'text',content:'Autre projet sans identité recherchée.'}}:{}));
 }});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,scope,undefined,value=>progress.push(value));
 assert.deepEqual(progress.slice(0,3).map(value=>value.phase),['identity','folders','search']);
 assert.deepEqual(progress.filter(value=>value.phase==='search'&&value.pages>0).map(value=>[value.stream,value.pages,value.candidates]),[['received',1,3],['received',2,6],['sent',3,6]]);
 assert.deepEqual(progress.filter(value=>value.phase==='reading').map(value=>[value.read,value.total,value.sources]),[[0,6,0],[4,6,4],[6,6,5]]);
 assert.deepEqual(progress.at(-1),{phase:'complete',pages:3,candidates:6,read:6,sources:5,total:6});assert.equal(sources.length,5);assert.equal(h.bodies.length,6);
 for(const value of progress){assert.deepEqual(Object.keys(value).sort(),['phase','pages','candidates','read','sources',...('total' in value?['total']:[]),...('stream' in value?['stream']:[])].sort());if(value.phase!=='reading'&&value.phase!=='complete')assert.equal('total' in value,false);}
 assert.doesNotMatch(JSON.stringify(progress),/TOKEN-PRIVATE|example\.test|PRIVATE-DRAFT|ALFA|subject|sender/);
});

test('progress-triggered cancellation prevents the next batch and never reports completion',async t=>{
 const controller=new AbortController(),progress=[];
 const h=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?Array.from({length:8},(_,i)=>message('B'+i)):[]})});await h.connect();
 await assert.rejects(h.api.searchReportOutlook(h.transport,scope,controller.signal,value=>{progress.push(value);if(value.phase==='reading'&&value.read===4)controller.abort(new Error('Cancel from progress'));}),error=>error===controller.signal.reason);
 assert.equal(h.bodies.length,4);assert.equal(progress.at(-1).read,4);assert.ok(progress.every(value=>value.phase!=='complete'));
 const before=h.calls.length;progress.length=0;await assert.rejects(h.api.searchReportOutlook(h.transport,scope,controller.signal,value=>progress.push(value)),error=>error===controller.signal.reason);assert.equal(h.calls.length,before);assert.deepEqual(progress,[]);
});

test('observer errors do not change search results, while invalid scopes and Graph failures never report completion',async t=>{
 const h=await fixture(t),progress=[];await h.connect();assert.deepEqual(await h.api.searchReportOutlook(h.transport,scope,undefined,value=>{progress.push(value);throw new Error('Broken UI observer');}),[]);assert.deepEqual(progress.at(-1),{phase:'complete',pages:2,candidates:0,read:0,sources:0,total:0});
 const invalid=[];await assert.rejects(h.api.searchReportOutlook(h.transport,{...scope,start:'2026-02-30'},undefined,value=>invalid.push(value)),/date/);assert.deepEqual(invalid,[]);
 const broken=await fixture(t,{page:()=>Response.json({error:'fictitious'},{status:403})}),failed=[];await broken.connect();await assert.rejects(broken.api.searchReportOutlook(broken.transport,scope,undefined,value=>failed.push(value)),error=>error.status===403);assert.deepEqual(failed.map(value=>value.phase),['identity','folders','search']);assert.ok(failed.every(value=>value.pages===0&&value.read===0&&value.sources===0));
});
