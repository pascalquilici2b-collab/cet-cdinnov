import * as XLSX from "xlsx";

/** Only cached cell values from the expected JEMS sheets are used for import. */
export function readJemsSheets(bytes:ArrayBuffer, kind:"budget"|"expenditures"):XLSX.WorkBook {
  const budget=kind==="budget", maxRows=budget?20000:20003;
  const workbook=XLSX.read(bytes,{
    type:"array", sheets:budget?[0,1]:["Expenditures data"],
    cellDates:false, cellFormula:false, cellHTML:false, cellText:false,
    // Keep an extra row so an oversized file is refused rather than truncated.
    sheetRows:maxRows+1
  });
  const selected=XLSX.utils.book_new();
  // The legacy XLS reader can return every sheet even with a sheets filter.
  for(const name of budget?workbook.SheetNames.slice(0,2):["Expenditures data"]){
    const sheet=workbook.Sheets[name];
    if(!sheet)continue;
    const address=sheet["!fullref"]||sheet["!ref"];
    if(address){
      const {e}=XLSX.utils.decode_range(address);
      if(e.r>=maxRows)throw new Error(budget
        ?"L’export dépasse 20 000 lignes. Aucun import partiel n’a été effectué."
        :"L’export dépasse 20 000 dépenses.");
      // sheet_to_json fills empty cells. Bound that allocation for sparse sheets.
      if((e.r+1)*(e.c+1)>maxRows*256)throw new Error("La plage Excel est trop étendue. Réexportez le fichier depuis JEMS.");
    }
    XLSX.utils.book_append_sheet(selected,sheet,name);
  }
  return selected;
}
