import type {BillingContext,BillingDraft,BillingInterventionReport} from './billing-contracts';
import type {ReportSearchScope,ReportSource} from './billing-report-assist';
import {documentPeriods} from './billing-periods.ts';

export interface ReportDateRange {start:string;end:string;}
export interface ReportScopeSuggestion {
 scope:ReportSearchScope;
 ranges:ReportDateRange[];
 warnings:string[];
 requiresDates:boolean;
}

const generic=new Set(('a au aux avec ce ces dans de des du en et la le les pour sur un une '+
 'projet projets programme programmes marche marches contrat contrats mission missions '+
 'rapport rapports compte rendu comptes rendus cr crf dossier dossiers c1n cdinnov cdi '+
 'coordination accompagnement assistance technique administratif administrative gestion suivi '+
 'intervention interventions prestation prestations travail travaux reunion reunions activite activites '+
 'cooperation partenariat animation conseil developpement').split(' '));

/** Punctuation is a boundary: a project code never matches a substring of another code. */
export function normalizeReportIdentity(value:string){
 if(typeof value!=='string')return '';
 return value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
}
function identity(value:string){
 const normalized=normalizeReportIdentity(value);
 if(!normalized||/^[0-9a-f]{8} [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{12}$/.test(normalized))return false;
 return normalized.split(' ').some(word=>word.length>=3&&!generic.has(word)&&/[a-z]/.test(word));
}
function identities(values:unknown[]){
 const seen=new Set<string>();
 return values.filter((value):value is string=>typeof value==='string').map(value=>value.trim()).filter(value=>{
  const key=normalizeReportIdentity(value);
  if(!identity(value)||seen.has(key))return false;
  seen.add(key);return true;
 });
}
function identityInText(value:string,term:string){
 const words=normalizeReportIdentity(term).split(' ').filter(Boolean);
 if(!words.length||typeof value!=='string')return false;
 // Keep punctuation around a match: stripping it first makes UNIT-MAB-2 look
 // like the valid UNIT-MAB followed by a separate word. Unicode dashes and the
 // minus/soft-hyphen forms are code joiners too, only when attached on both sides.
 const readable=value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr');
 const phrase=new RegExp(words.join('[^\\p{L}\\p{N}]+'),'gu');
 for(const match of readable.matchAll(phrase)){
  const before=readable.slice(0,match.index),after=readable.slice(match.index+match[0].length);
  if(/[\p{L}\p{N}]$/u.test(before)||/^[\p{L}\p{N}]/u.test(after))continue;
  if(/[\p{L}\p{N}][\p{Pd}\u2212\u00ad]+$/u.test(before)||/^[\p{Pd}\u2212\u00ad]+[\p{L}\p{N}]/u.test(after))continue;
  return true;
 }
 return false;
}
export function reportDateValid(value:unknown):value is string {
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'1900-01-01'||value>'2199-12-31')return false;
 const date=new Date(value+'T00:00:00Z');
 return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
function rangeValid(range:ReportDateRange){return reportDateValid(range.start)&&reportDateValid(range.end)&&range.start<=range.end;}
function day(value:string,offset:number){const date=new Date(value+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+offset);return date.toISOString().slice(0,10);}
function months(value:string,offset:number){
 const [year,month,date]=value.split('-').map(Number),target=new Date(Date.UTC(year,month-1+offset,1));
 const last=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();
 target.setUTCDate(Math.min(date,last));return target.toISOString().slice(0,10);
}
function mergeRanges(input:ReportDateRange[]){
 const merged:ReportDateRange[]=[];
 for(const range of [...input].sort((a,b)=>a.start.localeCompare(b.start)||a.end.localeCompare(b.end))){
  const previous=merged.at(-1);
  if(previous&&range.start<=day(previous.end,1))previous.end=previous.end>range.end?previous.end:range.end;
  else merged.push({...range});
 }
 return merged;
}

const monthNames=['janvier','fevrier','mars','avril','mai','juin','juillet','aout','septembre','octobre','novembre','decembre'];
const dateToken='(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.\\-]\\d{1,2}[/.\\-]\\d{4}|\\d{1,2}(?:er)?\\s+(?:'+monthNames.join('|')+')\\s+\\d{4})';
function parseDate(value:string){
 const normalized=normalizeReportIdentity(value);
 let result='';
 if(/^\d{4}-\d{2}-\d{2}$/.test(value))result=value;
 else {
  const numeric=/^(\d{1,2})[/\.\-](\d{1,2})[/\.\-](\d{4})$/.exec(value);
  const written=/^(\d{1,2})(?:er)? ([a-z]+) (\d{4})$/.exec(normalized);
  if(numeric)result=`${numeric[3]}-${numeric[2].padStart(2,'0')}-${numeric[1].padStart(2,'0')}`;
  else if(written&&monthNames.includes(written[2]))result=`${written[3]}-${String(monthNames.indexOf(written[2])+1).padStart(2,'0')}-${written[1].padStart(2,'0')}`;
 }
 return reportDateValid(result)?result:'';
}
export function reportDatesInText(text:string){
 const readable=text.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr');
 const pattern=new RegExp('(?<![a-z0-9])('+dateToken+')(?![a-z0-9])','gi');
 return [...new Set([...readable.matchAll(pattern)].map(match=>parseDate(match[1])).filter(Boolean))];
}
/** Both endpoint years must be visible. Neither the invoice date nor today's year supplies one. */
export function explicitReportDateRanges(texts:string[]){
 const ranges:ReportDateRange[]=[],warnings:string[]=[];
 const pattern=new RegExp('('+dateToken+')\\s*(?:au|a|jusqu[’\u0027]au|[-–—])\\s*('+dateToken+')','gi');
 for(const text of texts){
  const readable=text.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr');
  for(const match of readable.matchAll(pattern)){
   const range={start:parseDate(match[1]),end:parseDate(match[2])};
   if(rangeValid(range))ranges.push(range);
   else warnings.push('Une plage de dates explicite est invalide. Choisissez les dates du relevé.');
  }
 }
 return {ranges:mergeRanges(ranges),warnings:[...new Set(warnings)]};
}

type ReportPeriodInput=Pick<BillingInterventionReport,'periods'|'customPeriod'|'title'>;
function linkedProject(draft:BillingDraft,context:BillingContext|null){
 const reference=draft.references,markets=reference.marketId?context?.markets.filter(m=>m.id===reference.marketId)||[]:context?.markets||[];
 const projects=[...new Map(markets.flatMap(m=>m.projects||[]).map(p=>[p.id,p])).values()];
 if(reference.projectId)return projects.find(p=>p.id===reference.projectId);
 const requested=normalizeReportIdentity(reference.project||'');
 if(!requested)return;
 const matches=projects.filter(p=>[p.name,p.code].some(value=>normalizeReportIdentity(value)===requested));
 return matches.length===1?matches[0]:undefined;
}

export function suggestReportScope(draft:BillingDraft,context:BillingContext|null,report?:ReportPeriodInput):ReportScopeSuggestion {
 const project=linkedProject(draft,context);
 const otherProjects=context?.markets.flatMap(m=>m.projects||[]).filter(p=>p.id!==project?.id)||[];
 const terms=identities(project?[project.name,project.code]:[draft.references.project||'']).filter(term=>!project||!otherProjects.some(other=>[other.name,other.code].some(alias=>normalizeReportIdentity(alias)===normalizeReportIdentity(term))));
 const projectLabel=terms[0]||'',warnings:string[]=[];
 const scope:ReportSearchScope={project:projectLabel,terms,start:'',end:'',intervention:''};
 if(!projectLabel)warnings.push('Choisissez un projet identifiable par son nom ou son code avant de rechercher les rapports.');
 const details=draft.details,periods=report?report.periods:documentPeriods(details);
 const customPeriod=report?.customPeriod??details?.customPeriod??'';
 const explicit=explicitReportDateRanges([draft.title,details?.customPeriod||'',report?.title||'',customPeriod]);
 warnings.push(...explicit.warnings);
 let semesterRanges:ReportDateRange[]=[],invalidPeriod=false;
 if(periods.length){
  if(!project||!reportDateValid(project.startDate))warnings.push('Le début du projet lié est nécessaire pour interpréter les semestres. Choisissez les dates du relevé.');
  else if(project.endDate&&!reportDateValid(project.endDate)||project.endDate&&project.endDate<project.startDate){
   warnings.push('Les dates du projet lié sont incohérentes. Choisissez les dates du relevé.');invalidPeriod=true;
  }else for(const period of [...new Set(periods)]){
   if(!/^S[1-8]$/.test(period)){invalidPeriod=true;continue;}
   const offset=(Number(period.slice(1))-1)*6,start=months(project.startDate,offset);
   let end=day(months(project.startDate,offset+6),-1);
   if(project.endDate&&end>project.endDate)end=project.endDate;
   if(start>end){invalidPeriod=true;continue;}
   semesterRanges.push({start,end});
  }
 }
 semesterRanges=mergeRanges(semesterRanges);
 if(invalidPeriod)warnings.push('Une période dépasse la fin du projet ou est invalide. Choisissez explicitement les dates du relevé.');
 let ranges=explicit.ranges.length?explicit.ranges:semesterRanges;
 let uncertain=!!explicit.warnings.length||invalidPeriod;
 if(explicit.ranges.length&&semesterRanges.length&&JSON.stringify(explicit.ranges)!==JSON.stringify(semesterRanges)){
  warnings.push('Les dates écrites et les semestres sélectionnés diffèrent. Confirmez les dates du relevé.');uncertain=true;
 }
 if(explicit.ranges.some(range=>!!project?.startDate&&reportDateValid(project.startDate)&&range.start<project.startDate||!!project?.endDate&&reportDateValid(project.endDate)&&range.end>project.endDate)){
  warnings.push('Les dates écrites dépassent les bornes du projet lié. Confirmez les dates du relevé.');uncertain=true;
 }
 if(ranges.length>1){warnings.push('Les périodes sélectionnées sont disjointes. Choisissez une plage explicite ; les intervalles non sélectionnés ne sont pas inclus.');uncertain=true;}
 if(ranges.length===1&&!uncertain){scope.start=ranges[0].start;scope.end=ranges[0].end;}
 if(!ranges.length&&!warnings.some(message=>message.includes('dates du relevé')))warnings.push('Aucune plage de dates certaine n’est disponible. Choisissez le début et la fin du relevé.');
 return {scope,ranges,warnings:[...new Set(warnings)],requiresDates:!scope.start||!scope.end};
}

/** Shared canonical shape for a saved scope and each request; unrelated properties are rejected. */
export function validateReportSearchScope(value:unknown):ReportSearchScope {
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Périmètre du relevé invalide.');
 const raw=value as Record<string,unknown>;
 if(Object.keys(raw).some(key=>!['project','terms','start','end','intervention'].includes(key)))throw new Error('Périmètre du relevé invalide.');
 for(const key of ['project','start','end','intervention'])if(typeof raw[key]!=='string'||(raw[key] as string).length>(key==='start'||key==='end'?10:300))throw new Error('Périmètre du relevé invalide.');
 if(!Array.isArray(raw.terms)||raw.terms.length>20||raw.terms.some(term=>typeof term!=='string'||term.length>300))throw new Error('Références du projet invalides.');
 const project=(raw.project as string).trim(),start=raw.start as string,end=raw.end as string;
 if(!identity(project))throw new Error('Renseignez le nom ou le code du projet ; un libellé générique ne suffit pas.');
 if(!rangeValid({start,end}))throw new Error('Choisissez une date de début et une date de fin valides, dans cet ordre.');
 return {project,terms:identities([project,...raw.terms as string[]]),start,end,intervention:(raw.intervention as string).trim()};
}

/** A date plus an exact project identity is mandatory. Sender names and generic keywords never establish membership. */
export function scoreReportSource(scope:ReportSearchScope,source:Pick<ReportSource,'title'|'text'|'date'>){
 const empty={matched:false,score:0,matches:[] as string[]};
 if(!rangeValid(scope)||!reportDateValid(source.date)||source.date<scope.start||source.date>scope.end)return empty;
 const matches=identities([scope.project,...scope.terms]).filter(term=>identityInText(source.title,term)||identityInText(source.text,term));
 if(!matches.length)return empty;
 const titleMatch=matches.some(term=>identityInText(source.title,term));
 const title=' '+normalizeReportIdentity(source.title)+' ',text=' '+normalizeReportIdentity(source.text)+' ';
 const intervention=normalizeReportIdentity(scope.intervention||'');
 return {matched:true,score:(titleMatch?100:60)+Math.min(20,(matches.length-1)*5)+(intervention&&(title+text).includes(' '+intervention+' ')?10:0),matches};
}
export function sourceInReportScope(scope:ReportSearchScope,source:Pick<ReportSource,'title'|'text'|'date'>){return scoreReportSource(scope,source).matched;}
