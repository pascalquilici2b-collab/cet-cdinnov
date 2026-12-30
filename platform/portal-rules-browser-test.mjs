// Leave, CET, expense and form rules, from the screen to the local server.
import assert from 'node:assert/strict';
import {start} from './portal-browser-fixture.mjs';
import {ui} from './ui-settle.mjs';
const h=await start(f=>{
 const mine=f.salaries[1].matricule;
 f.conges=['AM','PM'].map(half=>({id:'cet'+half,matricule:mine,date:'2026-11-02',half,type:'Jour CET',statut:'Validé'}));
 f.mouvements=[{id:'credit',date:'2026-01-05',matricule:mine,type:'ALIM_CP',qte:3,statut:'Validé',commentaire:''},
  ...['AM','PM'].map(half=>({id:'m'+half,date:'2026-11-02',matricule:mine,type:'UTIL_CP',qte:0.5,statut:'Validé',commentaire:'Jour CET (congé)',src:'cetconge',srcConge:'cet'+half}))];
});
try{
 const mine=(await h.doc()).salaries[1].matricule;
 const saved=page=>ui.equal(()=>page.locator('#syncTxt').textContent(),'Synchronisé');
 const answers=[];const dialogs=page=>{const seen=[];page.on('dialog',d=>{seen.push(d.message());return answers.shift()===false?d.dismiss():d.accept();});return seen;};

 // A collaborator removes a validated CET day: its debit goes with it.
 const staff=await h.open(1);
 await staff.evaluate(mat=>{state.conges=conges().filter(c=>c.id!=='cetAM');save();},mine);
 await ui.deepEqual(async()=>{const d=await h.doc();return [d.conges.map(c=>c.id),d.mouvements.map(m=>m.id)];},[['cetPM'],['credit','mPM']]);
 console.log('OK Removing a CET day removes its debit');

 // Two tabs, one half-day: the second request is refused and nothing is duplicated.
 const other=await h.open(1),ask=id=>[id,mine];
 const add=(page,id)=>page.evaluate(([id,mat])=>{state.conges.push({id,matricule:mat,date:'2027-02-01',half:'AM',type:'Congés payés',statut:'En attente'});save();},ask(id));
 await add(staff,'tab1');await saved(staff);await add(other,'tab2');
 await ui.match(()=>other.locator('#syncTxt').textContent(),/Modification refusée|Conflit/);
 assert.deepEqual((await h.doc()).conges.filter(c=>c.date==='2027-02-01').map(c=>c.id),['tab1']);
 console.log('OK The same half-day cannot be recorded twice');

 // Balance: a debit above the balance is announced, and saved only when confirmed.
 const page=await h.open(0),seen=dialogs(page);
 const movement=async qte=>{await page.evaluate(()=>{setView('mouvements');openMouvement();});await page.locator('#mQte').waitFor();
  await page.selectOption('#mSal',mine);await page.selectOption('#mType','UTIL_CP');await page.fill('#mDate','2026-12-01');await page.fill('#mQte',String(qte));await page.selectOption('#mStatut','Validé');await page.evaluate(()=>saveMouvement());};
 answers.push(false);await movement(5);assert.match(seen.at(-1),/deviendrait négatif/);
 assert.equal((await h.doc()).mouvements.length,2);
 await movement(5);await ui.equal(async()=>(await h.doc()).mouvements.length,3);
 const asked=seen.length;await page.evaluate(()=>{state.mouvements=state.mouvements.filter(m=>m.qte!==5);save();});await saved(page);
 await movement(1);assert.equal(seen.length,asked);await ui.equal(async()=>(await h.doc()).mouvements.length,3);await saved(page);
 console.log('OK Negative CET balances are announced');

 // Escape and a click outside ask before losing input, and never otherwise; focus returns.
 await page.evaluate(()=>setView('mouvements'));
 const opener=page.getByRole('button',{name:/Nouveau mouvement|Ajouter/}).first();await opener.click();await page.locator('#mQte').waitFor();
 const before=seen.length;await page.keyboard.press('Escape');await ui.equal(()=>page.locator('#mQte').count(),0);assert.equal(seen.length,before);
 assert.equal(await page.evaluate(()=>document.querySelector('#portalApp').inert),false);
 await opener.click();await page.fill('#mQte','2');answers.push(false);await page.keyboard.press('Escape');
 assert.match(seen.at(-1),/perdre la saisie/);assert.equal(await page.inputValue('#mQte'),'2');
 await page.keyboard.press('Escape');await ui.equal(()=>page.locator('#mQte').count(),0);
 await page.evaluate(()=>{setView('agenda');agendaOpenEditor('trip',{start:'2026-12-28',end:'2026-12-28',participants:[]});});await page.locator('#agendaForm').waitFor();
 await page.locator('#agendaForm input').first().focus();for(let i=0;i<2;i++)await page.keyboard.press('Escape');
 await ui.equal(()=>page.locator('#agendaForm').count(),0);
 console.log('OK Unsaved input is never discarded silently');

 // Public holidays: one Thursday before a Friday holiday deducts three days, other holidays none.
 const leaveForm=async(from,to,type='Congés payés')=>{await page.evaluate(()=>openConge());await page.locator('#cgD1').waitFor();await page.locator('#cgSalChoice').click();await page.locator(`.cdi-select-option[data-value="${mine}"]`).click();await ui.equal(()=>page.locator('#cgSal').inputValue(),mine);
  await page.fill('#cgD2',to);await page.fill('#cgD1',from);await page.fill('#cgD2',to);await page.selectOption('#cgType',type);return page.locator('#cgPrev').textContent();};
 const taken=year=>page.evaluate(([mat,year])=>cpPris(mat,year),[mine,year]);
 assert.match(await leaveForm('2026-12-31','2026-12-31','Maladie'),/^1 jour\(s\) ouvré\(s\) seront posés\. /);
 await page.selectOption('#cgType','Congés payés');
 assert.match(await page.locator('#cgPrev').textContent(),/^1 jour\(s\) ouvré\(s\) seront posés, 3 jours seront décomptés/);
 await page.locator('.agenda-editor button[type=submit]').click();await saved(page);
 const thursday=async()=>(await h.doc()).conges.filter(c=>c.date>='2026-12-31'&&c.date<'2027-01-31');
 await ui.deepEqual(async()=>(await thursday()).map(c=>c.date+c.half),['2026-12-31AM','2026-12-31PM']);
 const period=()=>page.evaluate(()=>congesPeriodes(2026,'pending').filter(p=>p.to==='2026-12-31').map(p=>periodeJoursTexte(p)));
 assert.deepEqual(await period(),['1 j posé, 3 j décomptés']);assert.equal(await taken(2027),0);
 await page.evaluate(mat=>validerPeriode(mat,'2026-12-31','2026-12-31'),mine);await saved(page);
 assert.deepEqual([await taken(2026),await taken(2027)],[1,2]);
 await page.evaluate(()=>congeDayMenu('2027-01-01'));await ui.match(()=>page.locator('#overlay').textContent(),/vendredi férié décompté/);
 assert.match(await page.locator('#overlay').textContent(),/Jour férié : aucun congé à poser/);assert.equal(await page.locator('#cgdMat').count(),0);await page.evaluate(()=>closeModal());
 const csv=(await page.evaluate(()=>{const old=dl;let text='';dl=(_,body)=>{text=body;};exportCongesCSV();dl=old;return text;})).replaceAll('"','');
 assert.match(csv,/2027-01-01;Journée \(vendredi férié\);Congés payés;1;Validé/);assert.match(csv,/2027-01-02;Journée \(samedi conv\.\);Congés payés;1;Validé/);
 // The same Thursday asked in two halves: the added days belong to one request only, and messages say what is deducted.
 assert.match(await leaveForm('2026-12-24','2026-12-24'),/^1 jour.*3 jours seront décomptés\. Les demi-journées/);
 await page.selectOption('#cgH1','AM');await page.locator('.agenda-editor button[type=submit]').click();await saved(page);
 await leaveForm('2026-12-24','2026-12-24');await page.selectOption('#cgH1','PM');await ui.match(()=>page.locator('#cgPrev').textContent(),/^0,5 jour.*2,5 jours seront décomptés/);
 await page.locator('.agenda-editor button[type=submit]').click();await saved(page);
 const eve=()=>page.evaluate(()=>congesPeriodes(2026,'pending').filter(p=>p.to==='2026-12-24').map(p=>p.decompte).sort());
 assert.deepEqual(await eve(),[0.5,2.5]);
 const mails=await page.evaluate(()=>{const old=notify,sent=[];notify=(...m)=>sent.push(m[1]);validerCongesListe(conges().filter(c=>c.date==='2026-12-24'));notify=old;return sent;});
 assert.equal(mails.length<=1,true);for(const m of mails)assert.match(m,/1 jour\(s\) posé\(s\), 3 décompté\(s\)/);
 await ui.match(()=>page.locator('#toast').textContent(),/Congés validés \(1 j posé, 3 j décomptés\)/);await saved(page);assert.equal(await taken(2026),4);
 // A record without a usable date is ignored instead of breaking the screens.
 assert.equal(await page.evaluate(mat=>{const kept=state.conges;try{state.conges=[...kept,{id:'x1',matricule:mat,half:'AM',type:'Congés payés',statut:'Validé'},{id:'x2',matricule:mat,date:'',half:'PM',type:'Congés payés',statut:'Validé'}];congesPeriodes(2026,'all');congeDayMenu('2026-12-24');closeModal();return cpPris(mat,2026);}finally{state.conges=kept;}},mine),4);
 assert.match(await leaveForm('2027-07-12','2027-07-15'),/^3 jour/);await page.locator('.agenda-editor button[type=submit]').click();await saved(page);
 await ui.deepEqual(async()=>[...new Set((await h.doc()).conges.filter(c=>c.date>='2027-07-01').map(c=>c.date))],['2027-07-12','2027-07-13','2027-07-15']);
 assert.deepEqual(await page.evaluate(()=>congesPeriodes(2027,'pending').filter(p=>p.from==='2027-07-12').map(p=>[p.to,p.jours,p.decompte])),[['2027-07-15',3,3]]);
 await leaveForm('2027-09-10','2027-09-10');await page.selectOption('#cgH1','PM');await ui.match(()=>page.locator('#cgPrev').textContent(),/^0,5 jour.*1,5 jours seront décomptés/);
 await page.selectOption('#cgH1','AM');await ui.match(()=>page.locator('#cgPrev').textContent(),/^0,5 jour\(s\) ouvré\(s\) seront posés\./);await page.evaluate(()=>closeModal());
 assert.match(await leaveForm('2027-07-14','2027-07-14'),/Aucun jour ouvré/);assert.equal(await page.locator('.agenda-editor button[type=submit]').isDisabled(),true);await page.evaluate(()=>closeModal());
 console.log('OK Public holidays and the Friday exception');

 // A new employee gets an internal reference nobody types, accepted by the server; an empty ceiling is kept.
 await page.evaluate(()=>openSalarie());await page.locator('#sNom').waitFor();
 await page.fill('#sNom','Essai');await page.fill('#sPrenom','Fictif');await page.evaluate(()=>saveSalarie(''));
 await ui.deepEqual(async()=>(await h.doc()).salaries.filter(s=>s.nom==='Essai').map(s=>s.matricule),['006']);
 await page.evaluate(()=>setView('parametres'));await page.locator('#pPg').waitFor();await page.fill('#pPg','');await page.evaluate(()=>saveParams());await saved(page);
 assert.equal((await h.doc()).params.plafondGlobal,150);
 assert.equal(await page.getByRole('button',{name:'Réinitialiser',exact:true}).count(),0);
 console.log('OK Identifiers and settings are checked before saving');

 // A receipt still being sent blocks the save instead of being lost.
 let release;const held=new Promise(done=>release=done);
 h.hooks.before=async(request,url)=>{if(request.method==='PUT'&&url.pathname.startsWith('/files/'))await held;};
 await staff.reload();await staff.waitForFunction(()=>document.body.classList.contains('authed'));
 await staff.evaluate(()=>{setView('notesfrais');openNoteFrais();});await staff.locator('#nfObjet').waitFor();
 await staff.fill('#nfObjet','Déplacement fictif');
 if(!await staff.locator('#nfLines input[type=file]').count())await staff.evaluate(()=>nfAddLine());
 await staff.locator('#nfLines input[type=file]').first().setInputFiles({name:'recu.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64')});
 const count=(await h.doc()).notesFrais.length;
 await staff.evaluate(()=>saveNoteFrais());await ui.match(()=>staff.locator('#toast').textContent(),/cours d’envoi/);
 assert.equal((await h.doc()).notesFrais.length,count);release();
 await staff.waitForFunction(()=>nfDraft?.lignes.some(l=>l.justificatif));
 await staff.fill('#nfD1','2026-12-10');await staff.fill('#nfD2','2026-12-01');await staff.evaluate(()=>saveNoteFrais());
 await ui.match(()=>staff.locator('#toast').textContent(),/précède la date de départ/);
 await staff.fill('#nfD2','2026-12-11');await staff.evaluate(()=>saveNoteFrais());
 await ui.equal(async()=>(await h.doc()).notesFrais.length,count+1);
 const note=(await h.doc()).notesFrais.find(n=>n.objet==='Déplacement fictif'),url=note.lignes.find(l=>l.justificatif).justificatif;
 const key=decodeURIComponent(new URL(url).pathname.slice(7)),bucket=await h.ctx.worker.getR2Bucket('CET_FILES');assert.ok(await bucket.head(key));
 // Removed from the saved note, the file leaves the storage too.
 await staff.evaluate(id=>openNoteFrais(id),note.id);await staff.locator('#nfObjet').waitFor();await staff.evaluate(i=>{nfJustifRemove(i);saveNoteFrais();},note.lignes.findIndex(l=>l.justificatif));
 await ui.equal(async()=>!!await bucket.head(key),false);
 console.log('OK Receipts: no loss while sending, no file left behind');
 assert.deepEqual(h.errors,[]);
}finally{await h.stop();}
