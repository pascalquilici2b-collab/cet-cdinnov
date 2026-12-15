import type {ReportSearchScope,ReportSource,ReportSuggestion} from './billing-report-assist';
import {hasConflictingReportProject,normalizeReportIdentity,reportDatesInText,sourceInReportScope} from './billing-report-scope.ts';
import {ownsReportAction,reportBusinessLines,reportEvidenceCandidates,reportProofContext,reportSourceFraming} from './billing-report-evidence.ts';
import {hasMaskedReportText,maskReportText} from './billing-report-privacy.ts';

type Excerpt=Pick<ReportSource,'id'|'kind'|'title'|'text'|'date'|'direction'|'projectEvidence'>;
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
export const injected=(value:string)=>/(?:ignore|oublie|disregard)[^\n.]{0,80}(?:instruction|consigne|prompt)|(?:system|developer)\s+(?:message|prompt)|(?:retourne|reponds|output)[^\n.]{0,60}(?:sourceids|confirmed|json)|<\|(?:system|assistant|im_start)\b/i.test(value);
const particularActivity=(text:string)=>/\b(?:copil|cotech|comite de pilotage|comite technique|(?:rp|r) \d{1,3})\b/.test(normalizeReportIdentity(text));
const uncertain=(value:string)=>{
 if(/\b(?:reportee?s?|rinviat[oaie]|postponed|convocations?|convocazion[ei]|invitations?|inviti?)\b/.test(normalizeReportIdentity(value)))return true;
 if(/\b(?:annullat\w*|previst\w*|domani|prossimamente|sara|saranno|dovr\w*|in programma|da confermare|in attesa|non ancora|avremmo|se avessimo)\b/.test(normalizeReportIdentity(value)))return true;
 const text=value.replace(/\bmerci de (?:votre|vos|ton|tes) (?:retour|message|reponse|réponse|courriel|mail|aide)(?:[.!]|$)/gi,'');
 return /\?/.test(text)||/\b(?:pas|jamais|non|aucun\w*|annul\w*|retir\w*|retract\w*|retrait|si|merci\s+de|veuillez|prevu\w*|envisag\w*|souhait\w*|devr\w*|pourr\w*|sera|seront|serait|seraient|lorsque|quand|conditionnel|prochainement|demain)\b|\b(?:une\s+fois|a\s+(?:faire|preparer|confirmer|transmettre|deposer|valider|utiliser|reprendre|rediger|ecrire|copier)|en\s+(?:attente|cours|preparation)|sous\s+reserve|demande\s+de\s+(?:preparer|transmettre|deposer))\b|\b(?:preparer|finaliser|transmettr|envoyer|deposer|valider|organiser)(?:ai|as|a|ons|ez|ont)\b|illisib|incertain|unreadable|uncertain/.test(normalizeReportIdentity(text));
};
const doneVerb='(?:(?:participe|realise|prepare|finalise|envoye|depose|valide|effectue|organise|anime|redige|controle|verifie|consolide|coordonne|echange|actualise|renseigne|regularise|formalise|traite|assure)(?:e|es|s)?|saisi(?:e|es|s)?|transmis(?:e|es)?|tenu(?:e|es|s)?|produit(?:e|es|s)?|suivi(?:e|es|s)?|mis a jour)';
const pastAction=new RegExp('\\b(?:(?:j ai|je (?:vous |lui |leur )?ai|nous (?:vous |lui |leur )?avons|vous avez|on a|avons|a ete|ont ete|votre equipe a|cdinnov a)\\s+(?:\\w+\\s+){0,3}'+doneVerb+'|(?:dossier|rapport|crf|c1n|compte rendu|reunion|pieces|travaux)\\b.{0,100}\\b'+doneVerb+')\\b');
const completed=(value:string)=>pastAction.test(normalizeReportIdentity(value))||/^(?:pour information )?(?:je vous transmets|nous vous transmettons|envoye(?:e|es|s)?)\b/.test(normalizeReportIdentity(value));
function foreignProject(value:string,scope:ReportSearchScope){
 const allowed=[scope.project,...scope.terms].map(term=>normalizeReportIdentity(term).replace(/^projet /,''));
 // In « rapport de projet R.1 », R.1 is the deliverable's identifier.
 value=value.replace(/\brapport (?:de )?projet[ \t]+(?=R\.?[ \t]*\d{1,3}\b)/gi,'rapport ');
 const codes=[scope.project,...scope.terms].filter(term=>/[\p{Pd}\u2212\u00ad]/u.test(term)).map(normalizeReportIdentity);
 // A quotation can mention another attached project code without the word
 // "projet". A genuine identity elsewhere in the source cannot validate it.
 for(const match of value.matchAll(/[\p{L}\p{N}]+(?:[\p{Pd}\u2212\u00ad][\p{L}\p{N}]+)+/gu)){
  const identity=normalizeReportIdentity(match[0]);
  if(!allowed.includes(identity)&&codes.some(code=>(' '+identity+' ').includes(' '+code+' ')))return true;
 }
 for(const match of value.matchAll(/\bprojet[ \t]+([^\r\n:;!?]+)/gi)){
  const identity=normalizeReportIdentity(match[1].split(/\.(?:\s+|$)/)[0]);
  if(/^(?:de|du|des|d|en|ce|cet|cette|notre|votre|son|leur|concerne|europeen|global|pilote|actuel|commun)\b/.test(identity))continue;
  if(!allowed.some(term=>identity===term||identity.startsWith(term+' ')&&new RegExp('^(?:a |ont |est |reste |sera |seront |'+doneVerb+'\\b)').test(identity.slice(term.length+1))))return true;
 }
 return false;
}
const outsideDates=(value:string,scope:ReportSearchScope)=>reportDatesInText(value).some(date=>date<scope.start||date>scope.end);
function actionContext(value:string,scope:ReportSearchScope){
 // A project's lifetime is not the date of the reported work. Only an entire,
 // explicitly labelled date-range line is metadata; quotes and titles remain
 // untouched, and any extra action/instruction on the line keeps every date.
 const date='(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.]\\d{1,2}[/.]\\d{4})';
 const duration=new RegExp('^\\s*(?:durée|période) du projet\\s*:\\s*(?:du\\s+)?('+date+')\\s*(?:au|à|[-–—])\\s*('+date+')\\s*[.]?\\s*$','i');
 return value.split(/\r?\n/).filter(line=>{
  const match=duration.exec(line);if(!match)return true;
  const start=reportDatesInText(match[1]),end=reportDatesInText(match[2]);
  return start.length!==1||end.length!==1||start[0]>scope.start||end[0]<scope.end;
 }).join('\n');
}
const otherActor=(value:string)=>/\bpar (?!cdinnov\b|notre equipe\b|votre equipe\b|mail\b|courriel\b|email\b|portail\b|chorus\b)|\b(?:prestataire|fournisseur|titulaire|partenaire|client)\s+(?:a|ont)\b/.test(normalizeReportIdentity(value));
const neutral=new Set(('a au aux avec ce ces d de des du en et la le les l pour sur un une projet programme ' +
 'suivi preparation actualisation constitution consolidation verification coordination gestion traitement renseignement mise jour echanges confirmer').split(' '));
const activities:Record<string,RegExp>={participation:/\bparticipe\b/,preparation:/\bprepare(?:e|es|s)?\b/,transmission:/\btransmis(?:e|es)?\b/,depot:/\bdepose(?:e|es|s)?\b/,finalisation:/\bfinalise(?:e|es|s)?\b/,redaction:/\bredige(?:e|es|s)?\b/,verification:/\bverifie(?:e|es|s)?\b/,validation:/\bvalide(?:e|es|s)?\b/,controle:/\bcontrole(?:e|es|s)?\b/,actualisation:/\b(?:actualise(?:e|es|s)?|mis a jour)\b/,organisation:/\borganise(?:e|es|s)?\b/,animation:/\banime(?:e|es|s)?\b/,realisation:/\b(?:realise|effectue)(?:e|es|s)?\b/,production:/\bproduit(?:e|es|s)?\b/,consolidation:/\bconsolide(?:e|es|s)?\b/,coordination:/\bcoordonne(?:e|es|s)?\b/,echanges:/\bechange(?:e|es|s)?\b/,suivi:/\bsuivi(?:e|es|s)?\b/};
Object.assign(activities,{saisie:/\bsaisi(?:e|es|s)?\b/,renseignement:/\brenseigne(?:e|es|s)?\b/,regularisation:/\bregularise(?:e|es|s)?\b/,formalisation:/\bformalise(?:e|es|s)?\b/,traitement:/\btraite(?:e|es|s)?\b/,transmission:/\b(?:transmis(?:e|es)?|transmets|transmettons|envoye(?:e|es|s)?)\b/});
/** Compare the action as well as its object. Preparing and sending a report
 * are different steps, as are two meetings on different dates. */
export function reportActivityKey(text:string){
 const normalized=normalizeReportIdentity(text)
  .replace(/\bcomptes? rendus? financiers?\b/g,'crf')
  .replace(/\bcomite de pilotage\b/g,'copil').replace(/\bcomite technique\b/g,'cotech')
  .replace(/\bmis(?:e)? a jour\b/g,'actualisation');
 return normalized.split(' ').filter(word=>!/^([dl]|le|la|les|un|une|de|du|des|au|aux|a|par|ete|ont|est|nous|avons|j|ai|cdinnov)$/.test(word))
  .map(word=>Object.keys(activities).find(action=>activities[action].test(word))||word)
  .sort((a,b)=>Number(Object.hasOwn(activities,b))-Number(Object.hasOwn(activities,a))).join(' ');
}
export function sameReportActivity(a:Pick<ReportSuggestion,'text'>,b:Pick<ReportSuggestion,'text'>){
 return reportActivityKey(a.text)===reportActivityKey(b.text);
}
function professional(text:string,scope:ReportSearchScope,canonical:boolean){
 if(hasMaskedReportText(text)||maskReportText(text)!==text)return false;
 if(/[\r\n`<>]|https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(text)||/\b(?:bonjour|bonsoir|salut|cordialement|madame|monsieur|password|secret|token|jeton|iban|bic|nir)\b|mot de passe|cle (?:d )?api|api key|code d acces|securite sociale/.test(normalizeReportIdentity(text))||/\b\d{1,4}\s+(?:rue|avenue|boulevard|chemin|route)\b/i.test(text)||/(?:\+33|0)[ .-]?[1-9](?:[ .-]?\d{2}){4}\b|\+\d[\d ().-]{7,}\d|\b00[1-9]\d[\d ().-]{6,}\d\b/.test(text))return false;
 // Canonical business labels consist of fixed vocabulary, a numbered
 // deliverable or an explicitly dated committee and its stated venue.
 if(canonical)return true;
 const identities=[scope.project,...scope.terms].map(normalizeReportIdentity);
 const allowed=new Set([...neutral,...Object.keys(activities),...identities,...identities.flatMap(value=>value.split(' ')),'crf','c1n','cdinnov','cdi','ctc','interreg','ue','feder','pdf','rapport','dossier','reunion','transmis','effectuee','finalise','copil','cotech','rp']);
 // Personal names from mail signatures must not become report lines. Project
 // identities and the small set of business acronyms remain usable.
 if([...normalizeReportIdentity(text).matchAll(/\b(?:a|avec|par|pour)\s+([a-z]{2,})\s+([a-z]{2,})\b/g)].some(match=>!allowed.has(match[1])&&!allowed.has(match[2])))return false;
 return [...text.matchAll(/(?<![\p{L}\p{N}])[A-ZÀ-ÖØ-Þ][\p{L}\p{N}\p{Pd}\u2212\u00ad]+/gu)].every(match=>allowed.has(normalizeReportIdentity(match[0])));
}
function reformulatedActivity(text:string,quotes:string[],scope:ReportSearchScope){
 const proof=quotes.filter(quote=>completed(quote)&&!uncertain(quote));if(!proof.length)return false;
 const normalized=normalizeReportIdentity(text),words=normalized.split(' '),source=normalizeReportIdentity(proof.join(' '));
 const actions=Object.keys(activities).filter(action=>words.includes(action));if(!actions.length||!actions.includes(words[0]))return false;
 if(actions.some(action=>!activities[action].test(source)))return false;
 const supported=new Set(normalizeReportIdentity(proof.join(' ')+' '+scope.project+' '+scope.terms.join(' ')).split(' '));
 return words.every(word=>actions.includes(word)||neutral.has(word)&&!Object.hasOwn(activities,word)||supported.has(word));
}
/** Quotations validate the proposed words, business role and source ownership;
 * the model's confirmed flag alone never enables a completed-action suggestion. */
export function decodeReportSuggestions(output:unknown,scope:ReportSearchScope,sources:Excerpt[],limit=6):ReportSuggestion[]{
 const model=output as {choices?:{finish_reason?:string;message?:{content?:unknown}}[];finish_reason?:string;response?:unknown}|null;
 if(model?.finish_reason==='length'||model?.choices?.[0]?.finish_reason==='length')throw Error('truncated');
 const raw=model?.choices?.[0]?.message?.content??model?.response??output;
 if(typeof raw==='string'&&new TextEncoder().encode(raw).length>24000)throw Error('large');
 const value=typeof raw==='string'?JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g,'')):raw;
 if(!object(value)||!Array.isArray(value.suggestions)||value.suggestions.length>24||new TextEncoder().encode(JSON.stringify(value)).length>24000)throw Error('schema');
 const known=new Map(sources.filter(source=>sourceInReportScope(scope,source)&&!injected(source.text+'\n'+source.title)&&!reportSourceFraming(source.text)).map(source=>[source.id,source]));
 const result:ReportSuggestion[]=[],seen=new Set<string>();
 for(const candidate of value.suggestions){
  if(!object(candidate)||Object.keys(candidate).some(k=>!['text','sourceIds','confirmed','evidence'].includes(k)))continue;
  const {text,sourceIds,confirmed,evidence}=candidate;
  if(typeof text!=='string'||text.trim().length<10||text.length>600||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)||injected(text)||foreignProject(text,scope)||hasConflictingReportProject(scope,text)||typeof confirmed!=='boolean'||!Array.isArray(sourceIds)||sourceIds.length<1||sourceIds.length>6||new Set(sourceIds).size!==sourceIds.length||sourceIds.some(id=>typeof id!=='string'||!known.has(id))||!Array.isArray(evidence)||evidence.length<1||evidence.length>6)continue;
  const provenQuotes:string[]=[],ownQuotes:string[]=[],cited=new Set<string>();let valid=true,canonical=false;
  for(const item of evidence){
   if(!object(item)||Object.keys(item).some(k=>!['sourceId','quote'].includes(k))||typeof item.sourceId!=='string'||!sourceIds.includes(item.sourceId)||typeof item.quote!=='string'||item.quote.trim().length<10||item.quote.length>1600||!known.get(item.sourceId)?.text.includes(item.quote)||injected(item.quote)||foreignProject(item.quote,scope)||hasConflictingReportProject(scope,item.quote)){valid=false;break;}
   const source=known.get(item.sourceId)!;
   // A narrow quotation cannot hide an old date, a pending/negative introduction
   // or a different actor in the supplied excerpt. Ambiguous context stays manual.
   if(outsideDates(source.title+'\n'+actionContext(source.text,scope),scope)||outsideDates(item.quote,scope)||outsideDates(text,scope)){valid=false;break;}
   cited.add(item.sourceId);
   const context=reportProofContext(source.text,item.quote);
   if(!uncertain(context)&&!otherActor(context)&&ownsReportAction(source,item.quote)){
    provenQuotes.push(item.quote);
    if(!uncertain(source.text)&&!otherActor(source.text))ownQuotes.push(item.quote);
    if(reportBusinessLines(source,item.quote).includes(text.trim()))canonical=true;
   }
  }
  if(!valid||sourceIds.some(id=>!cited.has(id))||particularActivity(text)&&!canonical||!professional(text,scope,canonical))continue;
  const supported=ownQuotes.some(quote=>quote.includes(text)&&completed(text)&&!uncertain(quote));
  const advisory=canonical||reformulatedActivity(text,provenQuotes,scope);
  if(!supported&&!advisory)continue;
  const normalized=normalizeReportIdentity(text);if(seen.has(normalized))continue;
  const manual=sourceIds.some(id=>{
   const source=known.get(id)!;
   return source.projectEvidence||hasMaskedReportText(source.text)||hasMaskedReportText(source.title);
  });
  seen.add(normalized);result.push({text:text.trim(),sourceIds:sourceIds as string[],confirmed:confirmed&&supported&&!manual});
  if(result.length>=limit)break;
 }
 return result;
}

/** Local evidence recovery uses the same validator and response-size safeguards.
 * It performs no inference. Reformulated work always remains unchecked. */
export function recoverReportSuggestions(scope:ReportSearchScope,sources:Excerpt[],limit=6):ReportSuggestion[]{
 const result:ReportSuggestion[]=[],seen=new Set<string>();let batch:ReturnType<typeof reportEvidenceCandidates>=[],bytes=20;
 const collect=()=>{
  for(const item of decodeReportSuggestions({suggestions:batch},scope,sources,24)){
   const key=reportActivityKey(item.text);if(seen.has(key))continue;
   seen.add(key);result.push({...item,confirmed:false});if(result.length>=limit)break;
  }
  batch=[];bytes=20;
 };
 for(const candidate of reportEvidenceCandidates(sources)){
  const size=new TextEncoder().encode(JSON.stringify(candidate)).length+1;
  if(batch.length===24||bytes+size>23000){collect();if(result.length>=limit)return result;}
  batch.push(candidate);bytes+=size;
 }
 if(batch.length&&result.length<limit)collect();return result;
}
