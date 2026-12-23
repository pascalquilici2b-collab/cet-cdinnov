/** Synthetic OAuth/Graph only. No Microsoft login, mailbox or network is used. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {outlookConfig} from './microsoft-outlook-config.ts';
const alice='alice@example.test',bob='bob@example.test',scope={project:'ALFA-26',terms:['ALFA-26'],start:'2026-04-01',end:'2026-04-01',intervention:'CRF'};
const result=email=>({accessToken:'TOKEN-PRIVATE-'+email,account:{homeAccountId:'account-'+email,tenantId:outlookConfig.tenantId,username:email},scopes:['User.Read','Mail.Read']});
const profile=email=>({id:'owner-'+email,mail:email,userPrincipalName:email,proxyAddresses:['SMTP:'+email]});
const message=(id,extra={})=>({id,parentFolderId:'INBOX',isDraft:false,subject:'Projet ALFA-26',receivedDateTime:'2026-04-01T10:00:00Z',sentDateTime:'2026-04-01T09:00:00Z',from:{emailAddress:{name:'Correspondant fictif',address:'contact@example.test'}},sender:{emailAddress:{address:'contact@example.test'}},uniqueBody:{contentType:'text',content:'Projet ALFA-26 : le dossier CRF a été vérifié et finalisé.'},...extra});
async function fixture(t,options={}){
 const auth={configs:[],popups:[],silent:[],cleared:[],value:result(alice),error:null,events:[]};let current=alice;
 globalThis.__reportOutlookTestAuth=auth;
 const compiled=await build({entryPoints:['platform/client/billing-report-outlook.ts'],bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'synthetic-msal-only',setup(build){build.onResolve({filter:/^@azure\/msal-browser$/},()=>({path:'synthetic-msal',namespace:'synthetic'}));build.onLoad({filter:/.*/,namespace:'synthetic'},()=>({contents:`const auth=globalThis.__reportOutlookTestAuth;export class PublicClientApplication{constructor(config){auth.configs.push(config);}async initialize(){auth.events.push('initialized');}loginPopup(input){auth.popups.push(input);auth.events.push('popup');return auth.error?Promise.reject(auth.error):Promise.resolve(auth.value);}acquireTokenSilent(input){auth.silent.push(input);return Promise.resolve(auth.value);}async clearCache(input){auth.cleared.push(input);}}`,loader:'js'}));build.onLoad({filter:/billing-report-outlook\.ts$/},async args=>{
  if(!options.timing)return;
  let contents=await readFile(args.path,'utf8');
  if(options.timing.collection)contents=contents.replace('AbortSignal.timeout(60000)','AbortSignal.timeout('+options.timing.collection+')');
  if(options.timing.request)contents=contents.replace('AbortSignal.timeout(20000)','AbortSignal.timeout('+options.timing.request+')');
  if(options.timing.final)contents=contents.replaceAll('AbortSignal.timeout(5000)','AbortSignal.timeout('+options.timing.final+')');
  return {contents,loader:'ts'};
 });build.onLoad({filter:/billing-report-attachments\.ts$/},async args=>({contents:(await readFile(args.path,'utf8')).replace("'/marches/reader.mjs'",JSON.stringify(new URL('../marches/reader.mjs',import.meta.url).href)),loader:'ts'}));}}]});
 const api=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text+'\n// '+randomUUID()).toString('base64'));
 const calls=[],bodies=[],folders={drafts:'DRAFTS',junkemail:'JUNK',deleteditems:'TRASH',outbox:'OUTBOX',sentitems:'SENT'};
 const transport={session:async()=>{auth.events.push('session');await options.session?.({calls,auth,email:current,setUser:value=>{current=value;}});return {email:current};}};
 t.mock.method(globalThis,'fetch',async(target,init)=>{
  const url=new URL(target);calls.push({url,init});assert.equal(url.origin,'https://graph.microsoft.com');assert.ok(/^\/v1\.0\/me(?:\/|$)/.test(url.pathname));assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');assert.equal(init.cache,'no-store');assert.ok(init.headers.Authorization.startsWith('Bearer TOKEN-PRIVATE-'));
  if(url.pathname==='/v1.0/me'){const email=init.headers.Authorization.slice('Bearer TOKEN-PRIVATE-'.length);return Response.json(options.profile?options.profile(email):profile(email));}
  const folder=url.pathname.match(/^\/v1\.0\/me\/mailFolders\/(drafts|junkemail|deleteditems|outbox|sentitems)$/);
  if(folder)return Response.json({id:folders[folder[1]],childFolderCount:folder[1]==='deleteditems'?1:0});
  if(url.pathname==='/v1.0/me/mailFolders/TRASH/childFolders')return Response.json({value:[{id:'TRASH-CHILD',childFolderCount:0}]});
  if(url.pathname==='/v1.0/me/mailFolders'||/^\/v1\.0\/me\/mailFolders\/[^/]+\/childFolders$/.test(url.pathname))return options.folders?options.folders(url,init,{setUser:value=>{current=value;}}):Response.json({value:[]});
  if(/^\/v1\.0\/me\/mailFolders\/[^/]+\/messages$/.test(url.pathname))return options.folderMessages?options.folderMessages(url,init,{setUser:value=>{current=value;}}):Response.json({value:[]});
  if(url.pathname==='/v1.0/me/messages')return url.searchParams.has('$search')?(options.page?options.page(url,init,{setUser:value=>{current=value;}}):Response.json({value:[]})):(options.complement?options.complement(url,init):Response.json({value:[]}));
  const attachment=url.pathname.match(/^\/v1\.0\/me\/messages\/([^/]+)\/attachments(?:\/([^/]+)\/\$value)?$/);if(attachment)return options.attachments?options.attachments(decodeURIComponent(attachment[1]),attachment[2]?decodeURIComponent(attachment[2]):null,url,init,{setUser:value=>{current=value;}}):Response.json({value:[]});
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

test('a busy semester preserves six dated themes, complete aliases and archived sent replies within the same page and body limits',async t=>{
 const semester={project:'UNIT-MAB',terms:['UNIT-MAB','UNITMAB'],otherTerms:['UNIT-GEOPARKS','UNIT-MAB-2'],start:'2026-01-01',end:'2026-06-30',intervention:'Semestre 4'};
 const themes=['UNIT-MAB – compte rendu de coordination','UNIT MAB – verbale del comitato','UNIT_MAB – atelier partenaires','UNITMAB – scambio sul budget','UNIT‑MAB – synthèse du suivi','UNIT-MAB – incontro di avanzamento'];
 const rows=new Map(),add=(id,date,subject,extra={})=>{
  const timestamp=date+'T10:00:00Z';
  const row=message(id,{receivedDateTime:timestamp,sentDateTime:timestamp,subject,conversationId:id,uniqueBody:{contentType:'text',content:'Nous avons transmis les observations sur les travaux.'},...extra});
  rows.set(id,row);return row;
 };
 themes.forEach((title,index)=>{
  const month='2026-0'+(index+1);
  add('theme-'+index,month+'-06',title,index%2?{sender:{emailAddress:{address:alice}},parentFolderId:'ARCHIVE'}:{});
  for(let i=0;i<10;i++)add('noise-'+index+'-'+i,month+'-24','RE: UNIT-MAB – dossier de validation',{conversationId:'same-thread'});
 });
 // A single globally newest-first query with four pages would never reach
 // January through April. Real Graph pages stop at 25 items in this reader.
 for(let i=0;i<110;i++)add('noise-may-'+i,'2026-05-04','RE: UNIT-MAB – dossier de validation',{conversationId:'same-thread'});
 add('neighbour','2026-01-08','UNIT-MAB-2 – comité technique');
 add('unrelated','2026-02-08','UNIT-GEOPARKS – compte rendu');
 add('early','2025-12-31','UNIT-MAB – atelier');
 add('late','2026-07-01','UNIT-MAB – atelier');
 const all=[...rows.values()].sort((a,b)=>b.receivedDateTime.localeCompare(a.receivedDateTime));
 const observed=[],h=await fixture(t,{page:url=>{
  const query=JSON.parse(url.searchParams.get('$search'));observed.push(query);
  const [field,start,end]=query.match(/^(received|sent)>=(\d{4}-\d\d-\d\d) AND \1<(\d{4}-\d\d-\d\d)/).slice(1);
  // Archived replies appeared only in the 'received' index page.
  const within=all.filter(row=>row.receivedDateTime>=start&&row.receivedDateTime<end&&(field==='received'||!row.id.startsWith('theme-')));
  const offset=Number(url.searchParams.get('$skiptoken')||0),next=new URL(url);next.searchParams.set('$skiptoken',String(offset+25));
  return Response.json({value:within.slice(offset,offset+25),...(within.length>offset+25?{'@odata.nextLink':next.href}:{})});
 },complement:url=>Response.json({value:Array.from({length:15},(_,i)=>message('other-'+i,{subject:'Rapport de validation',hasAttachments:true}))}),body:id=>Response.json(rows.get(id))});
 await h.connect();const warnings=[],sources=await h.api.searchReportOutlook(h.transport,semester,undefined,undefined,value=>warnings.push(value));
 assert.equal(observed.length,8);assert.ok(observed.every(query=>['"unit mab"','"unit-mab"','"unit_mab"','"unitmab"'].every(term=>query.includes(term))&&!query.includes('"unit"')&&!query.includes('@')));
 assert.equal(warnings.filter(value=>value.includes('répartis sur la période')).length,1);
 assert.equal(h.bodies.length,40);assert.equal(new Set(h.bodies).size,40);
 assert.ok(h.bodies.every(id=>id.startsWith('theme-')||id.startsWith('noise-')));
 const kept=sources.filter(source=>themes.includes(source.title));
 assert.deepEqual(kept.map(source=>source.title).sort(),[...themes].sort());
 assert.equal(kept.filter(source=>source.direction==='sent').length,3);
 assert.equal(new Set(kept.map(source=>source.date.slice(0,7))).size,6);
 assert.ok(themes.every((_,index)=>h.bodies.slice(0,12).includes('theme-'+index)));
});

test('Italian reply chains and signatures cannot turn prior quoted work into consultant actions',async t=>{
 const rows=['Da: precedente@example.test\nInviato: lunedì 1 gennaio 2024\nOggetto: scambio','Il giorno lunedì 1 gennaio 2024 Mario ha scritto:','------ Messaggio originale ------','Inviato dal mio telefono'].map((quote,index)=>message('it-'+index,{
  parentFolderId:'SENT',subject:'ALFA-26 – riunione di coordinamento',uniqueBody:undefined,
  body:{contentType:'text',content:'Abbiamo trasmesso il verbale.\n'+quote+'\nAbbiamo partecipato alla riunione precedente. DocumentoRiservato.pdf'}
 }));
 const h=await fixture(t,{page:()=>Response.json({value:rows}),body:id=>Response.json(rows.find(row=>row.id===id))});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,scope);
 assert.equal(sources.length,rows.length);
 assert.ok(sources.every(source=>source.text==='Abbiamo trasmesso il verbale.'&&source.direction==='sent'));
 assert.doesNotMatch(JSON.stringify(sources),/precedente|partecipato|DocumentoRiservato/);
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
 assert.deepEqual(progress.filter(value=>value.phase==='search'&&value.pages>0).map(value=>[value.stream,value.pages,value.candidates]),[['received',1,3],['received',2,6],['sent',3,6],[undefined,4,6]]);
 assert.deepEqual(progress.filter(value=>value.phase==='reading').map(value=>[value.read,value.total,value.sources]),[[0,6,0],[4,6,4],[6,6,5]]);
 assert.deepEqual(progress.at(-1),{phase:'complete',pages:4,candidates:6,read:6,sources:5,total:6});assert.equal(sources.length,5);assert.equal(h.bodies.length,6);
 for(const value of progress)assert.deepEqual(Object.keys(value).sort(),['phase','pages','candidates','read','sources',...('total' in value?['total']:[]),...('stream' in value?['stream']:[])].sort());
 assert.ok(progress.slice(0,3).every(value=>!('total'in value)));assert.equal(progress.find(value=>value.phase==='search'&&value.pages===4).total,6,'The complement preserves the truthful count of bodies already read');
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
 const h=await fixture(t),progress=[];await h.connect();assert.deepEqual(await h.api.searchReportOutlook(h.transport,scope,undefined,value=>{progress.push(value);throw new Error('Broken UI observer');}),[]);assert.deepEqual(progress.at(-1),{phase:'complete',pages:3,candidates:0,read:0,sources:0,total:0});
 const invalid=[];await assert.rejects(h.api.searchReportOutlook(h.transport,{...scope,start:'2026-02-30'},undefined,value=>invalid.push(value)),/date/);assert.deepEqual(invalid,[]);
 const broken=await fixture(t,{page:()=>Response.json({error:'fictitious'},{status:403})}),failed=[];await broken.connect();await assert.rejects(broken.api.searchReportOutlook(broken.transport,scope,undefined,value=>failed.push(value)),error=>error.status===403);assert.deepEqual(failed.map(value=>value.phase),['identity','folders','search']);assert.ok(failed.every(value=>value.pages===0&&value.read===0&&value.sources===0));
});

const anonymous=(id,extra={})=>message(id,{subject:'Compte rendu de travail',uniqueBody:{contentType:'text',content:'Le dossier a été vérifié et transmis. Document entièrement fictif.'},...extra});
const inPeriod=(url,values)=>{assert.match(url.searchParams.get('$filter'),/receivedDateTime ge 2026-03-31/);assert.match(url.searchParams.get('$filter'),/sentDateTime lt 2026-04-03/);return Response.json({value:values});};
const pairHeaders={from:{emailAddress:{address:'partner.one@external.test'}},sender:{emailAddress:{address:'partner.one@external.test'}},toRecipients:[{emailAddress:{address:alice}},{emailAddress:{address:'partner.two@external.test'}}]};

test('active folder pagination and safe descendants establish exact project evidence, including already-read originals',async t=>{
 const records=new Map(['EARLY','FOLDER','CHILD'].map(id=>[id,anonymous(id,{parentFolderId:id==='FOLDER'?'PROJECT':'CHILD'})]));
 const h=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?[records.get('EARLY')]:[]}),folders:url=>{
  if(url.pathname.endsWith('/PROJECT/childFolders'))return Response.json({value:[{id:'CHILD',displayName:'Comptes rendus',childFolderCount:0}]});
  assert.equal(url.pathname,'/v1.0/me/mailFolders');
  if(url.searchParams.has('$skiptoken'))return Response.json({value:[{id:'TRASH',displayName:'ALFA-26',childFolderCount:1}]});
  const next=new URL(url);next.searchParams.set('$skiptoken','next');return Response.json({value:[{id:'PROJECT',displayName:'ALFA‑26',childFolderCount:1},{id:'RIVAL',displayName:'BETA-99',childFolderCount:1}],'@odata.nextLink':next.href});
 },folderMessages:url=>inPeriod(url,url.pathname.includes('/PROJECT/')?[records.get('FOLDER')]:[records.get('EARLY'),records.get('CHILD')]),body:id=>Response.json(records.get(id))});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,{...scope,otherTerms:['BETA-99']});
 assert.equal(sources.length,3);assert.ok(sources.every(source=>source.projectEvidence?.kind==='folder'&&source.projectEvidence.reference==='ALFA-26'));
 assert.equal(h.bodies.filter(id=>id==='EARLY').length,1);assert.ok(!h.calls.some(call=>call.url.pathname.includes('/RIVAL/')));assert.ok(!h.bodies.includes('TRASH'));
 assert.doesNotMatch(JSON.stringify(sources.map(source=>source.projectEvidence)),/PROJECT|CHILD|TRASH|example\.test/);
});

test('bounded period complement reads real local attachment text and emits file evidence without sending Graph tokens or contact data',async t=>{
 const bytes=new TextEncoder().encode('Projet ALFA-26 : le dossier CRF a été transmis. Contact : private.person@external.test');
 const record=anonymous('ATTACH',{hasAttachments:true});
 const h=await fixture(t,{complement:url=>inPeriod(url,[record,message('TRASH-PJ',{parentFolderId:'TRASH',hasAttachments:true})]),body:()=>Response.json(record),attachments:(id,attachment,url)=>{
  assert.equal(id,'ATTACH');if(attachment){assert.equal(attachment,'file-one');return new Response(bytes);}
  assert.ok(!url.searchParams.get('$select').includes('contentBytes'));return Response.json({value:[{id:'file-one',name:'ALFA-26 compte rendu.txt',contentType:'text/plain',size:bytes.length,isInline:false,'@odata.type':'#microsoft.graph.fileAttachment'}]});
 }});
 await h.connect();const progress=[],sources=await h.api.searchReportOutlook(h.transport,scope,undefined,value=>progress.push(value));
 assert.equal(sources.length,2);assert.deepEqual(sources.map(source=>source.kind).sort(),['file','mail']);assert.ok(sources.every(source=>source.projectEvidence?.kind==='attachment'&&source.projectEvidence.reference==='ALFA-26'));
 assert.ok(sources.every(source=>!source.text.includes('private.person@external.test')));assert.ok(progress.some(value=>value.phase==='attachments'));assert.ok(!h.bodies.includes('TRASH-PJ'));
 assert.doesNotMatch(JSON.stringify(sources),/TOKEN-PRIVATE|file-one|\/attachments/);
});

test('conversation and recurring precise external pairs require strong independent anchors, never one correspondent or a domain',async t=>{
 const records=new Map([
  ['A1',message('A1',{...pairHeaders,conversationId:'thread-one'})],['A2',message('A2',{...pairHeaders,conversationId:'thread-two'})],
  ['THREAD',anonymous('THREAD',{conversationId:'thread-one'})],['PAIR',anonymous('PAIR',{...pairHeaders,conversationId:'unrelated'})],
  ['SINGLE',anonymous('SINGLE',{from:pairHeaders.from,sender:pairHeaders.sender})],['DOMAIN',anonymous('DOMAIN',{from:{emailAddress:{address:'other@external.test'}},toRecipients:[{emailAddress:{address:'someone@external.test'}}]})]
 ]);
 const h=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?[records.get('A1'),records.get('A2')]:[]}),complement:url=>inPeriod(url,[...records.values()].slice(2)),body:id=>Response.json(records.get(id))});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,scope);
 assert.equal(sources.length,4);assert.ok(sources.some(source=>source.projectEvidence?.kind==='conversation'));assert.ok(sources.some(source=>source.projectEvidence?.kind==='correspondents'));
 assert.doesNotMatch(JSON.stringify(sources.map(source=>source.projectEvidence)),/external\.test|thread|unrelated/);
 const one=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?[records.get('A1')]:[]}),complement:url=>inPeriod(url,[records.get('PAIR')]),body:id=>Response.json(records.get(id))});
 await one.connect();assert.equal((await one.api.searchReportOutlook(one.transport,scope)).length,1,'One anchor, even with multiple recipients, cannot establish habitual pairs');
});

test('a rival subject blocks related conversations and address pairs before reading its body or attachments',async t=>{
 const records=new Map([['A1',message('A1',{...pairHeaders,conversationId:'shared'})],['A2',message('A2',{...pairHeaders})],['PAIR',anonymous('PAIR',pairHeaders)],['THREAD',anonymous('THREAD',{conversationId:'shared'})],['RIVAL',anonymous('RIVAL',{...pairHeaders,subject:'Projet BETA-99',conversationId:'shared',hasAttachments:true})]]);
 const h=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?[records.get('A1'),records.get('A2')]:[]}),complement:url=>inPeriod(url,[records.get('PAIR'),records.get('THREAD'),records.get('RIVAL')]),body:id=>Response.json(records.get(id)),attachments:()=>{throw Error('Rival attachment must not be read');}});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,{...scope,otherTerms:['BETA-99']});assert.equal(sources.length,2);assert.ok(!h.bodies.includes('RIVAL'));assert.ok(sources.every(source=>!source.projectEvidence));
});

test('exact address pairs inside a safe attachment can corroborate an anonymous message; conflicting attachment cannot inherit a folder',async t=>{
 const records=new Map([['A1',message('A1',pairHeaders)],['A2',message('A2',pairHeaders)],['DOC',anonymous('DOC',{hasAttachments:true})],['MIXED',anonymous('MIXED',{parentFolderId:'PROJECT',hasAttachments:true})]]);
 const contents={DOC:'Destinataires : partner.one@external.test et partner.two@external.test\nDossier fictif transmis.',MIXED:'Projet BETA-99 : dossier transmis.'};
 const h=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?[records.get('A1'),records.get('A2')]:[]}),folders:url=>Response.json({value:url.pathname==='/v1.0/me/mailFolders'?[{id:'PROJECT',displayName:'ALFA-26'}]:[]}),folderMessages:url=>inPeriod(url,[records.get('MIXED')]),complement:url=>inPeriod(url,[records.get('DOC')]),body:id=>Response.json(records.get(id)),attachments:(id,attachment)=>{
  const bytes=new TextEncoder().encode(contents[id]);return attachment?new Response(bytes):Response.json({value:[{id:'doc',name:'Compte rendu.txt',contentType:'text/plain',size:bytes.length,isInline:false,'@odata.type':'#microsoft.graph.fileAttachment'}]});
 }});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,{...scope,otherTerms:['BETA-99']});assert.equal(sources.length,4);assert.equal(sources.filter(source=>source.projectEvidence?.kind==='correspondents').length,2);assert.ok(sources.some(source=>source.kind==='file'));assert.ok(sources.every(source=>!source.text.includes('@')&&!source.text.includes('BETA-99')));
});

test('optional expansion failures retain direct results while cancellation and session changes during attachment reads remain fatal',async t=>{
 const h=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?[message('DIRECT')]:[]}),folders:()=>Response.json({error:'fictitious'},{status:503}),complement:()=>Response.json({error:'fictitious'},{status:429})});await h.connect();const warnings=[];assert.equal((await h.api.searchReportOutlook(h.transport,scope,undefined,undefined,value=>warnings.push(value))).length,1);assert.equal(warnings.length,2);
 for(const change of ['session','cancel']){
  const controller=new AbortController(),record=anonymous('ATTACH',{hasAttachments:true}),bytes=new TextEncoder().encode('Projet ALFA-26 : dossier transmis.');
  const g=await fixture(t,{complement:url=>inPeriod(url,[record]),body:()=>Response.json(record),attachments:(_,attachment,__,init,control)=>{
   if(!attachment)return Response.json({value:[{id:'doc',name:'ALFA-26 dossier.txt',contentType:'text/plain',size:bytes.length,isInline:false,'@odata.type':'#microsoft.graph.fileAttachment'}]});
   if(change==='session'){control.setUser(bob);return new Response(bytes);}
   return new Promise((_,reject)=>{init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});controller.abort(new Error('Cancelled during attachment'));});
  }});
  await g.connect();await assert.rejects(g.api.searchReportOutlook(g.transport,scope,controller.signal),error=>change==='session'?error.code==='REPORT_SESSION_CHANGED':error===controller.signal.reason);
 }
});

test('31 original mails in a large hierarchy cannot spend the attachment budget before deep project activity files',async t=>{
 const originals=Array.from({length:31},(_,i)=>message('ORIGINAL-'+i,{subject:'Projet ALFA-26 — suivi administratif',hasAttachments:true,uniqueBody:{contentType:'text',content:'Projet ALFA-26. Merci pour votre message. Suivi administratif fictif.'}}));
 const useful=Array.from({length:8},(_,i)=>anonymous('ACTIVITY-'+i,{parentFolderId:'ACTIVITY',subject:'Rapport et compte rendu du comité '+i,hasAttachments:true,uniqueBody:{contentType:'text',content:'Le compte rendu du comité et le livrable ont été finalisés et transmis.'}}));
 const all=new Map([...originals,...useful].map(value=>[value.id,value])),listed=[],downloaded=[],warnings=[];
 const h=await fixture(t,{page:url=>{
  if(JSON.parse(url.searchParams.get('$search')).startsWith('sent'))return Response.json({value:[]});
  const offset=Number(url.searchParams.get('$skiptoken')||0),next=new URL(url);next.searchParams.set('$skiptoken','25');
  return Response.json({value:originals.slice(offset,offset+25),...(offset===0?{'@odata.nextLink':next.href}:{})});
 },folders:url=>{
  const path=url.pathname;
  if(path.endsWith('/PROJECTS/childFolders'))return Response.json({value:[{id:'YEAR',displayName:'2026',childFolderCount:1}]});
  if(path.endsWith('/YEAR/childFolders'))return Response.json({value:[{id:'ALFA-FOLDER',displayName:'ALFA‑26',childFolderCount:1}]});
  if(path.endsWith('/ALFA-FOLDER/childFolders'))return Response.json({value:[{id:'ACTIVITY',displayName:'Comptes rendus',childFolderCount:0}]});
  if(path==='/v1.0/me/mailFolders'){
   const offset=Number(url.searchParams.get('$skiptoken')||0),next=new URL(url);next.searchParams.set('$skiptoken',String(offset+50));
   return Response.json({value:[...Array.from({length:48},(_,i)=>({id:'OTHER-'+(offset+i),displayName:'Divers '+(offset+i),childFolderCount:1})),{id:'PROJECTS',displayName:'Projets',childFolderCount:1},{id:'RIVAL',displayName:'BETA-99',childFolderCount:1}],'@odata.nextLink':next.href});
  }
  assert.ok(!path.includes('/RIVAL/'));return Response.json({value:[]});
 },folderMessages:url=>{
  if(!url.pathname.includes('/ACTIVITY/'))return inPeriod(url,[]);
  const next=new URL(url);next.searchParams.set('$skiptoken','more');return Response.json({value:useful,'@odata.nextLink':next.href});
 },complement:url=>{
  assert.match(url.searchParams.get('$filter'),/hasAttachments eq true/,'An unanchored general mailbox scan is unnecessary');
  const next=new URL(url);next.searchParams.set('$skiptoken','more');return Response.json({value:Array.from({length:25},(_,i)=>message('OTHER-PROJECT-'+i,{subject:'Projet BETA-99',hasAttachments:true})),'@odata.nextLink':next.href});
 },body:id=>Response.json(all.get(id)),attachments:(id,attachment)=>{
  const bytes=new TextEncoder().encode(id.startsWith('ACTIVITY-')?'Projet ALFA-26 : le rapport de travail a été rédigé et transmis.':'Projet ALFA-26 : document administratif de signature.');
  if(attachment){downloaded.push(id);return new Response(bytes);}
  listed.push(id);return Response.json({value:[{id:'document',name:'ALFA-26 compte rendu.txt',contentType:'text/plain',size:bytes.length+123,isInline:false,'@odata.type':'#microsoft.graph.fileAttachment'}]});
 }});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,{...scope,otherTerms:['BETA-99']},undefined,undefined,message=>warnings.push(message));
 assert.equal(sources.filter(source=>source.kind==='mail'&&source.title.includes('suivi administratif')).length,31);
 assert.equal(sources.filter(source=>source.kind==='file').length,8);assert.equal(downloaded.length,8);assert.ok(downloaded.every(id=>id.startsWith('ACTIVITY-')));assert.ok(listed.every(id=>id.startsWith('ACTIVITY-')));
 assert.equal(h.bodies.length,39);assert.ok(!h.bodies.some(id=>id.startsWith('OTHER-PROJECT-')));
 const discovery=h.calls.filter(call=>call.url.pathname==='/v1.0/me/mailFolders'||call.url.pathname.endsWith('/childFolders')&&!call.url.pathname.includes('/TRASH/'));
 const targetIndex=discovery.findIndex(call=>call.url.pathname.includes('/ALFA-FOLDER/')),unrelatedIndex=discovery.findIndex(call=>call.url.pathname.includes('/OTHER-'));
 assert.ok(discovery.length<=12);assert.ok(targetIndex>=0&&(unrelatedIndex<0||targetIndex<unrelatedIndex));
 assert.equal(new Set(warnings).size,warnings.length);assert.ok(warnings.length<=4);assert.ok(warnings.every(value=>value.startsWith('Recherche ciblée :')||value.includes('limite de cette recherche atteinte')));assert.ok(!warnings.some(value=>/interrompue|n’ont pas pu/.test(value)));
});

test('folder message pages rotate fairly and activity subjects precede a dense low-value folder',async t=>{
 const metadata=[],useful=anonymous('USEFUL',{parentFolderId:'SECOND',subject:'Rapport final et compte rendu transmis',hasAttachments:false});
 const h=await fixture(t,{folders:url=>Response.json({value:url.pathname==='/v1.0/me/mailFolders'?[{id:'FIRST',displayName:'ALFA-26 — Divers'},{id:'SECOND',displayName:'ALFA-26 — Rapports'}]:[]}),folderMessages:url=>{
  metadata.push(url.pathname);
  if(url.pathname.includes('/SECOND/'))return inPeriod(url,[useful]);
  const offset=Number(url.searchParams.get('$skiptoken')||0),next=new URL(url);next.searchParams.set('$skiptoken',String(offset+25));return Response.json({value:Array.from({length:25},(_,i)=>anonymous('NOISE-'+(offset+i),{parentFolderId:'FIRST',subject:'Information administrative'})),'@odata.nextLink':next.href});
 },body:id=>Response.json(id==='USEFUL'?useful:anonymous(id,{parentFolderId:'FIRST',subject:'Information administrative'}))});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,scope);
 assert.ok(metadata[0].includes('/FIRST/'));assert.ok(metadata[1].includes('/SECOND/'));assert.ok(metadata.length<=8);
 assert.ok(h.bodies.includes('USEFUL'));assert.equal(h.bodies[0],'USEFUL');assert.equal(h.bodies.length,40);assert.ok(sources.some(source=>source.title==='Rapport final et compte rendu transmis'));
});

test('a rejected folder date filter falls back inside that exact folder and sibling404cannot hide later folders',async t=>{
 const records=new Map([
  ['INSIDE',anonymous('INSIDE',{parentFolderId:'FILTER',receivedDateTime:'2026-03-31T22:30:00Z'})],
  ['INSIDE2',anonymous('INSIDE2',{parentFolderId:'FILTER'})],['GOOD',anonymous('GOOD',{parentFolderId:'GOOD'})],
  ['EARLY',anonymous('EARLY',{parentFolderId:'FILTER',receivedDateTime:'2026-03-31T21:59:00Z'})],['LATE',anonymous('LATE',{parentFolderId:'FILTER',receivedDateTime:'2026-04-01T22:01:00Z'})],
  ['WRONG-PARENT',message('WRONG-PARENT',{parentFolderId:'INBOX'})]
 ]),warnings=[];
 const h=await fixture(t,{folders:url=>Response.json({value:url.pathname==='/v1.0/me/mailFolders'?['FILTER','MISSING','GOOD'].map(id=>({id,displayName:'ALFA-26 — '+id})):[]}),folderMessages:url=>{
  if(url.pathname.includes('/MISSING/'))return Response.json({error:'fictitious'},{status:404});
  if(url.pathname.includes('/GOOD/'))return inPeriod(url,[records.get('GOOD')]);
  assert.ok(url.pathname.includes('/FILTER/'));
  if(url.searchParams.has('$filter'))return Response.json({error:{code:'InefficientFilter'}},{status:400});
  assert.equal(url.searchParams.get('$orderby'),'receivedDateTime desc');assert.equal(url.searchParams.get('$top'),'25');
  if(url.searchParams.has('$skiptoken'))return Response.json({value:[records.get('INSIDE2')]});
  const next=new URL(url);next.searchParams.set('$skiptoken','next');return Response.json({value:['INSIDE','EARLY','LATE','WRONG-PARENT'].map(id=>records.get(id)),'@odata.nextLink':next.href});
 },body:id=>Response.json(records.get(id))});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,scope,undefined,undefined,value=>warnings.push(value));
 assert.equal(sources.length,3);assert.deepEqual([...h.bodies].sort(),['GOOD','INSIDE','INSIDE2']);assert.ok(sources.every(source=>source.date==='2026-04-01'&&source.projectEvidence?.kind==='folder'));
 const requests=h.calls.filter(call=>/\/mailFolders\/[^/]+\/messages$/.test(call.url.pathname));assert.equal(requests.length,5);assert.ok(requests.filter(call=>!call.url.searchParams.has('$filter')).every(call=>call.url.pathname==='/v1.0/me/mailFolders/FILTER/messages'));
 assert.ok(warnings.some(value=>value.includes('HTTP 404')));assert.ok(warnings.some(value=>value.includes('contrôle local de la période')));assert.ok(!warnings.some(value=>value.includes('certains dossiers du projet n’ont pas pu')));assert.doesNotMatch(JSON.stringify(warnings),/FILTER|MISSING|GOOD|example\.test/);
});

test('a stale child folder or unsafe folder pagination is isolated without following a broader mailbox link',async t=>{
 const h=await fixture(t,{folders:url=>url.pathname==='/v1.0/me/mailFolders'?Response.json({value:[{id:'BAD',displayName:'ALFA-26 — Ancien',childFolderCount:1},{id:'GOOD',displayName:'ALFA-26 — Actuel'}]}):Response.json({error:'fictitious'},{status:404}),folderMessages:url=>{
  const id=url.pathname.includes('/BAD/')?'BAD':'GOOD';return Response.json({value:[anonymous(id,{parentFolderId:id})],...(id==='BAD'?{'@odata.nextLink':'https://graph.microsoft.com/v1.0/me/messages?$top=25'}:{})});
 },body:id=>Response.json(anonymous(id,{parentFolderId:id}))});
 await h.connect();const warnings=[],sources=await h.api.searchReportOutlook(h.transport,scope,undefined,undefined,value=>warnings.push(value));
 assert.equal(sources.length,2);assert.deepEqual([...h.bodies].sort(),['BAD','GOOD']);assert.ok(warnings.some(value=>value.includes('branche de dossiers')&&value.includes('HTTP 404')));assert.ok(warnings.some(value=>value.includes('Les autres dossiers ont été poursuivis')));
 assert.ok(h.calls.filter(call=>call.url.pathname==='/v1.0/me/messages').every(call=>call.url.searchParams.has('$filter')||call.url.searchParams.has('$search')));
});

test('failed filter and fallback requests count against the existing8folder20metadata request caps',async t=>{
 const h=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?[message('DIRECT')]:[]}),folders:url=>Response.json({value:url.pathname==='/v1.0/me/mailFolders'?Array.from({length:8},(_,i)=>({id:'F'+i,displayName:'ALFA-26 — Dossier '+i})):[]}),folderMessages:()=>Response.json({error:'fictitious'},{status:400})});
 await h.connect();const warnings=[],sources=await h.api.searchReportOutlook(h.transport,scope,undefined,undefined,value=>warnings.push(value));assert.equal(sources.length,1);
 const folders=h.calls.filter(call=>/\/mailFolders\/[^/]+\/messages$/.test(call.url.pathname)),metadata=h.calls.filter(call=>/\/messages$/.test(call.url.pathname));
 assert.equal(folders.length,8);assert.equal(folders.filter(call=>call.url.searchParams.has('$filter')).length,4);assert.equal(folders.filter(call=>!call.url.searchParams.has('$filter')).length,4);assert.ok(metadata.length<=20);assert.equal(new Set(warnings).size,warnings.length);
});

test('unfiltered fallback pagination cannot remove its order or reintroduce a query, while another folder continues',async t=>{
 for(const mutate of [url=>url.searchParams.delete('$orderby'),url=>url.searchParams.set('$filter','isRead eq false'),url=>{url.pathname='/v1.0/me/messages';}]){
  const h=await fixture(t,{folders:url=>Response.json({value:url.pathname==='/v1.0/me/mailFolders'?['FILTER','GOOD'].map(id=>({id,displayName:'ALFA-26 — '+id})):[]}),folderMessages:url=>{
   if(url.pathname.includes('/GOOD/'))return inPeriod(url,[anonymous('GOOD',{parentFolderId:'GOOD'})]);
   if(url.searchParams.has('$filter'))return Response.json({error:'fictitious'},{status:400});
   const next=new URL(url);mutate(next);return Response.json({value:[anonymous('FILTER',{parentFolderId:'FILTER'})],'@odata.nextLink':next.href});
  },body:id=>Response.json(anonymous(id,{parentFolderId:id}))});
  await h.connect();assert.equal((await h.api.searchReportOutlook(h.transport,scope)).length,2);assert.equal(h.calls.filter(call=>call.url.pathname==='/v1.0/me/mailFolders/FILTER/messages').length,2);assert.ok(h.bodies.includes('GOOD'));
 }
});

test('authorization, session change and caller cancellation during folder fallback remain fatal despite earlier direct results',async t=>{
 for(const mode of [401,403,'session','cancel']){
  const controller=new AbortController();const h=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?[message('DIRECT')]:[]}),folders:url=>Response.json({value:url.pathname==='/v1.0/me/mailFolders'?['FILTER','GOOD'].map(id=>({id,displayName:'ALFA-26 — '+id})):[]}),folderMessages:(url,init,control)=>{
   if(url.searchParams.has('$filter'))return Response.json({error:'fictitious'},{status:400});
   if(typeof mode==='number')return Response.json({error:'fictitious'},{status:mode});
   if(mode==='session'){control.setUser(bob);return Response.json({value:[]});}
   controller.abort(new Error('Cancelled during folder fallback'));return Response.json({value:[]});
  }});
  await h.connect();await assert.rejects(h.api.searchReportOutlook(h.transport,scope,controller.signal),error=>typeof mode==='number'?error.status===mode:mode==='session'?error.code==='REPORT_SESSION_CHANGED':error===controller.signal.reason);
  assert.ok(!h.calls.some(call=>call.url.pathname==='/v1.0/me/mailFolders/GOOD/messages'));
 }
});

test('precise work topics in empty mail bodies remain scoped evidence without fabricating text or a completed actor claim',async t=>{
 const records=[anonymous('CRF',{parentFolderId:'PROJECT',subject:'CRF semestre 4',uniqueBody:{contentType:'text',content:''}}),anonymous('REN',{parentFolderId:'PROJECT',subject:'Rendicontazione',uniqueBody:{contentType:'text',content:''}}),anonymous('GENERIC',{parentFolderId:'PROJECT',subject:'Information',uniqueBody:{contentType:'text',content:''}}),anonymous('OUTSIDE',{parentFolderId:'PROJECT',subject:'CRF semestre 4',receivedDateTime:'2026-04-02T10:00:00Z',uniqueBody:{contentType:'text',content:''}})];
 const h=await fixture(t,{folders:url=>Response.json({value:url.pathname==='/v1.0/me/mailFolders'?[{id:'PROJECT',displayName:'ALFA-26'}]:[]}),folderMessages:url=>inPeriod(url,records),body:id=>Response.json(records.find(record=>record.id===id))});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,scope);
 assert.deepEqual(sources.map(source=>source.title).sort(),['CRF semestre 4','Rendicontazione']);assert.ok(sources.every(source=>source.text===''&&source.direction==='received'&&source.date==='2026-04-01'&&source.projectEvidence?.kind==='folder'));assert.ok(!h.bodies.includes('OUTSIDE'));
});

const waitForAbort=init=>new Promise((_,reject)=>{
 const hold=setTimeout(()=>reject(new Error('Synthetic abort was not propagated')),1500);
 const aborted=()=>{clearTimeout(hold);reject(init.signal.reason);};
 if(init.signal.aborted)aborted();else init.signal.addEventListener('abort',aborted,{once:true});
});
const lastIsComplement=calls=>{const url=calls.at(-1)?.url;return url?.pathname==='/v1.0/me/messages'&&url.searchParams.has('$filter');};
const directPage=url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?[message('DIRECT')]:[]});

test('collection expiry with verified bodies permits one fresh final session HTTP check at its normal duration',async t=>{
 let finalChecks=0;const warnings=[],progress=[];
 const h=await fixture(t,{timing:{collection:80,final:5},page:directPage,complement:(_,init)=>waitForAbort(init),session:async({calls})=>{
  if(lastIsComplement(calls)){finalChecks++;await new Promise(resolve=>setTimeout(resolve,30));}
 }});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,scope,undefined,value=>progress.push(value),value=>warnings.push(value));
 assert.equal(sources.length,1);assert.equal(finalChecks,1,'Finalization performs one new session validation, not two checks under one five-second timer');assert.ok(warnings.some(value=>value.includes('durée maximale')));assert.equal(progress.at(-1).phase,'complete');
});

test('a collection deadline that expires after the try cannot cancel final session validation',async t=>{
 let postComplement=0;const warnings=[];
 const h=await fixture(t,{timing:{collection:60,final:5},page:directPage,session:async({calls})=>{
  if(lastIsComplement(calls)&&++postComplement===2)await new Promise(resolve=>setTimeout(resolve,90));
 }});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,scope,undefined,undefined,value=>warnings.push(value));
 assert.equal(sources.length,1);assert.equal(postComplement,2,'One check completes the Graph response and one fresh check finalizes the result');assert.deepEqual(warnings,[],'A finished collection is not reported as incomplete merely because its obsolete timer fires during finalization');
});

test('an aborted collection session flight is never reused as the final identity check',async t=>{
 let postComplement=0,release;const h=await fixture(t,{timing:{collection:70,final:5},page:directPage,session:({calls})=>{
  if(lastIsComplement(calls)&&++postComplement===1)return new Promise(resolve=>{release=resolve;});
 }});
 await h.connect();try{const sources=await h.api.searchReportOutlook(h.transport,scope);assert.equal(sources.length,1);assert.equal(postComplement,2);assert.equal(typeof release,'function');}finally{release?.();}
});

test('caller cancellation or identity change during the slow final check cannot publish preserved sources',async t=>{
 for(const mode of ['cancel','session']){
  const controller=new AbortController(),progress=[];
  const h=await fixture(t,{timing:{collection:60,final:5},page:directPage,complement:(_,init)=>waitForAbort(init),session:async({calls,setUser})=>{
   if(!lastIsComplement(calls))return;
   if(mode==='cancel')setTimeout(()=>controller.abort(new Error('Cancelled during final session')),5);
   await new Promise(resolve=>setTimeout(resolve,20));if(mode==='session')setUser(bob);
  }});
  await h.connect();await assert.rejects(h.api.searchReportOutlook(h.transport,scope,controller.signal,value=>progress.push(value)),error=>mode==='cancel'?error===controller.signal.reason:error.code==='REPORT_SESSION_CHANGED');assert.ok(!progress.some(value=>value.phase==='complete'));
 }
});

test('one slow body cannot discard successful siblings; exact scoped topics stay empty unchecked evidence',async t=>{
 const values=[message('GOOD'),message('SLOW',{subject:'ALFA-26 — CRF semestre 4'}),message('GENERIC',{subject:'Projet ALFA-26'})],warnings=[];
 const h=await fixture(t,{timing:{collection:500,request:30},page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?values:[]}),body:(id,_,init)=>id==='GOOD'?Response.json(message(id)):waitForAbort(init)});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,scope,undefined,undefined,value=>warnings.push(value));
 assert.equal(sources.length,2);assert.ok(sources.some(source=>source.text.includes('vérifié')));assert.ok(sources.some(source=>source.title.includes('CRF semestre 4')&&source.text===''));assert.ok(!sources.some(source=>source.title==='Projet ALFA-26'&&source.text===''));assert.equal(h.bodies.length,3);assert.ok(warnings.some(value=>value.includes('corps de mails')));assert.ok(!warnings.some(value=>value.includes('durée maximale')));
});

test('a metadata page timeout recovers only previously validated exact project work topics without extra body requests',async t=>{
 let pages=0;const h=await fixture(t,{timing:{collection:500,request:25},page:(url,init)=>{
  if(++pages>1)return waitForAbort(init);
  const next=new URL(url);next.searchParams.set('$skiptoken','slow');return Response.json({value:[message('TOPIC',{subject:'ALFA-26 — CRF semestre 4'}),message('GENERIC'),message('TRASH',{subject:'ALFA-26 — CRF',parentFolderId:'TRASH'}),message('LATE',{subject:'ALFA-26 — CRF',receivedDateTime:'2026-04-02T10:00:00Z'})],'@odata.nextLink':next.href});
 }});
 await h.connect();const warnings=[],sources=await h.api.searchReportOutlook(h.transport,scope,undefined,undefined,value=>warnings.push(value));assert.equal(sources.length,1);assert.equal(sources[0].title,'ALFA-26 — CRF semestre 4');assert.equal(sources[0].text,'');assert.equal(h.bodies.length,0);assert.ok(warnings.some(value=>value.includes('collecte Outlook a été interrompue')));
});

test('authorization refusals beat a simultaneous collection expiry and no provisional source escapes',async t=>{
 for(const status of [401,403]){
  const h=await fixture(t,{timing:{collection:50},page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?[message('DENIED',{subject:'ALFA-26 — CRF'}),message('GOOD')]:[]}),body:id=>id==='GOOD'?Response.json(message(id)):new Promise(resolve=>setTimeout(()=>resolve(Response.json({error:'fictitious'},{status})),65))});
  await h.connect();await assert.rejects(h.api.searchReportOutlook(h.transport,scope),error=>error.status===status);
 }
});

test('late404410and authoritative rival or out-of-period bodies cannot reappear through metadata recovery',async t=>{
 const ids=['GOOD','RIVAL','LATE','GENERIC','MISSING','GONE'];
 const h=await fixture(t,{timing:{collection:55},page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?ids.map(id=>message(id,{subject:'ALFA-26 — CRF semestre 4'})):[]}),body:id=>{
  if(id==='MISSING'||id==='GONE')return new Promise(resolve=>setTimeout(()=>resolve(Response.json({error:'fictitious'},{status:id==='MISSING'?404:410})),70));
  if(id==='RIVAL')return Response.json(message(id,{subject:'CRF semestre 4',uniqueBody:{contentType:'text',content:'Projet BETA-99 : dossier transmis.'}}));
  if(id==='LATE')return Response.json(message(id,{receivedDateTime:'2026-04-02T10:00:00Z'}));
  if(id==='GENERIC')return Response.json(message(id,{subject:'Information',uniqueBody:{contentType:'text',content:'Message sans projet.'}}));
  return Response.json(message(id,{subject:'ALFA-26 — CRF valide'}));
 }});
 await h.connect();const sources=await h.api.searchReportOutlook(h.transport,{...scope,otherTerms:['BETA-99']});assert.equal(sources.length,1);assert.equal(sources[0].title,'ALFA-26 — CRF valide');assert.equal(h.bodies.length,6);
});

test('only simultaneous session requests coalesce; the four-body batch still validates both sides without a TTL cache',async t=>{
 const controller=new AbortController();let phase='',batchChecks=0,totalChecks=0;
 const h=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?Array.from({length:4},(_,i)=>message('B'+i)):[]}),session:async()=>{
  totalChecks++;if(phase==='reading'){batchChecks++;await new Promise(resolve=>setTimeout(resolve,5));}
 }});
 await h.connect();await assert.rejects(h.api.searchReportOutlook(h.transport,scope,controller.signal,value=>{phase=value.phase;if(value.phase==='reading'&&value.read===4)controller.abort(new Error('Batch checked'));}),error=>error===controller.signal.reason);
 assert.equal(h.bodies.length,4);assert.equal(batchChecks,2,'Four before/after checks share only two strictly simultaneous HTTP flights');assert.ok(totalChecks>batchChecks+5,'Sequential identity and page checks still issue fresh validations');
});

test('a delayed401from an earlier search cannot clear a newly connected Outlook identity',async t=>{
 let release;const h=await fixture(t,{page:directPage,body:()=>new Promise(resolve=>{release=()=>resolve(Response.json({error:'fictitious'},{status:401}));})});
 await h.connect();const old=h.api.searchReportOutlook(h.transport,scope);while(!release)await new Promise(resolve=>setImmediate(resolve));
 await h.api.connectReportOutlook(h.transport);release();await assert.rejects(old,error=>error.code==='REPORT_SESSION_CHANGED');assert.deepEqual(await h.api.reportOutlookConnection(h.transport),{email:alice});
});

test('mixed portfolio minutes contribute only their individually headed target section, never the contacts or activity of a neighbour',async t=>{
 const scoped={...scope,otherTerms:['BETA-99']};
 const own='Projet ALFA-26\n01/04/2026 — CDInnov a participé au COPIL du semestre.';
 const rival='Projet BETA-99\nNous avons déposé le rapport et obtenu la certification.';
 const all=own+'\n'+rival;
 const rows=new Map([
  ['MAIL',message('MAIL',{subject:'CR multiprojets',uniqueBody:{contentType:'text',content:all}})],
  ['ATT',anonymous('ATT',{hasAttachments:true})],
  ['ARCHIVE',message('ARCHIVE',{subject:'Relevé AMO ALFA-26 de l’année antérieure'})]
 ]);
 const h=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?[...rows.values()]:[]}),body:id=>Response.json(rows.get(id)),attachments:(id,attachment)=>{
  const bytes=new TextEncoder().encode(rival+'\n'+own);
  return attachment?new Response(bytes):Response.json({value:[{id:'doc',name:'CR multiprojets.txt',contentType:'text/plain',size:bytes.length,isInline:false,'@odata.type':'#microsoft.graph.fileAttachment'}]});
 }});
 await h.connect();
 const sources=await h.api.searchReportOutlook(h.transport,scoped);
 assert.deepEqual(sources.map(source=>source.kind).sort(),['file','mail']);
 assert.ok(sources.every(source=>source.text===own));
 assert.equal(sources.find(s=>s.kind==='file').projectEvidence.reference,'ALFA-26');
 assert.doesNotMatch(JSON.stringify(sources),/BETA-99|certification|Relevé AMO/);
});

test('file hints are derived only from scoped visible text and legible Microsoft links; URLs and sharing secrets never enter the evidence',async t=>{
 const scoped={...scope,otherTerms:['BETA-99']};
 const links={
  file:'https://demo.sharepoint.com/sites/fiction/Documents/CR%20du%20COPIL.docx?authkey=secret-one',
  query:'https://demo-my.sharepoint.com/personal/user/_layouts/15/Doc.aspx?file=Annexe%20S4.xlsx&amp;access_token=secret-two',
  other:'https://evil.example/Invisible-externe.pdf?token=secret-three',
  opaque:'https://1drv.ms/x/s!x1?e=secret-four'
 };
 const html='<p>Projet ALFA-26</p><p>Nous avons préparé le dossier. '+Object.values(links).map(link=>'<a href="'+link+'">ouvrir</a>').join(' ')+' Voir également « Budget S4.xlsx » et PV_S4.pdf.</p>'
  +'<p>Projet BETA-99</p><p>Nous avons vérifié <a href="https://demo.sharepoint.com/Documents/RapportVoisin.docx?token=secret-five">le rapport</a>.</p>'
  +'<p>De : ancien@example.test</p><p>Envoyé : 2020-01-01</p><p>EOLE : « ANCIEN.pdf »</p>';
 const row=message('FILES',{subject:'Compte rendu commun https://example.test/?auth=secret-subject',uniqueBody:{contentType:'html',content:html}});
 const h=await fixture(t,{page:url=>Response.json({value:JSON.parse(url.searchParams.get('$search')).startsWith('received')?[row]:[]}),body:()=>Response.json(row)});
 await h.connect();
 const [source,...rest]=await h.api.searchReportOutlook(h.transport,scoped);
 assert.deepEqual(rest,[]);assert.ok(source);
 assert.deepEqual(new Set(source.fileHints),new Set(['CR du COPIL.docx','Annexe S4.xlsx','Budget S4.xlsx','PV_S4.pdf']));
 assert.match(source.text,/lien masqué/);
 assert.doesNotMatch(JSON.stringify(source),/https?:|sharepoint|secret-|Invisible|RapportVoisin|ANCIEN|⟦/i);
 assert.ok(h.calls.every(call=>call.url.origin==='https://graph.microsoft.com'&&call.url.pathname.startsWith('/v1.0/me')));
});

test('the shared reader keeps the same guards: own connection, GET /me only, bounded pages, no result after a session switch',async t=>{
 const signal=new AbortController().signal,search=outlook=>{const ids=[];return outlook.search('from:example.test','id',{pages:2,size:25},items=>ids.push(...items.map(item=>item.id))).then(limited=>({ids,limited}));};
 const h=await fixture(t,{page:url=>{const n=Number(url.searchParams.get('$skiptoken')||0),next=new URL(url);next.searchParams.set('$skiptoken',String(n+1));return Response.json({value:[message('M'+n)],...(n<9?{'@odata.nextLink':next.href}:{})});}});
 await assert.rejects(h.api.readOutlook(h.transport,search,signal,60000),/Connectez votre compte/);assert.equal(h.calls.length,0);
 await h.connect();assert.deepEqual(await h.api.readOutlook(h.transport,search,signal,60000),{ids:['M0','M1'],limited:true});
 await h.api.readOutlook(h.transport,async outlook=>{assert.deepEqual([...outlook.excluded].sort(),['DRAFTS','JUNK','OUTBOX','TRASH','TRASH-CHILD']);assert.equal(outlook.sent,'SENT');assert.ok(!JSON.stringify(outlook).includes('TOKEN'));for(const path of ['/users/bob/messages','/me/../users/bob','https://evil.test/me'])await assert.rejects(outlook.get(path),/non autorisée/);},signal,60000);
 const outside=await fixture(t,{page:()=>Response.json({value:[],'@odata.nextLink':'https://graph.microsoft.com/v1.0/users/bob/messages?$search=x'})});await outside.connect();await assert.rejects(outside.api.readOutlook(outside.transport,search,signal,60000),/Pagination/);
 const switched=await fixture(t,{page:(_,__,control)=>{control.setUser(bob);return Response.json({value:[message('STALE')]});}});await switched.connect();await assert.rejects(switched.api.readOutlook(switched.transport,search,signal,60000),{code:'REPORT_SESSION_CHANGED'});
 const stopped=new AbortController(),cancelled=await fixture(t,{page:()=>{stopped.abort();return Response.json({value:[]});}});await cancelled.connect();await assert.rejects(cancelled.api.readOutlook(cancelled.transport,search,stopped.signal,60000),{name:'AbortError'});
});
