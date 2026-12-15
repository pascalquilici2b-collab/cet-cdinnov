import type {BillingContext,BillingDraft,BillingInterventionReport} from './billing-contracts';
import type {ReportSearchScope,ReportSource} from './billing-report-assist';
import {documentPeriods} from './billing-periods.ts';
import {maskReportText} from './billing-report-privacy.ts';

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
const readableReportText=(value:string)=>typeof value==='string'?value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr'):'';
function identityInText(readable:string,term:string){
 const words=normalizeReportIdentity(term).split(' ').filter(Boolean);
 if(!words.length||!readable)return false;
 // Keep punctuation around a match: stripping it first makes UNIT-MAB-2 look
 // like the valid UNIT-MAB followed by a separate word. Unicode dashes and the
 // minus/soft-hyphen forms are code joiners too, only when attached on both sides.
 const phrase=new RegExp(words.join('[^\\p{L}\\p{N}]+'),'gu');
 for(const match of readable.matchAll(phrase)){
  const before=readable.slice(0,match.index),after=readable.slice(match.index+match[0].length);
  if(/[\p{L}\p{N}]$/u.test(before)||/^[\p{L}\p{N}]/u.test(after))continue;
  if(/[\p{L}\p{N}][\p{Pd}\u2212\u00ad]+$/u.test(before)||/^[\p{Pd}\u2212\u00ad]+[\p{L}\p{N}]/u.test(after))continue;
  return true;
 }
 return false;
}

/** Return the configured alias, never a mailbox path or document excerpt. */
export function projectReference(scope:ReportSearchScope,text:string){
 const readable=readableReportText(text);
 const aliases=identities([scope.project,...scope.terms]);
 const exact=aliases.find(term=>normalizeReportIdentity(term)===normalizeReportIdentity(readable));
 return exact||aliases.sort((a,b)=>b.length-a.length).find(term=>identityInText(readable,term));
}

// A programme name or a contract shared by many projects cannot identify one.
// This is the numbered project identifier used in the Interreg Maritime documents.
function maritimeIds(value:string){
 return [...new Set([...readableReportText(value).matchAll(/(?<![\p{L}\p{N}-])if[ \t_-]+marittimo[ \t_-]*(\d{4,8})(?![\p{L}\p{N}-])/gu)].map(match=>match[1]))];
}
/** An explicit rival reference outweighs a dossier, conversation or contact link. */
export function hasConflictingReportProject(scope:ReportSearchScope,text:string){
 const readable=readableReportText(text);
 if(scope.otherTerms?.some(term=>identityInText(readable,term)))return true;
 const specificIds=[scope.project,...scope.terms].flatMap(maritimeIds);
 if(specificIds.length&&maritimeIds(text).some(id=>!specificIds.includes(id)))return true;
 const allowed=identities([scope.project,...scope.terms]).map(term=>normalizeReportIdentity(term).replace(/^projet /,''));
 for(const match of readable.matchAll(/(?<![\p{L}\p{N}])[\p{L}\p{N}]+(?:[\p{Pd}\u2212\u00ad]+[\p{L}\p{N}]+)+/gu)){
  const identity=normalizeReportIdentity(match[0]);
  if(!allowed.includes(identity)&&allowed.some(term=>(' '+identity+' ').includes(' '+term+' ')))return true;
 }
 for(const match of text.matchAll(/\b(?:[Pp][Rr][Oo][Jj][Ee][Tt]|[Pp][Rr][Oo][Gg][Ee][Tt][Tt][Oo])([ \t]*:[ \t]*|[ \t]+)[«"“]?[ \t]*([\p{L}\d][^\n\r:;,!?»"”]*)/gu)){
  // « rapport projet R.1 » names an Interreg deliverable, not another project.
  if(/\brapport\s+$/i.test(text.slice(Math.max(0,match.index-10),match.index))&&/^R\.\d+\b/i.test(match[2]))continue;
  const label=match[2].split(/\.(?:\s+|$)/)[0];
  if(!match[1].includes(':')&&!/^[\p{Lu}\d]/u.test(label))continue;
  const name=normalizeReportIdentity(label).split(' ')[0];
  if(identity(label)&&!generic.has(name)&&!projectReference(scope,'Projet '+label))return true;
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

const monthNames=['janvier','fevrier','mars','avril','mai','juin','juillet','aout','septembre','octobre','novembre','decembre',
 'gennaio','febbraio','marzo','aprile','maggio','giugno','luglio','agosto','settembre','ottobre','novembre','dicembre'];
const dateToken='(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.\\-]\\d{1,2}[/.\\-]\\d{4}|\\d{1,2}(?:er)?\\s+(?:'+monthNames.join('|')+')\\s+\\d{4})';
function parseDate(value:string){
 const normalized=normalizeReportIdentity(value);
 let result='';
 if(/^\d{4}-\d{2}-\d{2}$/.test(value))result=value;
 else {
  const numeric=/^(\d{1,2})[/\.\-](\d{1,2})[/\.\-](\d{4})$/.exec(value);
  const written=/^(\d{1,2})(?:er)? ([a-z]+) (\d{4})$/.exec(normalized);
  if(numeric)result=`${numeric[3]}-${numeric[2].padStart(2,'0')}-${numeric[1].padStart(2,'0')}`;
  else if(written&&monthNames.includes(written[2]))result=`${written[3]}-${String(monthNames.indexOf(written[2])%12+1).padStart(2,'0')}-${written[1].padStart(2,'0')}`;
 }
 return reportDateValid(result)?result:'';
}
export function reportDatesInText(text:string){
 const readable=text.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr');
 const pattern=new RegExp('(?<![a-z0-9])('+dateToken+')(?![a-z0-9])','gi');
 return [...new Set([...readable.matchAll(pattern)].map(match=>parseDate(match[1])).filter(Boolean))];
}
export function isReportStatement(title:string,text:string){
 const heading=normalizeReportIdentity(title);
 return /\breleves? (?:d interventions?|amo)\b/.test(heading)||
  /\b(?:modele|exemple|archives?) (?:de |du |des )?(?:releve|compte rendu|rapport)\b/.test(heading)||
  /\breleve d intervention relatif a la facture\b/.test(normalizeReportIdentity(text.slice(0,1800)));
}

/** Retain contiguous, explicitly headed project sections. The section includes
 * its own qualifiers and actor. A rival in the same section remains a veto. */
export function reportProjectPassages(scope:ReportSearchScope,title:string,text:string):string[]{
 if(isReportStatement(title,text)||hasConflictingReportProject(scope,title))return [];
 if(!hasConflictingReportProject(scope,text))return [text];
 const aliases=identities([scope.project,...scope.terms]).map(normalizeReportIdentity);
 const rivals=new Set((scope.otherTerms||[]).map(normalizeReportIdentity));
 const sections:{own:boolean;start:number}[]=[];
 for(const line of text.matchAll(/[^\n\r]+/g)){
  if(line[0].length>160)continue;
  const raw=line[0].trim().replace(/^(?:[#*•\-]+|\d{1,2}[.)])[ \t]+/,'');
  const label=normalizeReportIdentity(raw.replace(/^(?:projet|progetto|project)\b[ \t]*(?:[:·–—-][ \t]*)?/i,''));
  if(!label)continue;
  const own=aliases.some(alias=>alias===label||alias.replace(/^projet /,'')===label);
  const knownRival=rivals.has(label)||rivals.has('projet '+label);
  if(own||knownRival||/^(?:projet|progetto|project)(?:[ \t]*[:·–—-][ \t]*|[ \t]+)[^.!?;:]{1,70}$/iu.test(raw)){
   sections.push({own,start:line.index});
  }
 }
 if(!sections.some(section=>section.own)||!sections.some(section=>!section.own))return [];
 const preamble=text.slice(0,sections[0].start).trim();
 // A common dated title is harmless. Instructions, attributed quotations and
 // conditional/negative introductions cannot be dropped by splitting the file.
 const ordinaryHeading=/^(?:(?:compte rendu|cr|proces verbal|reunion|comite|bilan|suivi)(?: (?:de|du|des|la|le|reunion|travail|technique|projets?|multi|multiprojets|pilotage|activite|comite|techniques?))*\s*)?(?:du |le )?(?:[0-9]{1,4}(?: [0-9]{1,4}){2})?$/;
 if(preamble.length>320||preamble.split(/\r?\n/).some(line=>!ordinaryHeading.test(normalizeReportIdentity(line))))return [];
 const outsidePeriod=(date:string)=>date<scope.start||date>scope.end;
 if(reportDatesInText(preamble).some(outsidePeriod))return [];
 const selected:string[]=[];
 for(const [index,section] of sections.entries()){
  if(!section.own)continue;
  const block=text.slice(section.start,sections[index+1]?.start??text.length).trim();
  if(!hasConflictingReportProject(scope,block)&&!reportDatesInText(block).some(outsidePeriod))selected.push(block);
  if(selected.length===8)break;
 }
 return selected;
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
 if(projectLabel&&(!draft.references.projectId||project)){
  const anchor={project:projectLabel,terms,start:'',end:'',intervention:''};
  const knownOther=identities(otherProjects.flatMap(other=>[other.name,other.code])).filter(alias=>!terms.some(term=>normalizeReportIdentity(term)===normalizeReportIdentity(alias)));
  const title=draft.title||'';
  // A copied invoice can still point to the former project and its private
  // folder. Require an explicit selection when the title names another project.
  if(project&&!projectReference(anchor,title)&&knownOther.some(term=>identityInText(readableReportText(title),term))){
   const warnings=['Le titre et le projet lié diffèrent. Vérifiez le projet et les dates avant la recherche.'];
   return {scope:{project:'',terms:[],start:'',end:'',intervention:''},ranges:[],warnings,requiresDates:true};
  }
  for(const name of [...terms]){
   if(!/^[a-z]{2,}(?:[-_][a-z]{2,})+$/i.test(name))continue;
   const compact=name.replace(/[-_]/g,'');
   if(compact.length>=6&&!knownOther.some(term=>normalizeReportIdentity(term).replace(/ /g,'')===compact.toLowerCase()))terms.push(compact);
  }
  const ids=new Set<string>();
  if(projectReference(anchor,title)&&!hasConflictingReportProject({...anchor,otherTerms:knownOther},title))
   maritimeIds(title).forEach(id=>ids.add(id));
  for(const reference of draft.references.additionalReferences||[]){
   if(/^(?:code|reference|identifiant) (?:du )?projet(?: interreg)?$/.test(normalizeReportIdentity(reference.label)))
    maritimeIds(reference.value).forEach(id=>ids.add(id));
  }
  // Verified in the project's application and budget file names. Only use
  // this fallback for a linked project without its own programme identifier.
  if(!ids.size&&project&&normalizeReportIdentity(project.name)==='unit mab'&&!terms.some(term=>maritimeIds(term).length))ids.add('00283');
  if(ids.size===1){
   const [id]=ids;
   if(!knownOther.some(term=>maritimeIds(term).includes(id)))terms.push('IF Marittimo'+id,'IF Marittimo '+id);
  }
 }
 const distinctTerms=identities(terms);
 const own=new Set(distinctTerms.map(normalizeReportIdentity));
 const otherTerms=identities(otherProjects.flatMap(other=>[other.code,other.name])).filter(term=>!own.has(normalizeReportIdentity(term))).slice(0,40);
 const scope:ReportSearchScope={project:projectLabel,terms:distinctTerms,...(otherTerms.length?{otherTerms}:{}),start:'',end:'',intervention:''};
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
 if(Object.keys(raw).some(key=>!['project','terms','otherTerms','start','end','intervention'].includes(key)))throw new Error('Périmètre du relevé invalide.');
 for(const key of ['project','start','end','intervention'])if(typeof raw[key]!=='string'||(raw[key] as string).length>(key==='start'||key==='end'?10:300))throw new Error('Périmètre du relevé invalide.');
 if(!Array.isArray(raw.terms)||raw.terms.length>20||raw.terms.some(term=>typeof term!=='string'||term.length>300))throw new Error('Références du projet invalides.');
 if(raw.otherTerms!==undefined&&(!Array.isArray(raw.otherTerms)||raw.otherTerms.length>40||raw.otherTerms.some(term=>typeof term!=='string'||term.length>300)))throw new Error('Références des autres projets invalides.');
 const project=(raw.project as string).trim(),start=raw.start as string,end=raw.end as string;
 if(!identity(project))throw new Error('Renseignez le nom ou le code du projet ; un libellé générique ne suffit pas.');
 if(!rangeValid({start,end}))throw new Error('Choisissez une date de début et une date de fin valides, dans cet ordre.');
 const terms=identities([project,...raw.terms as string[]]),own=new Set(terms.map(normalizeReportIdentity));
 const otherTerms=identities(Array.isArray(raw.otherTerms)?raw.otherTerms:[]).filter(term=>!own.has(normalizeReportIdentity(term)));
 // Never search for a private address or a shared URL as a project identifier.
 // Dropping part of a reference could silently broaden it to another project.
 if(terms.some(term=>maskReportText(term)!==term))throw new Error('Utilisez un nom ou un code de projet sans lien ni coordonnées personnelles.');
 return {project,terms,...(otherTerms.length?{otherTerms}:{}),start,end,intervention:maskReportText((raw.intervention as string).trim())};
}

const contextualScore={folder:55,attachment:54,conversation:44,correspondents:32};

/** A matching date is required. Contextual links must refer to a configured project alias. */
export function scoreReportSource(scope:ReportSearchScope,source:Pick<ReportSource,'title'|'text'|'date'|'projectEvidence'>){
 const empty={matched:false,score:0,matches:[] as string[]};
 if(!rangeValid(scope)||!reportDateValid(source.date)||source.date<scope.start||source.date>scope.end)return empty;
 const aliases=identities([scope.project,...scope.terms]);
 const readableTitle=readableReportText(source.title),readableText=readableReportText(source.text);
 const titleMatches=aliases.filter(term=>identityInText(readableTitle,term));
 const matches=aliases.filter(term=>titleMatches.includes(term)||identityInText(readableText,term));
 const evidence=source.projectEvidence;
 if(evidence){
  const reference=aliases.find(term=>normalizeReportIdentity(term)===normalizeReportIdentity(evidence.reference));
  if(!reference||!Object.hasOwn(contextualScore,evidence.kind)||hasConflictingReportProject(scope,source.title+'\n'+source.text))return empty;
  if(!matches.length)matches.push(reference);
 }
 if(!matches.length)return empty;
 const title=' '+normalizeReportIdentity(source.title)+' ',text=' '+normalizeReportIdentity(source.text)+' ';
 const intervention=normalizeReportIdentity(scope.intervention||'');
 const base=evidence?contextualScore[evidence.kind]:titleMatches.length?100:60;
 return {matched:true,score:base+Math.min(20,(matches.length-1)*5)+(intervention&&(title+text).includes(' '+intervention+' ')?10:0),matches};
}
export function sourceInReportScope(scope:ReportSearchScope,source:Pick<ReportSource,'title'|'text'|'date'|'projectEvidence'>){return scoreReportSource(scope,source).matched;}

/** Keep project identities untouched. Meeting minutes and attachments often
 * concatenate the committee acronym and number, e.g. "Verbale_COPIL5". */
export function reportTopicText(value:string){
 return normalizeReportIdentity(value).replace(/\b(copil|cotech)(\d{1,3})\b/g,'$1 n $2');
}

/** A specific subject can document a topic even when the reply is empty or brief. */
export function reportSubjectHasWorkTopic(title:string){
 if(/\b(?:copil|cotech|agenda|chronoprogramme|cronoprogramma|livrables?|calendrier des livrables|suivi budgetaire)\b/.test(reportTopicText(title)))return true;
 if(/\b(?:reunions?|riunion[ei]|ateliers?|workshops?|visioconferences?|visios?|groupes? de travail|grupp[oi] di lavoro|incontr[oi]|meetings?|tavol[oi] tecnic[oi])\b/.test(normalizeReportIdentity(title)))return true;
 return /\b(?:crf|c1n|copil|cotech|compte rendu(?: financier)?|comptes rendus(?: financiers)?|rapports? (?:financiers?|d avancement|partenaires?|projet)|(?:rp|r) \d+|partner report|project report|rapporto (?:partner|di progetto)|rendicontazion[ei]|giustificativ[io]|certificateur|certificatore|dossier administratif|pieces justificatives|demande de paiement|domanda di pagamento|jems|synergie|comite de pilotage|comite technique|comitato|verbale|documentazione amministrativa|controle de premier niveau|controllo di primo livello|regularisation|regolarizzazione)\b/.test(normalizeReportIdentity(title));
}

/** Prioritize likely work excerpts. Only the server can verify an action. */
export function reportActivityScore(text:string){
 const completed=/\b(?:transmis|transmise|envoye|envoyee|depose|deposee|saisi|saisie|regularise|regularisee|formalise|formalisee|verifie|verifiee|controle|controlee|finalise|finalisee|redige|redigee|corrige|corrigee|realise|realisee|echange|echanges|tenue|tenu|effectue|effectuee|traite|traitee|pris en compte|mis a jour|animee?s?|participe|preparee?s?|redigee?s?|coordonne(?:e|es|s)?|trasmess[oaie]|inviat[oaie]|redatt[oaie]|partecipato|animat[oaie]|coordinat[oaie]|organizzat[oaie]|svolt[oaie]|verificat[oaie])\b/;
 const sending=/\b(?:(?:je vous|nous vous) (?:transmets|transmettons|envoie|envoyons|joins|adressons)|(?:vi |le )?(?:trasmetto|trasmettiamo|inoltriamo))\b/;
 const work=/\b(?:crf|c1n|copil|cotech|certificateur|compte rendu|comptes rendus|dossier|piece|pieces|rapport|rapports|declaration|reunions?|comites?|certification|controle|justificatifs|livrable|comitato|riunion[ei]|verbale|rapporto|rendiconto|giustificativi)\b/;
 const pending=/\b(?:pas|aucun|aucune|annulee?s?|reste a|a faire|en attente|merci de|veuillez|sera|seront|demain|prochainement|prevue?s?|prevoit|non|da fare|in attesa|previst[oaie]|annullat[oaie]|domani|sara|saranno)\b/;
 let score=0;
 for(const line of text.split(/\r?\n|[.!?;]\s+/)){
  const phrase=normalizeReportIdentity(line);
  const specific=work.test(phrase);
  if((completed.test(phrase)||sending.test(phrase))&&!pending.test(phrase)){
   if(specific)return 72;
   score=Math.max(score,40);
  }else if(specific)score=Math.max(score,4);
 }
 return score;
}
