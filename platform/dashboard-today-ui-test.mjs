// The "Aujourd'hui" column against awkward calendars. Mounts the built component alone, with synthetic records.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
import {ui} from './ui-settle.mjs';
const require=createRequire(process.env.PLAYWRIGHT_PACKAGE||import.meta.url);
const {chromium}=require('playwright');
const root=fileURLToPath(new URL('../',import.meta.url));
const mime={'.js':'application/javascript','.css':'text/css'};
const server=createServer(async(req,res)=>{
 try{const name=new URL(req.url,'http://localhost').pathname;
  if(name==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end('<!doctype html><html lang="fr"><link rel="stylesheet" href="/platform/dashboard.css"><body><div id="root"></div></body></html>');}
  const file=path.join(root,name);if(!file.startsWith(root+'platform'+path.sep))throw Error('outside');
  const body=await readFile(file);res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(body);
 }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})}),errors=[];
try{
 const context=await browser.newContext({viewport:{width:1300,height:900},locale:'fr-FR',timezoneId:'Europe/Paris'}),page=await context.newPage();
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('404'))errors.push(m.text());});
 await page.clock.install({time:new Date('2026-12-23T22:57:00Z')});await page.goto(base); // 23:57 in Paris
 await page.evaluate(async()=>{
  const leave=(memberId,type,start,end,startHalf='AM',endHalf='PM',status='Validé')=>({id:memberId+type+start,memberId,name:memberId,type,status,start,end,days:1,startHalf,endHalf});
  window.records={leaves:[leave('Ana','Congés payés','2026-12-23','2026-12-23','PM'),leave('Ana','RTT','2026-12-23','2026-12-23','AM','AM'),leave('Bob','RTT','2026-12-21','2026-12-23','AM','AM'),
    leave('Cy','RTT','2026-12-23','2026-12-24','PM'),leave('Dan','Congés payés','2026-12-24','2026-12-24')],
   trips:[{id:'long',title:'Mission',location:'Gênes',start:'2026-12-21',end:'2026-12-31',memberIds:['Eve']},{id:'short',title:'Réunion',location:'Bastia',start:'2026-12-23',end:'2026-12-23',memberIds:['Eve']}]};
  window.crowd=[];window.fail=false;window.loads=[];window.opened=[];
  const {mountDashboard}=await import('/platform/dashboard.js');
  mountDashboard(document.getElementById('root'),{open:a=>{opened.push(a);},load:window.read=async weekStart=>{loads.push(weekStart);if(window.fail)throw new Error('panne');
   const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),end=new Date(Date.parse(weekStart)+6*864e5).toISOString().slice(0,10);
   const on=x=>x.start<=today&&x.end>=today,inWeek=x=>x.start<=end&&x.end>=weekStart;
   return {generatedAt:new Date().toISOString(),weekStart,today,admin:true,members:['Ana','Bob','Cy','Dan','Eve'].map(id=>({id,name:id,email:''})),leaves:records.leaves.filter(inWeek),trips:records.trips.filter(inWeek),
    counts:{leaveToday:new Set(records.leaves.filter(on).map(l=>l.memberId)).size,travelToday:new Set(records.trips.filter(on).flatMap(t=>t.memberIds)).size,pending:window.crowd.length},pending:window.crowd,invoices:[],expenses:[]};}});
 });
 const people=kind=>()=>page.locator('.is-'+kind+' .db-away').evaluateAll(nodes=>nodes.map(n=>[n.querySelector('strong').textContent,...[...n.querySelectorAll('small')].map(s=>s.textContent.replaceAll('\u00a0',' '))]));
 // Two absences on one day, half-day limits, overlapping trips.
 await ui.deepEqual(people('leave'),[['Bob','RTT, matin'],['Ana','RTT, matin','Congés payés, après-midi'],['Cy','RTT, dès l’après-midi, jusqu’au 24 déc.']]);
 await ui.deepEqual(people('trip'),[['Eve','Mission, Gênes, jusqu’au 31 déc.','Réunion, Bastia, aujourd’hui']]);
 // Another week: today's names stay, follow a refresh, and the title carries both years.
 await page.getByRole('button',{name:'Semaine suivante',exact:true}).click();
 await ui.match(()=>page.locator('.db-panel-head p').innerText(),/28 déc\. 2026 – 3 janv\. 2027/);await ui.equal(async()=>(await people('leave')()).length,3);
 await page.evaluate(()=>{records.leaves=records.leaves.filter(l=>l.memberId!=='Bob').concat({...records.leaves[0],id:'swap',memberId:'Dan',type:'RTT'});});
 await page.getByRole('button',{name:'Actualiser',exact:true}).click();
 await ui.deepEqual(async()=>(await people('leave')()).map(p=>p[0]),['Ana','Cy','Dan']);
 // Midnight: the names follow the date without any action.
 await page.getByRole('button',{name:'Aujourd’hui',exact:true}).click();await ui.ok(async()=>await page.locator('.db-timeline .is-today').count()>0);
 await page.clock.fastForward(4*60_000);
 await ui.deepEqual(people('leave'),[['Cy','RTT, aujourd’hui'],['Dan','Congés payés, aujourd’hui']]);
 // Mobile: a filter never claims that someone on leave has nothing planned.
 await page.setViewportSize({width:390,height:900});await ui.match(()=>page.locator('.db-mobile-planning').innerText(),/Rien de prévu cette semaine : Bob/);
 await page.getByRole('button',{name:'Déplacements',exact:true}).click();await ui.equal(async()=>(await page.locator('.db-mobile-planning').innerText()).includes('Rien de prévu'),false);
 await page.locator('.is-leave .db-away').first().click();await ui.deepEqual(()=>page.evaluate(()=>opened),[{kind:'agenda',date:'2026-12-24',memberId:'Cy'}]);
 // Keyboard focus stays put while a week or a refresh loads, and after a failed read is retried.
 await page.setViewportSize({width:1300,height:900});const focused=()=>page.evaluate(()=>document.activeElement?.getAttribute('aria-label')||document.activeElement?.textContent);
 await page.getByRole('button',{name:'Semaine précédente',exact:true}).focus();await page.keyboard.press('Enter');await ui.match(()=>page.locator('.db-panel-head p').innerText(),/14 déc/);assert.equal(await focused(),'Semaine précédente');
 await page.evaluate(()=>{fail=true;});await page.getByRole('button',{name:'Actualiser',exact:true}).click();await page.getByRole('alert').waitFor();
 await page.evaluate(()=>{fail=false;});await page.getByRole('button',{name:'Réessayer',exact:true}).focus();await page.keyboard.press('Enter');await ui.equal(()=>page.getByRole('alert').count(),0);await ui.equal(focused,'Actualiser');
 // A crowded day: five names, the rest on demand. Each request button says whose request it opens.
 await page.evaluate(()=>{const ids=Array.from({length:9},(_,i)=>'Pers'+i);records.trips=[{id:'all',title:'Séminaire',location:'Corte',start:'2026-12-24',end:'2026-12-24',memberIds:ids}];
  crowd=ids.map(id=>({id:'leave:["'+id+'","Congés payés"]',memberId:id,name:id,type:'Congés payés',status:'En attente',start:'2027-01-04',end:'2027-01-05',days:2,startHalf:'AM',endHalf:'PM'}));});
 await page.getByRole('button',{name:'Actualiser',exact:true}).click();await ui.equal(()=>page.locator('.is-trip .db-away').count(),5);await ui.equal(()=>page.locator('.db-request').count(),5);
 await page.locator('.is-pending').getByRole('button',{name:'Afficher les 4 autres',exact:true}).click();await ui.equal(()=>page.locator('.db-request').count(),9);
 await ui.match(()=>page.locator('.db-request button').first().evaluate(b=>document.getElementById(b.getAttribute('aria-describedby'))?.textContent),/Pers0, Congés payés/);
 // Nothing could be read at opening: only the message remains, and a successful retry hands the keyboard over.
 await page.evaluate(async()=>{fail=true;document.getElementById('root').remove();const root=document.body.appendChild(document.createElement('div'));const {mountDashboard}=await import('/platform/dashboard.js');const read=window.read;mountDashboard(root,{open(){},load:read});});
 await page.getByRole('alert').waitFor();assert.equal(await page.locator('.db-today').count(),0);
 const again=page.getByRole('button',{name:'Réessayer',exact:true});await again.focus();const before=await page.evaluate(()=>loads.length);await page.keyboard.press('Enter');await ui.equal(()=>page.evaluate(()=>loads.length),before+1);await again.waitFor();assert.equal(await focused(),'Réessayer');
 await page.evaluate(()=>{fail=false;});await page.keyboard.press('Enter');await page.locator('.db-today').waitFor();await ui.equal(focused,'Actualiser');
 assert.deepEqual(errors,[]);console.log('Today column: half days, several absences, week browsing, refresh, midnight, mobile filter, focus and crowded days passed.');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
