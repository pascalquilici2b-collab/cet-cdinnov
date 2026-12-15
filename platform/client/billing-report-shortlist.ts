import type {ReportSearchScope} from '../billing-report-assist';
import {hasConflictingReportProject,isReportStatement,projectReference,reportDatesInText,reportSubjectHasWorkTopic} from '../billing-report-scope.ts';

export const MAX_FILES=15,MAX_BYTES=5*1024*1024;
export const supported=/\.(pdf|docx|xlsx|txt|csv)$/i;

/** Rank before the browser reads any contents. File names guide selection,
 * never authorship, a completed action or the date of an undated activity. */
export function shortlistReportFiles(files:File[],scope:ReportSearchScope){
 const eligible=files.filter(file=>supported.test(file.name)&&file.size>0&&file.size<=MAX_BYTES);
 if(eligible.length<=MAX_FILES)return eligible;
 const rank=(name:string)=>{
  if(isReportStatement(name,'')||hasConflictingReportProject(scope,name))return -100;
  const dates=reportDatesInText(name);
  const period=!dates.length||!scope.start||!scope.end?0:dates.some(date=>date>=scope.start&&date<=scope.end)?8:-12;
  return period+(projectReference(scope,name)?4:0)+(reportSubjectHasWorkTopic(name)?3:0);
 };
 return eligible.map(file=>({file,score:rank(file.name)})).sort((a,b)=>b.score-a.score).slice(0,MAX_FILES).map(item=>item.file);
}
