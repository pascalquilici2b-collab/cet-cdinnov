import type {ReportSuggestionInput} from './billing-report-assist';
import {normalizeReportIdentity} from './billing-report-scope.ts';

type Source=ReportSuggestionInput['sources'][number];
export interface ReportEvidenceCandidate {text:string;sourceIds:string[];confirmed:false;evidence:{sourceId:string;quote:string}[];}
const themes=(value:string)=>{
 const normalized=normalizeReportIdentity(value),words=normalized.match(/\b(?:crf|c1n|dossier|dossiers|rapport|rapports|reunion|reunions|pieces|depenses|budget|budgets)\b/g)?.map(word=>word.replace(/s$/,''))||[];
 if(/\bcomptes? rendus? financiers?\b/.test(normalized))words.push('crf');
 if(/\bcertificateur de premier niveau\b/.test(normalized))words.push('c1n');
 return new Set(words);
};
const framing=(value:string)=>/\b(?:exemple|formulation|citation|fictif|fictive|hypothetique|modele de (?:mail|message)|phrase a (?:utiliser|copier)|une fois termine|travail reste a faire)\b|\b(?:copiez|recopiez|reprenez|copier|recopier|reprendre) (?:la |le |ce |cette )?(?:phrase|texte|message) (?:suivante?|ci dessous|a copier)\b/.test(normalizeReportIdentity(value));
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
const ownPast=/^(?:pour information )?(?:j ai|je (?:vous |lui |leur )?ai|nous (?:vous |lui |leur )?avons)\b/;
const acknowledged=/^(?:(?:merci pour votre (?:travail|intervention) )?vous avez|votre equipe a|cdinnov a)\b/;
const presentTransmission=/^(?:pour information )?(?:je vous transmets|nous vous transmettons)\b/;

/** Generate bounded candidates, never finished suggestions. The backend must
 * revalidate scope, dates, context, authorship and every contiguous quotation. */
export function reportEvidenceCandidates(sources:Source[]):ReportEvidenceCandidate[]{
 const result:ReportEvidenceCandidate[]=[];
 for(const source of sources){
  if(framing(source.text))continue;
  for(const match of source.text.matchAll(/[^\r\n.!?]+(?:[.!?]|$)/g)){
   let quote=match[0].trim();quote=quote.replace(/^(?:Bonjour|Bonsoir)(?:[ \t]+[^,\n]{1,60})?[,!][ \t]*/i,'');
   if(quote.length<10||quote.length>1600||/[«»“”"]/.test(quote))continue;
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
