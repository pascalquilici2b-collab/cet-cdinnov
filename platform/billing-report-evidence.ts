import type {ReportSuggestionInput} from './billing-report-assist';
import {normalizeReportIdentity,reportDatesInText} from './billing-report-scope.ts';

type Source=ReportSuggestionInput['sources'][number];
export interface ReportEvidenceCandidate {text:string;sourceIds:string[];confirmed:false;evidence:{sourceId:string;quote:string}[];}
const themes=(value:string)=>{
 const normalized=normalizeReportIdentity(value),words=normalized.match(/\b(?:crf|c1n|dossier|dossiers|rapport|rapports|reunion|reunions|pieces|depenses|budget|budgets)\b/g)?.map(word=>word.replace(/s$/,''))||[];
 if(/\bcomptes? rendus? financiers?\b/.test(normalized))words.push('crf');
 if(/\bcertificateur de premier niveau\b/.test(normalized))words.push('c1n');
 return new Set(words);
};
const framing=(value:string)=>/\b(?:esempio di (?:frase|testo|messaggio)|esemplificativo|ipotetico|modello di (?:mail|messaggio)|frase da (?:copiare|utilizzare)|exemple|formulation|citation|fictif|fictive|hypothetique|modele de (?:mail|message)|phrase a (?:utiliser|copier)|une fois termine|travail reste a faire)\b|\b(?:copiez|recopiez|reprenez|copier|recopier|reprendre) (?:la |le |ce |cette )?(?:phrase|texte|message) (?:suivante?|ci dessous|a copier)\b/.test(normalizeReportIdentity(value));
export {framing as reportSourceFraming};

/** An independent later question must not invalidate an earlier completed action.
 * Keep every character before/inside the proof paragraph. Only clearly separate
 * later questions about another business object (or a plain closing) may be left
 * out; ambiguous framing and references to the same object stay in context. */
export function reportProofContext(text:string,quote:string){
 const index=text.indexOf(quote);if(index<0||index!==text.lastIndexOf(quote)||framing(text))return text;
 const separators=[...text.matchAll(/\r?\n[ \t]*\r?\n/g)];
 const before=separators.filter(match=>match.index+match[0].length<=index).at(-1);
 const after=separators.find(match=>match.index>=index+quote.length);
 if(!after)return text;
 const start=before?before.index+before[0].length:0,paragraph=text.slice(start,after.index),objects=themes(paragraph);
 if(!objects.size)return text;
 const later=text.slice(after.index+after[0].length).split(/\r?\n[ \t]*\r?\n/).map(value=>value.trim()).filter(Boolean);
 if(!later.length)return text;
 for(const part of later){
  const normalized=normalizeReportIdentity(part);
  if(/^(?:cordialement|bien cordialement|bonne journee|bonne fin de journee|bien a vous|merci|merci pour votre retour)$/.test(normalized))continue;
  const other=themes(part);
  if(!other.size||[...other].some(value=>objects.has(value))||!/^(?:pouvez vous|pourriez vous|merci de|veuillez)\b/.test(normalized)||/\b(?:annul\w*|retir\w*|retract\w*|retrait|aucun\w*|jamais|pas|non|precedent\w*|erreur|finalement)\b/.test(normalized))return text;
 }
 return text.slice(0,after.index);
}

const actions=[
 {verb:/\bsaisi(?:e|es|s)?\b/g,label:'Saisie'},
 {verb:/\brenseigne(?:e|es|s)?\b/g,label:'Renseignement'},
 {verb:/\bregularise(?:e|es|s)?\b/g,label:'Régularisation'},
 {verb:/\bformalise(?:e|es|s)?\b/g,label:'Formalisation'},
 {verb:/\btraite(?:e|es|s)?\b/g,label:'Traitement'},
 {verb:/\bprepare(?:e|es|s)?\b/g,label:'Préparation'},
 {verb:/\bfinalise(?:e|es|s)?\b/g,label:'Finalisation'},
 {verb:/\b(?:transmis(?:e|es)?|transmets|transmettons)\b/g,label:'Transmission'},
 {verb:/\bverifie(?:e|es|s)?\b/g,label:'Vérification'},
 {verb:/\bcontrole(?:e|es|s)?\b/g,label:'Contrôle'},
 {verb:/\bconsolide(?:e|es|s)?\b/g,label:'Consolidation'},
 {verb:/\b(?:actualise(?:e|es|s)?|mis a jour)\b/g,label:'Actualisation'},
 {verb:/\bechange(?:e|es|s)?\b/g,label:'Échanges'},
 {verb:/\b(?:assure(?:e|es|s)?|suivi(?:e|es|s)?)\b/g,label:'Suivi'},
];
const objects=[
 ['comptes rendus financiers','des comptes rendus financiers','sur les comptes rendus financiers'],['compte rendu financier','du compte rendu financier','sur le compte rendu financier'],
 ['certificateur de premier niveau','avec le certificateur de premier niveau','avec le certificateur de premier niveau'],
 ['retours sur le dossier c1n','des retours sur le dossier C1N','sur les retours du dossier C1N'],
 ['dossiers crf','des dossiers CRF','sur les dossiers CRF'],['dossier crf','du dossier CRF','sur le dossier CRF'],
 ['dossiers c1n','des dossiers C1N','sur les dossiers C1N'],['dossier c1n','du dossier C1N','sur le dossier C1N'],
 ['pieces justificatives','des pièces justificatives','sur les pièces justificatives'],['pieces administratives','des pièces administratives','sur les pièces administratives'],
 ['dossier administratif','du dossier administratif','sur le dossier administratif'],['suivi administratif','administratif','sur le suivi administratif'],
 ['compte rendu','du compte rendu','sur le compte rendu'],['crf','du CRF','sur le CRF'],['c1n','du C1N','sur le C1N'],
 ['depenses','des dépenses','sur les dépenses'],['dossiers','des dossiers','sur les dossiers'],['dossier','du dossier','sur le dossier'],['rapport','du rapport','sur le rapport'],
];
const ownPast=/^(?:pour information )?(?:cdinnov a|j ai|je (?:vous |lui |leur )?ai|nous (?:vous |lui |leur )?avons)\b/;
const acknowledged=/^(?:(?:merci pour votre (?:travail|intervention) )?vous avez|votre equipe a|cdinnov a)\b/;
const presentTransmission=/^(?:pour information )?(?:je vous transmets|nous vous transmettons)\b/;

/** First-person statements belong to the sender, never to the owner of the
 * drive holding a copy. A document can independently name CDInnov as actor. */
export function ownsReportAction(source:Source,quote:string){
 const words=normalizeReportIdentity(quote);
 if(source.kind==='mail'){
  const index=source.text.indexOf(quote);
  if(index<0||/(?:^|\n)\s*(?:>|(?:de|da|from)\s*:|[- ]*(?:original message|message d.origine|messaggio originale)\b)/im.test(source.text.slice(0,index+quote.length)))return false;
  if(source.direction==='sent')return !/\b(?:vous avez|votre equipe a|avete)\b/.test(words);
 }
 if(/\b(?:nous|notre|j ai|je|on a|io|noi|ho|abbiamo|nostr[oaie])\b/.test(words))return false;
 if(/\b(?:cdinnov (?:a|ha)|par cdinnov|da cdinnov)\b/.test(words))return true;
 if(source.kind==='mail')return source.direction==='received'&&/\b(?:vous avez|votre equipe|votre intervention|avete)\b/.test(words);
 // Historical impersonal document statuses such as « Dossier CRF transmis »
 // remain usable. A statement written in someone else's voice needs an actor.
 return !/\b(?:j ai|je|nous|notre|nos|on a|vous|votre|ho|io|abbiamo|noi|nostr[oaie]|partner|partenaire (?:a|ont)|prestataire|fornitore)\b/.test(normalizeReportIdentity(source.text));
}

const committeeNames:Record<string,string>={
 copil:'COPIL','comite de pilotage':'COPIL','comitato di pilotaggio':'COPIL',
 cotech:'COTECH','comite technique':'COTECH','comitato tecnico':'COTECH'
};
const committeeObject='(?:'+Object.keys(committeeNames).join('|')+')';
const committeeExpression=new RegExp('^(?:(?:au|al|il|le|du) )?('+committeeObject+')(?: (?:et|e) (?:(?:au|al|il|le|du) )?('+committeeObject+'))?(?: |$)');
const businessVerbs:Record<string,string>={
 prepare:'Préparation',preparato:'Préparation',anime:'Animation',animato:'Animation',
 participe:'Participation',partecipato:'Participation',transmis:'Transmission',envoye:'Transmission',
 trasmesso:'Transmission',inviato:'Transmission',transmets:'Transmission',transmettons:'Transmission',
 trasmetto:'Transmission',trasmettiamo:'Transmission',redige:'Rédaction',redatto:'Rédaction',
 echange:'Échanges',interloquito:'Échanges',
};
const businessVerb=Object.keys(businessVerbs).join('|');
const predicates=new RegExp('^('+businessVerb+')(?: (?:et|e) ('+businessVerb+'))? (.+)$');

/** Short business formulas are bilingual, grounded and safe to copy. Only a
 * completed predicate directly governing the recognized object is translated. */
export function reportBusinessLines(source:Source,quote:string):string[]{
 const index=source.text.indexOf(quote);
 if(index<0||index>0&&!/[.!?\n]\s*$/.test(source.text.slice(0,index)))return [];
 const words=normalizeReportIdentity(quote);
 const subject=/^(?:pour information )?(?:cdinnov (?:a|ha)|j ai|je (?:vous |lui |leur )?ai|nous (?:vous |lui |leur )?avons|vous avez|votre equipe a|(?:noi )?abbiamo|(?:io )?ho|avete) /;
 const predicate=subject.test(words)?words.replace(subject,''):source.direction==='sent'&&source.kind==='mail'?words.replace(/^(?:je vous |nous vous |vi )(?=transmets |transmettons |trasmetto |trasmettiamo )/,''):'';
 if(!predicate||predicate===words||!ownsReportAction(source,quote))return [];
 const match=predicates.exec(predicate);if(!match)return [];
 const labels=[...new Set(match.slice(1,3).filter(Boolean).map(verb=>businessVerbs[verb]))],object=match[3];
 const committee=committeeExpression.exec(object);
 if(committee){
  const names=[...new Set(committee.slice(1,3).filter(Boolean).map(name=>committeeNames[name]))];
  const dates=reportDatesInText(quote);
  // Only attach a date/place when they qualify this committee, without an
  // intervening noun or another event. Never expose free-form directions.
  const tail=object.slice(committee[0].length).trim();
  const eventDate=dates.length===1&&/^(?:du|le|del|il|tenu le) \d/.test(tail)?dates[0]:'';
  const date=eventDate?' du '+eventDate.slice(8)+'/'+eventDate.slice(5,7)+'/'+eventDate.slice(0,4):'';
  const place=eventDate?/\d{4}[ \t]+[àa][ \t]+(\p{Lu}[\p{Ll}’'-]{2,30}(?:,[ \t]*\p{Lu}[\p{Ll}’'-]{2,30})?)[.!]?[ \t]*$/u.exec(quote)?.[1]:'';
  return labels.filter(label=>['Participation','Préparation','Animation'].includes(label)).map(label=>{
   const article=label==='Participation'?'au ':'du ';
   return label+' '+names.map(name=>article+name).join(' et ')+date+(place?' à '+place:'');
  });
 }
 // RP.1 and R.1 belong to different deliverables. Missing or inconsistent
 // numbers must never be supplied by the file name or by another source.
 const report=/^(?:(?:le|il) )?(?:(?:rapport partenaire|rapporto del partner|partner report|rapport projet|rapport de projet|rapporto di progetto|project report) )?(rp|r) (\d{1,3})(?: |$)/.exec(object);
 if(report){
  const partner=report[1]==='rp';
  if(partner&&/\b(?:projet|progetto|project)\b/.test(report[0])||!partner&&/\b(?:partenaire|partner)\b/.test(report[0]))return [];
  return labels.filter(label=>['Transmission','Rédaction','Préparation'].includes(label)).map(label=>label+' du rapport '+(partner?'partenaire RP.':'de projet R.')+report[2]);
 }
 if(labels.includes('Échanges')&&/^(?:avec le certificateur de (?:1er|premier) niveau|con il certificatore di primo livello)\b/.test(object))return ['Échanges avec le certificateur de premier niveau'];
 return [];
}

/** Generate bounded candidates, never finished suggestions. The backend must
 * revalidate scope, dates, context, authorship and every contiguous quotation. */
export function reportEvidenceCandidates(sources:Source[]):ReportEvidenceCandidate[]{
 const result:ReportEvidenceCandidate[]=[];
 for(const source of sources){
  if(framing(source.text))continue;
  for(const match of source.text.matchAll(/[^\r\n.!?]+(?:\.(?=[\p{L}\d])[^\r\n.!?]+)*[.!?]?/gu)){
   let quote=match[0].trim();quote=quote.replace(/^(?:Bonjour|Bonsoir)(?:[ \t]+[^,\n]{1,60})?[,!][ \t]*/i,'');
   if(quote.length<10||quote.length>1600||/[«»“”"]/.test(quote))continue;
   const work=reportBusinessLines(source,quote);
   if(work.length){
    for(const text of work)result.push({text,sourceIds:[source.id],confirmed:false,evidence:[{sourceId:source.id,quote}]});
    if(result.length>=120)return result;
    continue;
   }
   const normalized=normalizeReportIdentity(quote),sent=source.kind==='mail'&&source.direction==='sent',received=source.kind==='mail'&&source.direction==='received';
   const lead=(source.kind==='file'||sent)&&ownPast.test(normalized)?ownPast:received&&acknowledged.test(normalized)?acknowledged:undefined;
   const present=sent&&presentTransmission.test(normalized)&&!/\b(?:demain|prochainement|des que|apres|si|lorsque|quand|sous reserve)\b/.test(normalized);
   for(const action of actions)for(const verb of normalized.matchAll(action.verb)){
    const prefix=normalized.slice(0,verb.index),tail=normalized.slice(verb.index+verb[0].length).split(/\b(?:et|puis|mais|tandis|alors)\b/)[0];
    const chain=lead?prefix.replace(lead,'').trim().split(' ').filter(Boolean):[];
    const active=!!lead&&chain.every(word=>['bien','deja','egalement','aussi','et','puis'].includes(word)||actions.some(item=>word.match(item.verb)?.join('')===word));
    const passive=(source.kind==='file'||sent)&&/\b(?:a ete|ont ete|est|sont)\s*$/.test(prefix)||source.kind==='file'&&objects.some(([words])=>[words,'le '+words,'la '+words,'les '+words].includes(prefix.trim()));
    if(!active&&!passive&&!(present&&action.label==='Transmission'))continue;
    const description=passive?prefix:tail,object=objects.find(([words])=>(' '+description+' ').includes(' '+words+' '));
    if(!object||action.label==='Suivi'&&object[0]!=='suivi administratif'||object[0]==='certificateur de premier niveau'&&action.label!=='Échanges')continue;
    const text=action.label+' '+object[action.label==='Échanges'?2:1];
    result.push({text,sourceIds:[source.id],confirmed:false,evidence:[{sourceId:source.id,quote}]});
    if(result.length>=120)return result;
   }
  }
 }
 return result;
}
