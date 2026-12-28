// Saves, leave periods and expense numbers, from the screen to the local server.
import assert from 'node:assert/strict';
import {start} from './portal-browser-fixture.mjs';
import {ui} from './ui-settle.mjs';
const half=(id,matricule,date,part,statut,extra={})=>({id,matricule,date,half:part,type:'Congés payés',statut,...extra});
const h=await start(f=>{
 f.notesFrais[1].numero=15;f.notesFrais[1].statut='Payée';
 f.notesFrais[1].lignes=[{id:'l1',date:'2026-12-02',categorie:'Hébergement',description:'Séminaire',montant:1234.56}];
 f.conges=[half('v1','004','2027-03-01','AM','Validé'),...['p1','p2','p3'].map((id,i)=>half(id,'004',i?'2027-03-02':'2027-03-01',i===1?'AM':'PM','En attente',{type:'Autre'}))];
 for(const day of ['2026-12-30','2026-12-31','2027-01-04'])for(const part of ['AM','PM'])f.conges.push(half('y'+day+part,'005',day,part,'En attente',{req:'r1'}));
 for(const part of ['AM','PM'])f.conges.push(half('y2027-01-01'+part,'005','2027-01-01',part,'En attente',{req:'r1'}),half('cet'+part,'005','2026-11-02',part,'Validé',{type:'Jour CET'}));
});
const failPatch=(count=1)=>{h.hooks.before=request=>request.method==='PATCH'&&count-->0?'drop':null;};
const employee=async mat=>(await h.doc()).salaries.find(s=>s.matricule===mat);
try{
 const page=await h.open(0),pill=page.locator('#syncTxt'),saved=()=>ui.equal(()=>pill.textContent(),'Synchronisé');
 const confirm=()=>page.locator('#cYes').click();

 // Leave: the period is the one shown, and nothing else on the same dates.
 await page.evaluate(()=>{setView('agenda');congeDayMenu('2027-03-01');});
 await page.getByRole('button',{name:'Retirer toute la période'}).click();await confirm();
 await ui.deepEqual(async()=>(await h.doc()).conges.filter(c=>c.matricule==='004').map(c=>c.id),['v1']);
 await page.evaluate(()=>congeDayMenu('2026-12-30'));
 await ui.match(()=>page.locator('#overlay').textContent(),/30\/12\/2026 au 04\/01\/2027/);
 await page.getByRole('button',{name:'Valider toute la période'}).click();
 await ui.equal(async()=>(await h.doc()).conges.filter(c=>c.req==='r1'&&c.statut==='Validé').length,8);
 await ui.match(()=>h.hooks.notifications.at(-1)?.html||'',/du 30\/12\/2026 au 04\/01\/2027.*3 jour\(s\) posé\(s\), 5 décompté\(s\)/);
 console.log('OK Leave periods keep other requests and cross New Year');

 // A brief failure is retried without any further action, with its notification.
 failPatch();const sent=h.hooks.notifications.length;
 await page.evaluate(()=>{salByMat('004').commentaire='après une coupure';save();notify('Essai fictif','<p>Essai</p>');});
 await ui.match(()=>pill.textContent(),/nouvel essai/);assert.equal(h.hooks.notifications.length,sent);
 await ui.equal(async()=>(await employee('004')).commentaire,'après une coupure');await saved();
 await ui.equal(()=>h.hooks.notifications.length,sent+1);
 console.log('OK An interrupted save resumes, then its notification leaves once');

 // An edit made while the data are being reloaded is kept.
 let answer;const held=new Promise(done=>answer=done);
 h.hooks.before=async(request,url)=>{if(request.method==='GET'&&url.pathname==='/api/v1/portal')await held;};
 await page.evaluate(()=>{cloudSyncNow();});await ui.equal(()=>pill.textContent(),'Chargement…');
 await page.evaluate(()=>{salByMat('004').commentaire='pendant le rechargement';save();});
 await page.waitForTimeout(1000);answer();
 await ui.equal(async()=>(await employee('004')).commentaire,'pendant le rechargement');await saved();
 assert.equal(await page.evaluate(()=>salByMat('004').commentaire),'pendant le rechargement');h.hooks.before=null;
 console.log('OK An edit made during a reload is saved');

 // Imported invoices: one form, one invoice; the project code is optional.
 await page.evaluate(()=>setView('facturier','factures'));
 const invoice=async values=>{await page.evaluate(()=>openFacture());await page.locator('#fvHT').waitFor();for(const [id,value]of Object.entries(values))await page.fill('#'+id,value);await page.locator('#fvSave').click();};
 failPatch();await invoice({fvNum:'TEST-1',fvDate:'2026-12-20',fvCode:'A(1) & B',fvHT:'100',fvTTC:'120'});
 await page.locator('#financeEditorRoot [role=alert]').waitFor();await page.locator('#fvSave').click();
 await page.locator('#financeEditorRoot').waitFor({state:'detached'});
 await invoice({fvNum:'TEST-2',fvDate:'2026-12-20',fvHT:'50',fvTTC:'60'});await page.locator('#financeEditorRoot').waitFor({state:'detached'});
 await ui.deepEqual(async()=>(await h.doc()).factures.filter(f=>/^TEST/.test(f.number)).map(f=>[f.number,Number(f.ht)]).sort(),[['TEST-1',100],['TEST-2',50]]);
 // A refused invoice stays in its form and leaves later saves alone.
 await invoice({fvNum:'TEST-3',fvDate:'2026-12-20',fvCode:'<b>',fvHT:'10',fvTTC:'12'});
 await ui.match(()=>page.locator('#financeEditorRoot [role=alert]').textContent(),/Identifiant invalide/);
 await page.evaluate(()=>{closeModal();salByMat('004').commentaire='après un refus';save();});
 await ui.equal(async()=>(await employee('004')).commentaire,'après un refus');await saved();
 assert.equal((await h.doc()).factures.some(f=>f.number==='TEST-3'),false);
 // Same refusal after an interrupted first attempt: the invoice must not come back into the saved data.
 failPatch();await invoice({fvNum:'TEST-4',fvDate:'2026-12-20',fvCode:'<b>',fvHT:'10',fvTTC:'12'});
 await ui.match(()=>page.locator('#financeEditorRoot [role=alert]').textContent(),/pas été enregistrée/);await page.locator('#fvSave').click();
 await ui.match(()=>page.locator('#financeEditorRoot [role=alert]').textContent(),/Identifiant invalide/);
 await page.evaluate(()=>{closeModal();salByMat('004').commentaire='après deux essais';save();});
 await ui.equal(async()=>(await employee('004')).commentaire,'après deux essais');await saved();
 console.log('OK Imported invoices: no duplicate after a retry, optional code, isolated refusal');

 // Paid notes are read-only outside accounting.
 const paid=(await h.doc()).notesFrais.find(n=>n.numero===15);
 await page.evaluate(id=>{setView('notesfrais');delNoteFrais(id);},paid.id);
 assert.equal(await page.locator('#cYes').count(),0);await ui.match(()=>page.locator('#toast').textContent(),/comptabilité/);
 await page.evaluate(id=>openNoteFrais(id),paid.id);await page.getByText('Note payée : consultation seule').waitFor();
 assert.equal(await page.getByRole('button',{name:'Enregistrer',exact:true}).count(),0);
 const pdfText=await page.evaluate(async id=>{const lib=await loadJsPDF(),original=lib.jsPDF.API.text||lib.jsPDF.prototype.text,seen=[];const NativePDF=lib.jsPDF;lib.jsPDF=function(...args){const doc=new NativePDF(...args),text=doc.text;doc.text=function(value,...rest){seen.push(String(value));return text.call(this,value,...rest);};doc.save=()=>doc;return doc;};try{await exportNoteFraisPDF(id);}finally{lib.jsPDF=NativePDF;}return seen.join('|');},paid.id);
 assert.match(pdfText,/1 234,56 €/);assert.doesNotMatch(pdfText,/[\u202f\u00a0]/);
 await page.evaluate(()=>{nfDraft=null;nfInitial=null;closeModal();});
 console.log('OK Paid expense notes are read-only and PDF amounts are printable');

 // Old leave format, as in an old backup: overlapping periods give each half-day once.
 await page.evaluate(()=>{state.conges.push(...[['2027-03-08','2027-03-10'],['2027-03-10','2027-03-11']].map(([dateDebut,dateFin],i)=>({id:'old'+i,matricule:'004',dateDebut,dateFin,type:'Congés payés',statut:'Validé'})));migrateConges();});
 await ui.equal(async()=>(await h.doc()).conges.filter(c=>c.matricule==='004'&&c.date>='2027-03-08').length,8);await saved();
 console.log('OK Old leave periods convert without duplicates');

 // Leave, movements and notes are attributed through the employee record: it cannot go while they exist.
 const before=await h.doc();await page.evaluate(()=>{setView('parametres');delSalarie('005');});await page.locator('#toast').filter({hasText:'Passez son statut à « Sorti »'}).waitFor();assert.equal(await page.locator('#overlay.show').count(),0);
 assert.deepEqual((await h.doc()).salaries.map(s=>s.matricule),before.salaries.map(s=>s.matricule));
 console.log('OK An employee with leave, movements or notes cannot be removed');

 // Collaborator: no refused transformation, and a number that follows everyone's notes.
 const colleague=await h.open(1);
 assert.equal(await colleague.evaluate(()=>nextNumNF()),16);
 await colleague.evaluate(()=>{setView('mouvements');openMouvement();});await colleague.locator('#mType').waitFor();
 assert.equal(await colleague.locator('#mType option[value=ALIM_TRANSFO_CP]').count(),0);
 assert.deepEqual(h.errors,[]);console.log('OK Collaborator movements and expense numbers');
}finally{await h.stop();}
