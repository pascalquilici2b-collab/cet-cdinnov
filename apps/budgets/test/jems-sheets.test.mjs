import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {readJemsSheets} from '../lib/jems-sheets.ts';
import {readJemsWorkbook} from '../lib/jems-import.ts';

function exportFixture(bookType='xlsx', extraRow=0) {
  const book=XLSX.utils.book_new();
  const summary=XLSX.utils.aoa_to_sheet([['Partenaire','FEDER taux'],['PP1',80]]);
  const columns=[], row=[];
  for(const [i,title,value] of [
    [0,'Partenaire','PP1'], [3,'Nom original','Collectivité fictive'], [8,'Catégorie','Expertise externe'],
    [9,'Description','Assistance'], [14,'Forfait',0], [19,'Période 1',50], [20,'Total',50]
  ]) {columns[i]=title;row[i]=value;}
  const budget=XLSX.utils.aoa_to_sheet([['Programme - P1 - TEST'],[],columns,row]);
  budget.U4.f='SUM(T4)';
  if(extraRow) XLSX.utils.sheet_add_aoa(budget,[['Fin']],{origin:'A'+extraRow});
  const expenses=XLSX.utils.aoa_to_sheet([['Expenditures data'],['Paiement'],[45814]]);
  for(const [name,sheet] of [['Financement',summary],['Budget',budget],['Expenditures data',expenses]]) {
    XLSX.utils.book_append_sheet(book,sheet,name);
  }
  return XLSX.write(book,{type:'array',bookType});
}

for(const ext of ['xls','xlsx'])test('JEMS '+ext+' preserves totals and retains only the selected sheets',()=>{
  const source=exportFixture(ext);
  const book=readJemsSheets(source,'budget');
  assert.deepEqual(book.SheetNames,['Financement','Budget']);
  assert.equal(book.Sheets['Expenditures data'],undefined);
  assert.equal(book.Sheets.Budget.U4.f,undefined);
  const partner=readJemsWorkbook(book).partners[0];
  assert.equal(partner.federRate,80);
  assert.equal(partner.lines[0].amount,50);
  assert.deepEqual(partner.lines[0].allocations,{P1:50});
});

test('Global expenditures retain Excel calendar serials and omit other sheets',()=>{
  const book=readJemsSheets(exportFixture(),'expenditures');
  assert.deepEqual(book.SheetNames,['Expenditures data']);
  assert.equal(book.Sheets['Expenditures data'].A3.v,45814);
});

test('Budget imports refuse excess rows before conversion without returning a partial budget',()=>{
  assert.throws(()=>readJemsSheets(exportFixture('xlsx',20005),'budget'),/20 000 lignes/);
});
