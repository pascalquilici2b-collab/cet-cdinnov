import type {ReportDraftLead,ReportSearchScope,ReportSuggestion,ReportSuggestionInput} from './billing-report-assist';
import {hasConflictingReportProject,normalizeReportIdentity,projectReference,reportDatesInText,reportTopicText,sourceInReportScope} from './billing-report-scope.ts';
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
 {id:'meetings',pattern:/\b(?:copil|cotech|reunions?|riunion[ei]|comites?|comitat[oi]|verbal[ei]|comptes? rendus? de reunion|visio|visioconference|videoconferen[cz][ea]|groupes? de travail|grupp[oi] di lavoro|ateliers?|workshop|kick off|evenement de lancement|evento di lancio)\b/,label:'les réunions'},
 {id:'partner-report',pattern:/\b(?:rapport partenaire|rapporto del partner|partner report|rp \d{1,3})\b/,label:'le rapport partenaire'},
 {id:'project-report',pattern:/\b(?:rapport (?:de )?projet|rapporto di progetto|project report)\b/,label:'le rapport de projet'},
 {id:'platforms',pattern:/\b(?:synergie|jems)\b/,label:'les outils de suivi'},
 {id:'partnership',pattern:/\b(?:consortium|coordination (?:du partenariat|des partenaires)|coordinamento del partenariato|chef de file|capofila|capo fila)\b/,label:'le partenariat'},
 {id:'agreement',pattern:/\b(?:conventions? (?:de projet|de partenariat)|convenzion[ei] di (?:progetto|partenariato))\b/,label:'les conventions du partenariat'},
 {id:'budget',pattern:/\b(?:budget|suivi financier|plan de financement|monitoraggio finanziario|piano di finanziamento)\b/,label:'le suivi financier'},
 {id:'communication',pattern:/\b(?:supports? de communication|material[ei] di comunicazione|plan de communication|piano di comunicazione)\b/,label:'la communication'},
 {id:'technical',pattern:/\b(?:activites techniques|attivita tecniche)\b/,label:'les activités techniques'},
 {id:'deliverables',pattern:/\b(?:livrables?|deliverables?|rapport d avancement|rapporto di avanzamento)\b/,label:'les livrables'},
 {id:'agenda',pattern:/\b(?:ordre du jour|ordine del giorno|agenda)\b/,label:'l’ordre du jour'},
 {id:'schedule',pattern:/\b(?:chronoprogramme|cronoprogramma|calendrier (?:des )?livrables|calendario dei deliverable)\b/,label:'le calendrier du projet'},
];
function labelFor(id:string,text:string,fallback:string){
 if(id==='schedule'&&/\bcalendrier (?:des )?livrables\b/.test(text))return 'le calendrier des livrables';
 if(id==='partner-report'||id==='project-report'){
  const code=id==='partner-report'?'rp':'r',numbers=[...new Set(Array.from(text.matchAll(new RegExp('\\b'+code+' (\\d{1,3})\\b','g')),match=>match[1]))];
  return numbers.length===1?fallback+' '+code.toUpperCase()+'.'+numbers[0]:fallback;
 }
 if(id==='certification'){
  if(/\b(?:retours?|riscontro|riscontri|osservazioni)\b/.test(text)&&/\b(?:certificateur|certificatore|c1n)\b/.test(text))return 'les retours du certificateur de premier niveau';
  if(/\b(?:demandes?|richiesta|richieste)\b/.test(text)&&/\b(?:certificateur|certificatore|c1n)\b/.test(text))return 'les demandes du certificateur de premier niveau';
 }
 if(id==='meetings'){
  if(/\b(?:verbal[ei]|comptes? rendus? (?:de |de la )reunion)\b/.test(text))return 'les comptes rendus de réunion';
  if(/\b(?:kick off|evenement de lancement|evento di lancio|reunion de lancement|riunione di avvio)\b/.test(text))return 'l’événement de lancement';
  if(/\b(?:groupes? de travail|grupp[oi] di lavoro)\b/.test(text))return 'le groupe de travail';
  if(/\b(?:atelier|workshop)\b/.test(text))return 'l’atelier';
  if(/\b(?:reunion de coordination|riunione di coordinamento)\b/.test(text))return 'la réunion de coordination';
  if(/\b(?:reunion technique|riunione tecnica)\b/.test(text))return 'la réunion technique';
  if(/\b(?:visio|visioconference|videoconferen[cz][ea])\b/.test(text))return 'la visioconférence';
  return /\b(?:comites?|comitat[oi])\b/.test(text)?'le comité':'les réunions';
 }
 if(id==='agreement'&&/\b(?:conventions? de projet|convenzion[ei] di progetto)\b/.test(text))return 'la convention de projet';
 if(id==='budget'&&/\bbudget\b/.test(text))return 'le budget';
 if(id==='communication'&&/\b(?:supports? de communication|material[ei] di comunicazione)\b/.test(text))return 'les supports de communication';
 if(id==='deliverables'&&/\b(?:rapport d avancement|rapporto di avanzamento)\b/.test(text))return 'le rapport d’avancement';
 if(id==='platforms'){
  const synergie=/\bsynergie\b/.test(text),jems=/\bjems\b/.test(text);
  return synergie&&jems?'les plateformes Synergie et Jems':synergie?'la plateforme Synergie':'la plateforme Jems';
 }
 return fallback;
}
function committeeText(scope:ReportSearchScope,source:Source):string|null|undefined{
 const visible=source.title+'\n'+source.text,normalized=reportTopicText(visible);
 const pilot=/\b(?:copil|comite de pilotage|comitato di pilotaggio)\b/,technical=/\b(?:cotech|comite technique|comitato tecnico)\b/;
 const copil=pilot.test(normalized),cotech=technical.test(normalized);if(!copil&&!cotech)return;
 const lines=visible.split(/\r?\n/).filter(line=>pilot.test(reportTopicText(line))||technical.test(reportTopicText(line)));
 const dates=[...new Set(lines.flatMap(reportDatesInText))];
 if(dates.some(date=>date<scope.start||date>scope.end))return null;
 const date=dates.length===1?dates[0]:undefined;
 const committees=copil&&cotech?'au COPIL et au COTECH':copil?'au COPIL':'au COTECH';
 const uncertain=visible.includes('?')||/\b(?:invitation|invitations|invito|invitati|prevu\w*|previst\w*|prossim\w*|demain|sera|seront|demande\w*|richiest\w*|veuillez|pouvez|merci de|aucun\w*|sans|pas|non|annul\w*|retract\w*|retir\w*|reporte\w*|rinviat\w*|domani|sara|a confirmer|da confermare)\b/.test(normalized);
 const role=!uncertain&&source.direction==='sent'&&source.kind==='mail'&&ownsReportAction(source,source.text)&&/^(?:animation et participation|animazione e partecipazione)\b/.test(normalizeReportIdentity(source.text));
 let text=(role?'Animation et participation ':'Échanges relatifs ')+committees;
 const numbers=new Set([...normalized.matchAll(/\b(?:copil|cotech) (?:n|numero) (\d{1,3})\b/g)].map(match=>match[1]));
 if(numbers.size===1&&!(copil&&cotech))text+=' n°'+[...numbers][0];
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

function subjectWords(text:string){
 return normalizeReportIdentity(text)
  .replace(/\bcomptes? rendus? financiers?\b/g,'crf')
  .replace(/\b(?:certificateur|controleur|controle) de (?:1er|premier) niveau\b/g,'c1n')
  .replace(/\bcomite de pilotage\b/g,'copil').replace(/\bcomite technique\b/g,'cotech')
  .replace(/\b(reunion|comite|rapport|convention|support|plateforme|atelier)s\b/g,'$1')
  .split(' ').filter(word=>word&&!/^(?:a|au|aux|avec|de|du|des|d|l|le|la|les|et|sur|plateforme)$/.test(word));
}

/** Suppress the topic already described by a concrete action. A thread can
 * cover several subjects, so neither the source id nor a generic meeting
 * label alone is enough to discard another date, report number or role. */
export function reportLeadCovered(lead:ReportDraftLead,suggestion:ReportSuggestion){
 const normalized=normalizeReportIdentity(lead.text);
 if(normalized===normalizeReportIdentity(suggestion.text))return true;
 const subject=normalized.replace(/^(?:echanges (?:sur|relatifs|avec)|elements relatifs) /,'');
 if(subject===normalized)return false;
 const code=/\b(?:rp|r) \d{1,3}\b/.exec(subject)?.[0],dates=reportDatesInText(lead.text);
 if(code&&code!==/\b(?:rp|r) \d{1,3}\b/.exec(normalizeReportIdentity(suggestion.text))?.[0])return false;
 if(dates.length&&!dates.every(date=>reportDatesInText(suggestion.text).includes(date)))return false;
 if(!code&&!dates.length&&!lead.sourceIds.some(id=>suggestion.sourceIds.includes(id)))return false;
 const facts=new Set(subjectWords(suggestion.text)),words=subjectWords(subject);
 if(facts.has('copil')||facts.has('cotech')){facts.add('comite');facts.add('reunion');}
 if(facts.has('consortium')||facts.has('partenaires')||(facts.has('chef')&&facts.has('file')))facts.add('partenariat');
 return words.length>0&&words.every(word=>facts.has(word));
}

/** Observed topics are drafting aids, never completed-work evidence. Labels are
 * neutral except for explicitly sourced committee wording/date/place; no executor,
 * personal address or effort is inferred. Project links and source dates remain
 * mandatory, including for subject-only mail. */
export function reportDraftLeads(scope:ReportSearchScope,sources:Source[],limit=6):ReportDraftLead[]{
 type Lead=ReportDraftLead&{priority:number};
 const grouped=new Map<string,Map<string,Lead>>();
 const maximum=Number.isFinite(limit)?Math.max(1,Math.min(24,Math.floor(limit))):6;
 for(const source of sources){
  const visible=source.title+'\n'+source.text;
  if(!sourceInReportScope(scope,source)||unsafe(visible)||conflicts(scope,visible))continue;
  const text=reportTopicText(visible);
  for(const topic of topics){
   if(!topic.pattern.test(text))continue;
   const committee=topic.id==='meetings'?committeeText(scope,source):undefined;if(committee===null)continue;
   let label=labelFor(topic.id,text,topic.label);
   if(topic.id==='deliverables'&&label===topic.label&&topics.some(item=>item!==topic&&item.pattern.test(text)))continue;
   if(topic.id==='meetings'&&!committee){
    const dates=reportDatesInText(visible);
    if(dates.some(date=>date<scope.start||date>scope.end))continue;
    if(dates.length===1&&/\b(?:reunion|riunione|atelier|workshop|visio(?:conference)?|videoconference|videoconferenza|groupe de travail|gruppo di lavoro)(?: de coordination| di coordinamento| technique| tecnica)? (?:du|del|le|il) \d/.test(text)){
     const [year,month,day]=dates[0].split('-');
     label=(label==='les réunions'?'la réunion':label)+' du '+day+'/'+month+'/'+year;
    }
   }
   const draft=committee??wording(source.kind,label),rank=priority(topic.id,label,draft);
   // Keep distinct dated events and numbered deliverables while combining
   // replies about the same event, even when a later message states the role.
   const key=committee?committee.replace(/^(?:Animation et participation|Échanges relatifs) /,'').split(' à ')[0]:
    ['meetings','project-report','partner-report'].includes(topic.id)?label:topic.id;
   const bucket=grouped.get(topic.id)??new Map<string,Lead>();
   grouped.set(topic.id,bucket);
   const previous=bucket.get(key);
   if(previous&&previous.text===draft){if(previous.sourceIds.length<6&&!previous.sourceIds.includes(source.id))previous.sourceIds.push(source.id);}
   else if(!previous||rank>previous.priority)bucket.set(key,{text:draft,sourceIds:[source.id],priority:rank});
  }
 }
 // Cover distinct topics first. One long discussion must not crowd out all
 // financial, administrative or coordination leads.
 const groups=topics.map(topic=>{
  const bucket=grouped.get(topic.id);
  if(!bucket)return [];
  if(bucket.size>1)bucket.delete(topic.label);
  return [...bucket.values()].sort((a,b)=>b.priority-a.priority);
 });
 const result:ReportDraftLead[]=[];
 for(let index=0;index<maximum;index++)for(const group of groups){
  const lead=group[index];if(!lead)continue;
  result.push({text:lead.text,sourceIds:lead.sourceIds});
  if(result.length>=maximum)return result;
 }
 return result;
}
