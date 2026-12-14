import {minor,dateValid} from '../marches/domain.mjs';
import {amountInQuote,dateInQuote} from '../marches/ai-domain.mjs';
import {roleLabels,dateTokens,amountTokens,emptyEvidence,assignEvidence} from './billing-engagement-evidence';
import type {EngagementField,EngagementEvidence} from './billing-engagement-evidence';

const normalized=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLocaleLowerCase('fr').replace(/\bh\s*\.\s*t\s*\.?/g,'ht');
const marked=(value:string)=>/illisib|incertain|unreadable|uncertain|non\s+lisible|[□�]/i.test(value);
const fields=Object.keys(roleLabels) as (keyof typeof roleLabels)[];
const possibleLabel=(value:string)=>/^(?:references?\b|ref(?:\.|\s)|numero\b|n[°ºo.]|bon\b|commande\b|marche\b|contrat\b|accord[- ]cadre\b|service\b|code\b|engagement\b|date\b|montant\b|total\b|net\b|autre\b)/.test(normalized(value));
function labelField(label:string):EngagementField|null{
 const value=normalized(label);
 for(const field of fields)if(roleLabels[field].test(value))return field;
 return /^(?:autre\s+reference|references?\s+[aà]\s+rappeler)\s*[:=–-]?$/.test(value)?'otherReference':null;
}
function sourceDate(value:string):string|null{
 const tokens=[...value.matchAll(dateTokens)];if(tokens.length!==1)return null;
 const token=tokens[0][0];
 if(value.replace(token,'').trim().replace(/[.]/g,''))return null;
 const numeric=token.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)||token.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
 if(numeric){const [year,month,day]=numeric[1].length===4?[numeric[1],numeric[2],numeric[3]]:[numeric[3],numeric[2],numeric[1]],date=year+'-'+month.padStart(2,'0')+'-'+day.padStart(2,'0');return dateValid(date)&&dateInQuote(date,token)?date:null;}
 const literal=token.match(/^(\d{1,2})(?:er)?\s+\S+\s+(\d{4})$/u);if(!literal)return null;
 // Reuse the domain's French month abbreviations and evidence rules.
 for(let month=1;month<=12;month++){const date=literal[2]+'-'+String(month).padStart(2,'0')+'-'+literal[1].padStart(2,'0');if(dateValid(date)&&dateInQuote(date,token))return date;}
 return null;
}
function sourceAmount(value:string,label:string):number|null{
 const context=normalized(value+' '+label);
 if(/\bttc\b|toutes\s+taxes/.test(context)||!/(?:\bht\b|hors\s+taxes)/.test(context))return null;
 value=value.replace(/\u2009/g,'\u202f');
 const tokens=[...value.matchAll(amountTokens)];if(tokens.length!==1)return null;
 const token=tokens[0][0],rest=normalized(value.replace(token,''));
 if(!/^(?:(?:€|eur|euros?)\s*)?(?:ht|hors\s+taxes)?\s*[.]?$/.test(rest))return null;
 let number=token.replace(/[\s\u00a0\u202f\u2009]/g,'');
 if(number.includes(','))number=number.replace(/\./g,'').replace(',','.');else if(/^\d{1,3}(?:\.\d{3})+$/.test(number))number=number.replace(/\./g,'');
 try{const amount=minor(number);return amount!==null&&amountInQuote(amount,token)?amount:null;}catch{return null;}
}
function valueFor(field:EngagementField,value:string,label:string):string|number|null{
 value=value.trim();if(!value||value.length>300||marked(value)||labelField(value)||/[\x00-\x1f\x7f]/.test(value))return null;
 // OCR sometimes joins a standalone order number and a sentence of prose.
 // Keep internal dots, and never trim a second label or a possible identifier.
 if(field==='reference'){
  const sentence=value.match(/^([\p{L}\p{N}][\p{L}\p{N}._/-]*)\.\s+(\p{Lu}[\p{L} ]+)\.?$/u);
  if(sentence&&!possibleLabel(sentence[2]))value=sentence[1];
 }
 // A flattened sentence can contain several labels without table delimiters.
 // Keep such composite values manual rather than absorbing another field.
 if(/[:=]|\.\s+(?:service|date|total|montant|reference|ref\.|marche|contrat|engagement|n[°ºo]|numero)\b/i.test(normalized(value)))return null;
 if(/^(?:acheteur|client|fournisseur|emetteur|titulaire|objet|contact|adresse|quantite|prix\s+unitaire(?:\s+(?:ht|ttc))?|total\s+ttc|date\s+de\s+livraison)(?:\s*[:=].*)?$/i.test(normalized(value)))return null;
 if(field==='date')return sourceDate(value);
 if(field==='amountMinor')return sourceAmount(value,label);
 if(/^(?:non\s+(?:renseigne|communique)|inconnu|a\s+(?:completer|confirmer)|neant|sans\s+objet|n\/a)$/i.test(normalized(value)))return null;
 if(field==='reference'||field==='marketReference'||field==='engagement'){
  if(value.length>(field==='reference'?120:300)||!/[\d/_-]/.test(value)||!/^[\p{L}\p{N}][\p{L}\p{N} ._/-]*$/u.test(value))return null;
 }
 return value;
}
function ownsDate(text:string,position:number,label:string){
 if(!/^date(?:\s+d['’](?:emission|edition))?\s*[:=–-]?$/.test(normalized(label)))return true;
 const owner=text.slice(0,position).split(/[\r\n|\t;]|\.\s+(?=[A-ZÀ-ÖØ-Þ])/u).reverse().find(row=>/^[ \t]*(?:bon\s+de\s+commande|facture|devis|avoir|signature|bon\s+pour\s+accord)\b/i.test(row));
 return !!owner&&/^[ \t]*bon\s+de\s+commande\b/i.test(owner);
}
/** Deterministic advisory facts. Labels and values must occupy their own cell,
 * one immediate value row, or an exactly aligned header/value table. Each fact
 * retains a contiguous original quote; uncertain rows never contribute. */
export function extractEngagementLabels(text:string):EngagementEvidence{
 const result=emptyEvidence(),rows=[...text.matchAll(/[^\r\n]+/g)].map(m=>({text:m[0],start:m.index!}));
 const add=(field:EngagementField,label:string,value:string,quote:string,position:number)=>{
  if(marked(quote)||quote.length>2000||field==='date'&&!ownsDate(text,position,label))return;
  const parsed=valueFor(field,value,label);if(parsed!==null)assignEvidence(result,field,parsed,quote);
 };
 for(let index=0;index<rows.length;index++){
  const row=rows[index];if(marked(row.text)||row.text.length>2000)continue;
  if(!/[|\t;]/.test(row.text)&&!possibleLabel(row.text))continue;
  const cells=row.text.split(/[|\t;]/),next=rows[index+1];
  const adjacent=!!next&&/^\r?\n$/.test(text.slice(row.start+row.text.length,next.start));
  // A full header row is usable only with one value in every corresponding cell.
  const headers=cells.map(labelField),values=adjacent?next.text.split(/[|\t;]/):[];
  if(cells.length>1&&headers.every(Boolean)&&values.length===cells.length&&!marked(next.text)){
   for(let c=0;c<cells.length;c++)add(headers[c]!,cells[c],values[c],text.slice(row.start,next.start+next.text.length),row.start);
  }
  for(let cellIndex=0;cellIndex<cells.length;cellIndex++){
   const cell=cells[cellIndex],standalone=labelField(cell);
   if(standalone){
    if(cellIndex+1<cells.length)add(standalone,cell,cells[cellIndex+1],row.text,row.start+row.text.indexOf(cell)+cell.length);
    else if(cells.length===1&&adjacent&&!/[|\t;]/.test(next.text)&&!labelField(next.text)&&!/^(?:bon\s+de\s+commande)\s*$/i.test(cell.trim()))add(standalone,cell,next.text,text.slice(row.start,next.start+next.text.length),row.start+row.text.length);
    continue;
   }
   if(!possibleLabel(cell))continue;
   // Longest matching prefix avoids treating "Chorus" as a Service value.
   for(let end=Math.min(cell.length-1,180);end>0;end--){
    const label=cell.slice(0,end),field=labelField(label);if(!field||!/[\s:#=]$|\s[–-]$/.test(label)&&!/^\s/.test(cell.slice(end)))continue;
    add(field,label,cell.slice(end),cell,row.start+row.text.indexOf(cell)+end);break;
   }
  }
 }
 return result;
}
