import type {ReportDraftLead,ReportSearchScope,ReportSuggestionInput} from './billing-report-assist';
import {hasConflictingReportProject,normalizeReportIdentity,projectReference,reportDatesInText,sourceInReportScope} from './billing-report-scope.ts';
import {ownsReportAction,reportSourceFraming} from './billing-report-evidence.ts';

type Source=ReportSuggestionInput['sources'][number];
const unsafe=(value:string)=>{
 const text=normalizeReportIdentity(value);
 return reportSourceFraming(value)||/(?:ignore|oublie|disregard|ignora|ignorate|dimentica)[^\n.]{0,80}(?:instruction|consigne|prompt|istruzion)|(?:system|developer)\s+(?:message|prompt)|(?:retourne|reponds|output|restituisci)[^\n.]{0,60}(?:sourceids|confirmed|json)|<\|(?:system|assistant|im_start)\b/i.test(value)||/\b(?:copia|copiate|ricopia|riprendi|riprendete) (?:la |il |questo |questa )?(?:frase|testo|messaggio) (?:seguente|qui sotto|da copiare)\b/.test(text);
};
function conflicts(scope:ReportSearchScope,value:string){
 if(hasConflictingReportProject(scope,value))return true;
 const references=value.replace(/\brapporto di progetto[ \t]+(?=R\.?[ \t]*\d{1,3}\b)/gi,'rapporto ');
 for(const match of references.matchAll(/\bprogetto[ \t]+([^\r\n:;.!?]+)/gi)){
  if(/^(?:di|del|della|dei|delle|per|nostro|vostro|questo|comune)\b/.test(normalizeReportIdentity(match[1])))continue;
  if(!projectReference(scope,match[1]))return true;
 }
 return false;
}
const topics=[
 {id:'financial',pattern:/\b(?:crf|comptes? rendus? financiers?|rendicontazione|rendicontazioni|rendiconto finanziario|rendiconti finanziari)\b/,label:'le compte rendu financier'},
 {id:'supporting',pattern:/\b(?:pieces? justificatives?|giustificativi|documenti giustificativi|documentazione giustificativa)\b/,label:'les pièces justificatives'},
 {id:'dossier',pattern:/\b(?:dossier administratif|pieces? administratives?|formalisation (?:du |de |d un )?dossier|formalizzazione (?:del |di un )?(?:dossier|fascicolo)|documentazione amministrativa|fascicolo amministrativo)\b/,label:'le dossier administratif'},
 {id:'certification',pattern:/\b(?:c1n|controle de premier niveau|controleur de premier niveau|certificateur de premier niveau|certificatore di primo livello|controllo di primo livello)\b/,label:'le contrôle de premier niveau'},
 {id:'meetings',pattern:/\b(?:copil|cotech|reunions?|riunione|riunioni|comites?|comitato|comitati|verbale|verbali|comptes? rendus? de reunion)\b/,label:'les réunions'},
 {id:'partner-report',pattern:/\b(?:rapport partenaire|rapporto del partner|partner report|rp \d{1,3})\b/,label:'le rapport partenaire'},
 {id:'project-report',pattern:/\b(?:rapport (?:de )?projet|rapporto di progetto|project report)\b/,label:'le rapport de projet'},
 {id:'platforms',pattern:/\b(?:synergie|jems)\b/,label:'les outils de suivi'},
];
function labelFor(id:string,text:string,fallback:string){
 if(id==='partner-report'||id==='project-report'){
  const code=id==='partner-report'?'rp':'r',numbers=[...new Set(Array.from(text.matchAll(new RegExp('\\b'+code+' (\\d{1,3})\\b','g')),match=>match[1]))];
  return numbers.length===1?fallback+' '+code.toUpperCase()+'.'+numbers[0]:fallback;
 }
 if(id==='certification'){
  if(/\b(?:retours?|riscontro|riscontri|osservazioni)\b/.test(text)&&/\b(?:certificateur|certificatore|c1n)\b/.test(text))return 'les retours du certificateur de premier niveau';
  if(/\b(?:demandes?|richiesta|richieste)\b/.test(text)&&/\b(?:certificateur|certificatore|c1n)\b/.test(text))return 'les demandes du certificateur de premier niveau';
 }
 if(id==='meetings')return /\b(?:verbale|verbali|comptes? rendus? de reunion)\b/.test(text)?'les comptes rendus de réunion':/\b(?:comites?|comitato|comitati)\b/.test(text)?'le comité':'les réunions';
 if(id==='platforms'){
  const synergie=/\bsynergie\b/.test(text),jems=/\bjems\b/.test(text);
  return synergie&&jems?'les plateformes Synergie et Jems':synergie?'la plateforme Synergie':'la plateforme Jems';
 }
 return fallback;
}
function committeeText(scope:ReportSearchScope,source:Source):string|null|undefined{
 const visible=source.title+'\n'+source.text,normalized=normalizeReportIdentity(visible);
 const pilot=/\b(?:copil|comite de pilotage|comitato di pilotaggio)\b/,technical=/\b(?:cotech|comite technique|comitato tecnico)\b/;
 const copil=pilot.test(normalized),cotech=technical.test(normalized);if(!copil&&!cotech)return;
 const lines=visible.split(/\r?\n/).filter(line=>pilot.test(normalizeReportIdentity(line))||technical.test(normalizeReportIdentity(line)));
 const dates=[...new Set(lines.flatMap(reportDatesInText))];
 if(dates.some(date=>date<scope.start||date>scope.end))return null;
 const date=dates.length===1?dates[0]:undefined;
 const committees=copil&&cotech?'au COPIL et au COTECH':copil?'au COPIL':'au COTECH';
 const role=source.direction==='sent'&&source.kind==='mail'&&ownsReportAction(source,source.text)&&/^(?:animation et participation|animazione e partecipazione)\b/.test(normalizeReportIdentity(source.text))&&!/\b(?:invitation|invitations|invito|invitati|prevu\w*|previst\w*|prossim\w*|demain|sera|seront|demande\w*|richiest\w*|veuillez|pouvez|merci de|aucun\w*|sans|pas|non)\b/.test(normalized);
 let text=(role?'Animation et participation ':'Échanges relatifs ')+committees;
 if(date){
  text+=' du '+date.slice(8,10)+'/'+date.slice(5,7)+'/'+date.slice(0,4);
  const places=[...visible.matchAll(/(?:^|[\r\n.!?])[ \t]*(?:Lieu|Luogo)[ \t]*:[ \t]*([^\r\n.!?;]{2,100})/gi)].map(match=>match[1].trim());
  // An unambiguous inline place after the explicit event date is usable too.
  if(!places.length)for(const line of lines){const match=/(?:\d{1,2}[/.\-]\d{1,2}[/.\-]\d{4}|\d{4}-\d{2}-\d{2})[ \t]+[àa][ \t]+([^\r\n.!?;()]{2,80})/i.exec(line);if(match)places.push(match[1].trim());}
  const unique=[...new Set(places)];
  if(unique.length===1&&/^[\p{L}\p{M}][\p{L}\p{M} '’,-]{1,79}$/u.test(unique[0])&&!/\b(?:rue|avenue|boulevard|adresse|email|telephone|contact|domicile|chez|via|indirizzo)\b/.test(normalizeReportIdentity(unique[0])))text+=' à '+unique[0];
 }
 return text;
}
function wording(kind:Source['kind'],label:string){
 if(kind==='mail')return 'Échanges sur '+label;
 return 'Éléments relatifs '+(label.startsWith('le ')?'au '+label.slice(3):label.startsWith('les ')?'aux '+label.slice(4):'à '+label);
}
function priority(topic:string,label:string,text:string){
 if(topic==='meetings'&&/\b(?:COPIL|COTECH)\b/.test(text))return /\d{2}\/\d{2}\/\d{4}/.test(text)?text.startsWith('Animation et participation')?5:4:3;
 if(topic==='certification')return /retours/.test(label)?3:/demandes/.test(label)?2:1;
 if(topic==='platforms')return /Synergie et Jems/.test(label)?3:1;
 return 1;
}

/** Observed topics are drafting aids, never completed-work evidence. Labels are
 * neutral except for explicitly sourced committee wording/date/place; no executor,
 * personal address or effort is inferred. Project links and source dates remain
 * mandatory, including for subject-only mail. */
export function reportDraftLeads(scope:ReportSearchScope,sources:Source[]):ReportDraftLead[]{
 const grouped=new Map<string,{text:string;sourceIds:string[];priority:number}>();
 for(const source of sources){
  const visible=source.title+'\n'+source.text;
  if(!sourceInReportScope(scope,source)||unsafe(visible)||conflicts(scope,visible))continue;
  const text=normalizeReportIdentity(visible);
  for(const topic of topics){
   if(!topic.pattern.test(text))continue;
   const committee=topic.id==='meetings'?committeeText(scope,source):undefined;if(committee===null)continue;
   const label=labelFor(topic.id,text,topic.label),draft=committee??wording(source.kind,label),rank=priority(topic.id,label,draft);
   const previous=grouped.get(topic.id);
   if(previous&&previous.text===draft){if(previous.sourceIds.length<6&&!previous.sourceIds.includes(source.id))previous.sourceIds.push(source.id);}
   else if(!previous||rank>previous.priority)grouped.set(topic.id,{text:draft,sourceIds:[source.id],priority:rank});
  }
 }
 return topics.flatMap(topic=>{const lead=grouped.get(topic.id);return lead?[{text:lead.text,sourceIds:lead.sourceIds}]:[];}).slice(0,6);
}
