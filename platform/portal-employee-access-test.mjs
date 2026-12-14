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
  await setup([{...first,email},reassigned[1]]);
  await checkScope(null);
  assert.equal(employeeDirectory([]).get(email),undefined);
  assert.equal(employeeDirectory([first,{...first,email}]).get(email),undefined);
  console.log('OK employee directory: legacy, reassigned, ambiguous and missing associations across portal, files, dashboard and updates');
}finally{await ctx.worker.dispose();}
