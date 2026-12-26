import test from 'node:test';
import assert from 'node:assert/strict';
import {isHoliday,leaveDays,leavePeriods,publicHolidays} from './leave-periods.mjs';
const day = (date, extra={}, halves=['AM','PM']) => halves.map(half=>({matricule:'A',date,half,type:'Congés payés',statut:'Validé',...extra}));
const span = periods => periods.map(({start,end,days})=>({start,end,days}));

test('a full week forms one period, with the existing counted Saturday',()=>{
 const rows=['2026-10-05','2026-10-06','2026-10-07','2026-10-08','2026-10-09'].flatMap(d=>day(d));
 const before=structuredClone(rows), result=leavePeriods(rows);
 assert.deepEqual(span(result),[{start:'2026-10-05',end:'2026-10-10',days:6}]);
 assert.equal(result[0].entries.at(-1).countedSaturday,true);
 assert.deepEqual(rows,before);
});
test('weekends connect a period without counting Sunday',()=>{
 assert.deepEqual(span(leavePeriods([...day('2026-10-09'),...day('2026-10-12')])),[{start:'2026-10-09',end:'2026-10-12',days:3}]);
});
test('non-paid leave crosses weekends without adding Saturday',()=>{
 assert.deepEqual(span(leavePeriods([...day('2026-10-09',{type:'Maladie'}),...day('2026-10-12',{type:'Maladie'})])),[{start:'2026-10-09',end:'2026-10-12',days:2}]);
});
test('half-day boundaries join only when no working half-day is missing',()=>{
 assert.equal(leavePeriods([...day('2026-10-05',{},['AM']),...day('2026-10-06')]).length,2);
 assert.equal(leavePeriods([...day('2026-10-05'),...day('2026-10-06',{},['PM'])]).length,2);
 const rows=[...day('2026-10-05',{},['PM']),...day('2026-10-06'),...day('2026-10-07',{},['AM'])];
 assert.deepEqual(span(leavePeriods(rows)),[{start:'2026-10-05',end:'2026-10-07',days:2}]);
});
test('weekday gaps remain separate',()=>{
 assert.equal(leavePeriods([...day('2026-10-05'),...day('2026-10-07')]).length,2);
});
test('people, types and approval states remain distinct',()=>{
 const rows=[...day('2026-10-05'),...day('2026-10-06',{matricule:'B'}),...day('2026-10-06',{type:'Maladie'}),...day('2026-10-06',{statut:'Demandé'})];
 assert.equal(leavePeriods(rows).length,4);
});
test('rejected or cancelled Fridays never create phantom Saturdays',()=>{
 assert.deepEqual(leavePeriods([...day('2026-10-09',{statut:'Annulé'}),...day('2026-10-16',{statut:'Refusé'})]),[]);
 assert.deepEqual(span(leavePeriods([...day('2026-10-09',{},['AM']),...day('2026-10-09',{statut:'Refusé'},['PM'])])),[{start:'2026-10-09',end:'2026-10-09',days:0.5}]);
});
test('duplicate half-days and explicit Saturdays are counted once',()=>{
 assert.deepEqual(span(leavePeriods([...day('2026-10-09'),...day('2026-10-09'),...day('2026-10-10')])),[{start:'2026-10-09',end:'2026-10-10',days:2}]);
});
test('mixed Friday approvals preserve separate states and only one Saturday',()=>{
 const result=leavePeriods([...day('2026-10-09',{},['AM']),...day('2026-10-09',{statut:'Demandé'},['PM'])]);
 assert.equal(result.length,2);assert.equal(result.reduce((s,p)=>s+p.days,0),2);
 assert.equal(result.filter(p=>p.statut==='Demandé')[0].end,'2026-10-10');
});
test('an explicit different absence in the weekend is not concealed by merging',()=>{
 const rows=[...day('2026-10-09',{type:'Maladie'}),...day('2026-10-10'),...day('2026-10-12',{type:'Maladie'})];
 assert.equal(leavePeriods(rows).length,3);
});
test('month and year boundaries are continuous',()=>{
 assert.equal(leavePeriods([...day('2026-10-30'),...day('2026-11-02')]).length,1);
 assert.equal(leavePeriods([...day('2026-12-31'),...day('2027-01-01')]).length,1);
});
test('legacy periods and malformed dates are handled without mutation',()=>{
 const rows=[{matricule:'A',type:'Maladie',statut:'Validé',dateDebut:'2026-10-08',dateFin:'2026-10-13'},...day('2026-02-31'),...day('bad')];
 assert.deepEqual(span(leavePeriods(rows)),[{start:'2026-10-08',end:'2026-10-13',days:4}]);
});

const total = rows => leaveDays(rows).reduce((n,c)=>n+c.days,0);
test('public holidays follow the French calendar',()=>{
 assert.deepEqual(publicHolidays(2026),['2026-01-01','2026-04-06','2026-05-01','2026-05-08','2026-05-14','2026-05-25','2026-07-14','2026-08-15','2026-11-01','2026-11-11','2026-12-25']);
 assert.deepEqual(publicHolidays(2027).slice(1,6),['2027-03-29','2027-05-01','2027-05-08','2027-05-06','2027-05-17']);
 assert.equal(isHoliday('2026-12-24'),false);for(const bad of [undefined,'','NaN-NaN-NaN','2026-02-31'])assert.equal(isHoliday(bad),false);
});
test('a full Thursday before a Friday holiday deducts three days, across the year too',()=>{
 for(const [thursday,saturday] of [['2026-12-24','2026-12-26'],['2026-04-30','2026-05-02'],['2026-12-31','2027-01-02']]){
  const rows=day(thursday);assert.equal(total(rows),3);
  assert.deepEqual(span(leavePeriods(rows)),[{start:thursday,end:saturday,days:3}]);
  assert.deepEqual(leaveDays(rows).map(c=>[!!c.countedHoliday,!!c.countedSaturday]),[[false,false],[true,false],[false,true]]);
 }
 assert.deepEqual(leaveDays(day('2026-12-24',{statut:'En attente'})).map(c=>c.statut),Array(3).fill('En attente'));
});
test('the Friday exception needs a Thursday afternoon of paid leave',()=>{
 assert.equal(total(day('2026-12-24',{},['AM'])),0.5);
 assert.equal(total(day('2026-12-24',{},['PM'])),2.5);
 for(const ordinary of ['2026-12-17','2026-10-08','2027-01-07']){assert.equal(total(day(ordinary)),1);assert.equal(total(day(ordinary,{},['PM'])),0.5);}
 for(const type of ['Maladie','Autre','Jour CET'])assert.equal(total(day('2026-12-24',{type})),1);
 assert.equal(total(day('2026-12-23')),1);
 assert.equal(total(day('2026-12-24',{statut:'Refusé'})),0);
});
test('other holidays are never deducted, even when recorded, and do not split a period',()=>{
 const week=['2026-11-09','2026-11-10','2026-11-12'].flatMap(d=>day(d)),old=[...week,...day('2026-11-11')];
 for(const rows of [week,old])assert.deepEqual(span(leavePeriods(rows)),[{start:'2026-11-09',end:'2026-11-12',days:3}]);
 assert.equal(total(day('2026-05-25')),0);
 assert.equal(total([...day('2026-05-13'),...day('2026-05-14'),...day('2026-05-15')]),3);
 assert.equal(total([...day('2026-05-22'),...day('2026-05-25'),...day('2026-05-26')]),3);
 assert.equal(total(day('2025-05-01')),0);
});
test('a Friday holiday already recorded is never deducted twice',()=>{
 assert.equal(total([...day('2026-12-24'),...day('2026-12-25')]),3);
 assert.equal(total([...day('2026-12-24'),...day('2026-12-25',{},['AM'])]),3);
 assert.equal(total(day('2026-12-25')),0);
 assert.equal(total(['2026-12-21','2026-12-22','2026-12-23','2026-12-24','2026-12-25'].flatMap(d=>day(d))),6);
 assert.equal(total([...day('2026-12-24'),...day('2026-12-25',{type:'Maladie'})]),1);
});
test('a full Friday keeps deducting the Saturday, holiday or not',()=>{
 assert.equal(total(day('2026-08-14')),2);assert.equal(total(day('2026-10-09')),2);
});
test('the Friday afternoon alone deducts the Saturday, the morning alone does not',()=>{
 assert.equal(total(day('2026-10-09',{},['PM'])),1.5);assert.equal(total(day('2026-10-09',{},['AM'])),0.5);
 assert.deepEqual(span(leavePeriods(day('2026-10-09',{},['PM']))),[{start:'2026-10-09',end:'2026-10-10',days:1.5}]);
 assert.equal(total(day('2026-10-09',{type:'Maladie'},['PM'])),0.5);
 const mixed=leaveDays([...day('2026-10-09',{statut:'En attente'},['AM']),...day('2026-10-09',{},['PM'])]);
 assert.equal(mixed.find(c=>c.countedSaturday).statut,'Validé');
});
