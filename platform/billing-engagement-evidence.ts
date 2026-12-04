import {amountInQuote,dateInQuote,proof} from '../marches/ai-domain.mjs';
import {dateValid} from '../marches/domain.mjs';
export const roleLabels={
 reference:/^(?:(?:reference|ref\.?|numero|n[°ºo]|n\.)(?:\s+(?:du|de|de la))?\s+)?(?:bon(?:\s+de\s+commande)?|commande)(?:\s+(?:numero|n[°ºo]|reference|ref\.?))?\s*[:#=–-]?$/,
 marketReference:/^(?:(?:reference|ref\.?|numero|n[°ºo])(?:\s+(?:du|de|de la))?\s+)?(?:marche(?:\s+public)?|contrat|accord[- ]cadre)(?:\s+(?:n[°ºo]|numero|reference|ref\.?))?\s*[:#=–-]?$/,
 serviceCode:/^(?:(?:code|numero|n[°ºo])(?:\s+(?:du|de))?\s+)?service(?:\s+(?:chorus|destinataire|gestionnaire|prescripteur))?(?:\s+(?:code|numero|n[°ºo]))?\s*[:#=–-]?$/,
 engagement:/^(?:(?:code|reference|ref\.?|numero|n[°ºo])(?:\s+(?:d['’]|de\s+l['’]))?\s*)?engagement(?:\s+(?:chorus|juridique))?(?:\s+(?:numero|n[°ºo]))?\s*[:#=–-]?$/,
 date:/^date(?:\s+(?:du\s+bon(?:\s+de\s+commande)?|de\s+commande|d['’](?:emission|edition)(?:\s+du\s+bon(?:\s+de\s+commande)?)?))?\s*[:=–-]?$/,
 amountMinor:/^(?:montant(?:\s+(?:total|global|net))?|total(?:\s+(?:general|net))?|net)(?:\s+(?:ht|hors\s+taxes))?(?:\s+net)?\s*[:=–-]?$/
};
export const dateTokens=/\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{1,2}(?:er)?[ \t]+[\p{L}.]+[ \t]+\d{4})\b/gu;
export const amountTokens=/(?<![\d.,])\d+(?:(?:[ .\u00a0\u202f]\d{3})+)?(?:[,.]\d{1,2})?(?![\d.,])/g;
/** An exact quotation proves the characters, not the business role. A bare
 * value is acceptable only when its own source line has the qualified label;
 * an unrelated label on an adjacent line cannot supply that qualification. */
export function qualifiedReference(text:string,quote:string,value:string,field:keyof typeof roleLabels):boolean{
 if(/[\r\n]/.test(value))return false;
 const occurrences=[...quote.matchAll(new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'giu'))];
 for(let offset=text.indexOf(quote);offset!==-1;offset=text.indexOf(quote,offset+1))for(const match of occurrences){
  const position=offset+match.index!,start=Math.max(text.lastIndexOf('\n',position-1),text.lastIndexOf('\r',position-1))+1;
  if(field==='amountMinor'&&(/[\d.,]/.test(text[position-1]||'')||/[\d.,]/.test(text[position+match[0].length]||'')))continue;
  // PDF/OCR rows may contain tab-separated cells or consecutive field sentences.
  // Restrict the prefix to this actual cell/sentence; never borrow another row.
  const cells=text.slice(start,position).split(/[|\t]/),current=cells.at(-1)!;
  const cell=!current.trim()&&cells.length>1?cells.at(-2)!:current;
  const label=cell.trimEnd().split(/\.\s+(?=[A-ZÀ-ÖØ-Þ])/u).at(-1)!.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr').replace(/\bh\s*\.\s*t\s*\.?/g,'ht');
  if(!roleLabels[field].test(label))continue;
  // A generic Date label needs an explicit purchase-order document context.
  if(field==='date'&&/^date(?:\s+d['’](?:emission|edition))?\s*[:=–-]?$/.test(label)){
   const owner=text.slice(0,position).split(/[\r\n|\t]|\.\s+(?=[A-ZÀ-ÖØ-Þ])/u).reverse().find(row=>/^[ \t]*(?:bon\s+de\s+commande|facture|devis|avoir|signature|bon\s+pour\s+accord)\b/i.test(row));
   if(!owner||!/^[ \t]*bon\s+de\s+commande\b/i.test(owner))continue;
  }
  if(field==='amountMinor'){
   const suffix=text.slice(position+match[0].length).split(/[\r\n|\t]/)[0];
   const after=suffix.match(/^[ \t]*(?:€|EUR|euros?)?[ \t]*(H\.?\s*T\.?\b|hors taxes\b|TTC\b)/i)?.[1];
   if(after&&/TTC/i.test(after))continue;
   if(!/\bht\b|hors\s+taxes/.test(label)&&!after)continue;
  }
  return true;
 }
 return false;
}
export type EngagementField='reference'|'date'|'amountMinor'|'marketReference'|'engagement'|'serviceCode'|'otherReference';
export interface EngagementEvidence {fields:Partial<Record<EngagementField,string|number>>;quotes:Partial<Record<EngagementField,string>>;conflicts:Set<EngagementField>;}
export const uncertainEngagementRow=(value:string)=>/illisib|incertain|unreadable|uncertain|non\s+lisible|[□�]/i.test(value);
export function emptyEvidence():EngagementEvidence{return {fields:{},quotes:{},conflicts:new Set()};}
export function assignEvidence(target:EngagementEvidence,field:EngagementField,value:string|number,quote:string){
 if(target.conflicts.has(field))return;
 const comparable=(s:string)=>s.normalize('NFKC').toLocaleLowerCase('fr').replace(/\s+/g,' ').trim().replace(/[.]$/,'');
 const old=target.fields[field],same=typeof old==='string'&&typeof value==='string'?comparable(old)===comparable(value):old===value;
 if(old!==undefined&&!same){delete target.fields[field];delete target.quotes[field];target.conflicts.add(field);}
 else if(old===undefined){target.fields[field]=value;target.quotes[field]=quote;}
}
/** Model claims keep the existing source-role checks, independently of fallback. */
export function verifyEngagementFacts(text:string,value:unknown):EngagementEvidence{
 const result=emptyEvidence(),part={text,document_id:''};
 const facts=value&&typeof value==='object'&&'facts' in value?(value as {facts:unknown}).facts:null;
 for(const fact of Array.isArray(facts)?facts:[]){
  if(!fact||typeof fact!=='object')continue;
  const {field}=fact;let {quote}=fact;
  if(!['reference','date','amountMinor','marketReference','engagement','serviceCode','otherReference'].includes(field)||typeof quote!=='string'||quote.length<5||quote.length>2000)continue;
  // Restore a source span for harmless PDF/OCR punctuation or whitespace changes.
  // The shared matcher preserves every word and numeric token; role checks still
  // run on the original source, never the model's rewritten quotation.
  if(!text.includes(quote)){quote=proof(quote,part)?.note;if(!quote)continue;}
  let uncertain=false;
  for(let offset=text.indexOf(quote);offset!==-1;offset=text.indexOf(quote,offset+1)){
   const start=Math.max(text.lastIndexOf('\n',offset-1),text.lastIndexOf('\r',offset-1))+1,end=text.indexOf('\n',offset+quote.length);
   if(uncertainEngagementRow(text.slice(start,end<0?undefined:end))){uncertain=true;break;}
  }
  if(uncertain)continue;
  if(field==='amountMinor'){
   if(Number.isSafeInteger(fact.value)&&fact.value>=0&&fact.value<=1e14&&amountInQuote(fact.value,quote)&&/\bH\.?\s*T\.?\b|hors taxes/i.test(quote)&&[...quote.matchAll(amountTokens)].some(m=>amountInQuote(fact.value,m[0])&&qualifiedReference(text,quote,m[0],'amountMinor')))assignEvidence(result,field,fact.value,quote);
  }else if(typeof fact.value==='string'&&fact.value.trim()&&fact.value.length<=300){
   if(field==='date'){
    if(!dateValid(fact.value)||!dateInQuote(fact.value,quote)||![...quote.matchAll(dateTokens)].some(m=>dateInQuote(fact.value,m[0])&&qualifiedReference(text,quote,m[0],'date')))continue;
   }else if(!quote.toLocaleLowerCase('fr').includes(fact.value.toLocaleLowerCase('fr')))continue;
   if((field==='reference'||field==='marketReference'||field==='serviceCode'||field==='engagement')&&!qualifiedReference(text,quote,fact.value,field))continue;
   assignEvidence(result,field,fact.value.trim(),quote);
  }
 }
 return result;
}
export function mergeEngagementEvidence(model:EngagementEvidence,fallback:EngagementEvidence):EngagementEvidence{
 const result=emptyEvidence();result.conflicts=new Set([...model.conflicts,...fallback.conflicts]);
 for(const source of [model,fallback])for(const field of Object.keys(source.fields) as EngagementField[])assignEvidence(result,field,source.fields[field]!,source.quotes[field]!);
 return result;
}
