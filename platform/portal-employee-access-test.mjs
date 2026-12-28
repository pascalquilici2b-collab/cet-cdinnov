import assert from 'node:assert/strict';
import {testEnvironment, users} from '../marches/test.mjs';
import {employeeDirectory} from './identity.ts';
import {recordChanges} from './record-changes.ts';

// Only an in-memory worker and synthetic employee records are used here.
delete process.env.MARCHES_TEST_WORKER;
process.env.MARCHES_TEST_COMPATIBILITY_DATE='2026-06-09';
const ctx=await testEnvironment();
const email=users[1],other='colleague@example.invalid';
const ids=['004','005'];
const source={
  auth:{accounts:ctx.accounts,allowed:users},params:{},types:[],factures:[],codesAffaires:[],
  salaries:ids.map(matricule=>({matricule,nom:'Test '+matricule,payslip:'https://test/files/'+matricule+'.pdf'})),
  conges:ids.map(matricule=>({id:'day-'+matricule,matricule,date:'2026-11-02',half:'AM',statut:'En attente',type:'Congés payés',commentaire:'Personnel '+matricule})),
  mouvements:ids.map(matricule=>({id:'cet-'+matricule,matricule,date:'2026-11-02',statut:'Validé',qte:1})),
  notesFrais:ids.map(matricule=>({id:'note-'+matricule,matricule,statut:'Brouillon',lignes:[]}))
};
try{
  const setup=async salaries=>ctx.setPortal(JSON.stringify({...source,salaries}));
  const [first,second]=source.salaries;
  await setup(source.salaries);
  const [admin,staff]=await Promise.all(users.map(user=>ctx.login(user)));
  const call=(path,session=staff,changes)=>ctx.worker.dispatchFetch('https://test'+path,{
    method:changes?'PATCH':'GET',
    headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1',Cookie:session.cookie,'Content-Type':'application/json'},
    ...(changes?{body:JSON.stringify({changes})}:{})
  });
  const portal=async session=>(await (await call('/api/v1/portal',session)).json()).workspace;
  const files=await ctx.worker.getR2Bucket('CET_FILES');
  for(const id of ids)await files.put(id+'.pdf','Synthetic document '+id);
  async function checkScope(mat){
    const payload=await (await call('/api/v1/portal')).json(),view=payload.workspace;
    assert.equal(payload.employeeMatricule,mat);
    assert.equal(payload.employeeAssignments,undefined);
    const dashboard=await (await call('/api/v1/dashboard')).json();
    const own=mat?[mat]:[];
    assert.deepEqual(view.salaries.filter(s=>s.payslip).map(s=>s.matricule),own);
    assert.deepEqual(view.conges.filter(c=>c.commentaire).map(c=>c.matricule),own);
    assert.deepEqual(view.mouvements.map(m=>m.matricule),own);
    assert.deepEqual(view.notesFrais.map(n=>n.matricule),own);
    assert.deepEqual(dashboard.expenses.map(n=>n.id),own.map(id=>'note-'+id));
    for(const id of ids)assert.equal((await call('/files/'+id+'.pdf')).status,id===mat?200:403);
    return view;
  }
  await checkScope('004');
  await setup([{...first,email:other},second]);
  await checkScope(null);
  const reassigned=[first,{...second,email:' '+email.toUpperCase()+' '}];
  await setup(reassigned);
  const view=await checkScope('005');
  const edit=structuredClone(view);
  edit.conges.find(c=>c.matricule==='005').commentaire='Congé actualisé';
  edit.notesFrais[0].objet='Mission locale';
  assert.equal((await call('/api/v1/portal',staff,recordChanges(view,edit))).status,200);
  const saved=await portal(admin);
  assert.deepEqual(saved.notesFrais[0],source.notesFrais[0]);
  assert.deepEqual(saved.conges[0],source.conges[0]);
  assert.equal(saved.notesFrais[1].objet,'Mission locale');
  assert.equal(saved.conges[1].commentaire,'Congé actualisé');
  // « Profil »: people set their own daily cost, payslip and photo. Nothing else, and nobody else's.
  const patch=async(session,edit)=>{const before=await portal(session),after=structuredClone(before);edit(after);return (await call('/api/v1/portal',session,recordChanges(before,after))).status;};
  const mine=p=>p.salaries.find(s=>s.matricule==='005'),colleague=p=>p.salaries.find(s=>s.matricule==='004');
  assert.equal(await patch(staff,p=>Object.assign(mine(p),{coutJour:210.5,brutAnnuel:48000,brutRefYear:2025,payslipName:'paie.pdf'})),200);
  assert.deepEqual((({coutJour,brutAnnuel,payslipName,nom,payslip})=>({coutJour,brutAnnuel,payslipName,nom,payslip}))(mine(await portal(admin))),{coutJour:210.5,brutAnnuel:48000,payslipName:'paie.pdf',nom:'Test 005',payslip:second.payslip});
  for(const edit of [p=>{mine(p).cpAcquis=99;},p=>{mine(p).email=other;},p=>{mine(p).statut='Sorti';},p=>{colleague(p).coutJour=1;},p=>{p.salaries=p.salaries.filter(s=>s.matricule!=='004');},p=>{p.salaries.push({matricule:'006',nom:'Ajout'});}])assert.equal(await patch(staff,edit),403);
  for(const value of [-1,'200',1e9])assert.equal(await patch(staff,p=>{mine(p).coutJour=value;}),400);
  assert.equal(await patch(staff,p=>{mine(p).payslip='https://test/files/004.pdf';}),403,'a colleague’s file cannot be claimed');
  assert.equal(await patch(staff,p=>{delete mine(p).payslip;mine(p).coutJour=null;}),200);
  assert.equal(mine(await portal(admin)).payslip,undefined);assert.equal(colleague(await portal(admin)).payslip,first.payslip);
  // A record that leave, movements or notes refer to cannot disappear, even with its attachments removed at the same time.
  assert.equal(await patch(admin,p=>{p.salaries=p.salaries.filter(s=>s.matricule!=='004');}),409);
  assert.equal(await patch(admin,p=>{for(const key of ['salaries','conges','mouvements','notesFrais'])p[key]=p[key].filter(r=>r.matricule!=='004');}),409);
  assert.equal(await patch(admin,p=>{p.salaries.push({matricule:'006',nom:'Erreur de saisie'});}),200);
  assert.equal(await patch(admin,p=>{p.salaries=p.salaries.filter(s=>s.matricule!=='006');}),200);
  assert.deepEqual((await portal(admin)).salaries.map(s=>s.matricule),ids);
  // An old import may hold a text amount: changing the photo still works. A payslip uploaded by an administrator can be deleted by its owner only.
  await setup([first,{...second,email,coutJour:'450',payslip:null}]);
  assert.equal(await patch(staff,p=>{mine(p).photo='data:image/png;base64,AAAA';}),200);
  for(const id of ids)await files.put('payslip-'+id+'-essai.pdf','Synthetic');
  const erase=id=>ctx.worker.dispatchFetch('https://test/files/payslip-'+id+'-essai.pdf',{method:'DELETE',headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1',Cookie:staff.cookie}}).then(r=>r.status);
  assert.deepEqual([await erase('005'),await erase('004')],[200,403]);
  // A backup is judged on its own content: complete it passes, without the owner of a kept note it does not.
  const restore=async data=>{const {version}=await (await call('/api/v1/portal',admin)).json();return (await ctx.worker.dispatchFetch('https://test/api/v1/portal/restore',{method:'PUT',headers:{Origin:'https://app.cdinnov.eu','X-CDInnov-Request':'1',Cookie:admin.cookie,'Content-Type':'application/json','If-Match':String(version)},body:JSON.stringify(data)})).status;};
  const full=await portal(admin),only=p=>p.filter(r=>r.matricule==='005');
  assert.equal(await restore({salaries:only(full.salaries),conges:only(full.conges),mouvements:only(full.mouvements)}),409);
  assert.equal(await restore({salaries:only(full.salaries),conges:only(full.conges),mouvements:only(full.mouvements),notesFrais:only(full.notesFrais)}),200);
  assert.equal(await restore({salaries:full.salaries,conges:full.conges,mouvements:full.mouvements,notesFrais:full.notesFrais}),200);
  console.log('OK own profile only, bounded values, and employee records kept while anything refers to them');
  await setup([{...first,email},reassigned[1]]);
  await checkScope(null);
  assert.equal(employeeDirectory([]).get(email),undefined);
  assert.equal(employeeDirectory([first,{...first,email}]).get(email),undefined);
  console.log('OK employee directory: legacy, reassigned, ambiguous and missing associations across portal, files, dashboard and updates');
}finally{await ctx.worker.dispose();}
