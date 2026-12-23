/** Demandes du pôle de certification lues dans les mails : reconnaissance, extraction et rapprochement.
 * Rien n'est deviné : une information absente ou contradictoire reste vide, et la personne choisit. */
import {mailAliasOf,normal,parisDay,reportKey,sameClient,sameMailName,validateDossier} from './certifications-domain';
import type {Dossier,Exchange,StoredDossier} from './certifications-domain';

export const poleDomain='isula.corsica';
const poleBox='pole-certification@'+poleDomain;
export const fromPole=(address:string)=>address.trim().toLowerCase().endsWith('@'+poleDomain);

/** Mail reçu du domaine du pôle, tel que lu dans Outlook. */
export interface PoleMail {id:string;conversation:string;subject:string;name:string;address:string;/** Autres adresses du mail. */others:string[];receivedAt:string;body:string;unique:string;html?:boolean;link:string;/** Invitation ou réponse à une invitation. */event?:boolean}
export interface PoleReply {conversation:string;at:string}
export interface PoleRequest {
 id:string;/** Faux : à vérifier avant de l'enregistrer. */sure:boolean;relance:boolean;rouvert:boolean;
 projet:string;/** Nom à afficher, puis tous les noms du même client donnés par le mail. */client:string;clients:string[];periode:number|null;numero:number|null;
 /** Nombre de rapports concernés par le même mail. */rapports:number;
 recuA:string;recuLe:string;echeance:string;certificateur:string;expediteur:string;points:string[];objet:string;texte:string;lien:string;
 doutes:string[];/** Jour d'un mail plus récent annonçant la certification du même rapport. */closLe:string;/** Jour de la dernière réponse envoyée avant la demande suivante. */reponseLe:string;
}

/* ---------- Texte propre du message ---------- */
const spaces=(text:string)=>text.replace(/\r\n?/g,'\n').replace(/[\u00a0\u202f\u2007]/g,' ').replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g,'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'');
const entities:Record<string,string>={nbsp:' ',amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",eacute:'é',egrave:'è',ecirc:'ê',agrave:'à',ccedil:'ç',ugrave:'ù',ocirc:'ô',icirc:'î',rsquo:'’',laquo:'«',raquo:'»',ndash:'–',mdash:'—',hellip:'…',euro:'€',deg:'°'};
const fromHtml=(html:string)=>html.replace(/<!--[^]*?-->/g,'').replace(/<(script|style|head|svg)\b[^>]*>[^]*?<\/\1\s*>/gi,'').replace(/\s*\n\s*/g,' ').replace(/<li\b[^>]*>/gi,'\n- ').replace(/<br\b[^>]*>/gi,'\n').replace(/<\/(?:p|div|tr|h[1-6]|ul|ol|table)\s*>/gi,'\n\n').replace(/<[^>]*>/g,'')
 .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(whole,name:string)=>{if(name[0]!=='#')return entities[name.toLowerCase()]??whole;const n=/^#x/i.test(name)?parseInt(name.slice(2),16):Number(name.slice(1));return n>=32&&n<=0x10ffff?String.fromCodePoint(n):' ';});
const headerFrom=/^\W{0,3}(?:de|from|da)\W{0,3}:/i,headerNext=/^\W{0,3}(?:envoy[ée]|sent|date|à|to|objet|subject|cc|inviat[oa]|oggetto)\W{0,3}:/i;
/** Coupe au premier message cité. `cut` : une citation a été trouvée. */
function ownPart(value:string,html:boolean):{text:string;cut:boolean}{
 const rows=spaces(html?fromHtml(value):value).replace(/\[cid:[^\]]*\]/gi,'').replace(/<(?:https?:\/\/|mailto:)[^>\n]*>/gi,'').split('\n').map(row=>row.replace(/[ \t]+/g,' ').trim()),out:string[]=[];let cut=false;
 for(let i=0;i<rows.length;i++){
  const row=rows[i];
  if(/^[-_\s]{2,}\s*(?:original message|message d['’]origine|message transféré|forwarded message|messaggio originale)/i.test(row)||/^début du message (?:réexpédié|transféré)/i.test(row)
   ||headerFrom.test(row)&&(rows.slice(i+1,i+6).some(next=>headerNext.test(next))||/(?:envoy[ée]|sent)\s*:/i.test(row))
   ||/^(?:le|on|il)\s/i.test(row)&&/^(?:le|on|il)\s.{5,250}?(?:a écrit|wrote|ha scritto)\s*:/i.test(rows.slice(i,i+3).join(' '))){cut=true;break;}
  if(row.startsWith('>')){cut=true;continue;}
  if(!/^_{5,}$/.test(row))out.push(row);
 }
 return {text:out.join('\n').replace(/\n{3,}/g,'\n\n').trim(),cut};
}
const replyPrefix=/^\s*(?:(?:re|réf?|tr|fwd?|fw|rv|i|r)\s*:\s*|\[[^\]]{1,30}\]\s*)+/i;
/** Seule la partie écrite dans ce message. Le corps complet est identique dans les deux boîtes ; la version réduite
 * par Outlook, qui dépend de la boîte, ne sert que si la citation n'est pas reconnaissable. */
export function ownText(mail:Pick<PoleMail,'subject'|'body'|'unique'|'html'>):string{
 const own=ownPart(mail.body,!!mail.html);
 return own.text&&(own.cut||!replyPrefix.test(mail.subject)||!mail.unique)?own.text:ownPart(mail.unique||mail.body,!!mail.html).text;
}
/** Phrases d'un texte, les retours à la ligne simples n'en coupent pas. */
const sentences=(text:string)=>text.split(/\n{2,}/).flatMap(block=>block.replace(/\n/g,' ').split(/(?<=[.!?;])\s+(?=[A-ZÀ-Ý«"])/)).map(s=>s.trim()).filter(Boolean);

/* ---------- Dates ---------- */
const months=['janv','fevr','mars','avr','mai','juin','juil','aout','sept','oct','nov','dec'];
const dateText=String.raw`(?:(\d{1,2})(?:er)?\s+(janvier|janv|février|fevrier|févr|fevr|mars|avril|avr|mai|juin|juillet|juil|août|aout|septembre|sept|octobre|oct|novembre|nov|décembre|decembre|déc|dec)\b\.?(?:\s+(\d{4})\b)?|(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d))`;
const iso=(y:number,m:number,d:number)=>{const date=new Date(Date.UTC(y,m-1,d));return date.getUTCFullYear()===y&&date.getUTCMonth()===m-1&&date.getUTCDate()===d?date.toISOString().slice(0,10):'';};
/** Sans année, la date est la première qui suit la réception, dans les six mois. */
function dayOf(m:RegExpMatchArray,received:string):string{
 if(m[4])return iso(m[6].length===2?2000+Number(m[6]):Number(m[6]),Number(m[5]),Number(m[4]));
 const month=months.findIndex(x=>normal(m[2]).startsWith(x))+1,day=Number(m[1]);if(m[3])return iso(Number(m[3]),month,day);
 const year=Number(received.slice(0,4));for(const y of [year,year+1]){const date=iso(y,month,day);if(date>=received)return Date.parse(date)-Date.parse(received)<=183*864e5?date:'';}return '';
}
const generic=/\b(?:ces|vos|les|l|cette|votre) (?:elements?|pieces?|documents?|complements?|justificatifs?|reponses?|corrections?|informations?|integrations?|demandes?)\b|\b(?:reponse|retour|delai|repondre|jems)\b/;
/** Dates limites d'une phrase. Une date passée n'en est jamais une. */
function limitsIn(sentence:string,received:string):{date:string;firm:boolean}[]{
 return [...sentence.matchAll(new RegExp(dateText,'gi'))].flatMap((m):{date:string;firm:boolean}[]=>{
  const date=dayOf(m,received);if(!date||date<received)return [];
  const before=sentence.slice(Math.max(0,m.index-70),m.index),after=sentence.slice(m.index+m[0].length,m.index+m[0].length+30);
  if(/^\W*(?:au plus tard|dernier délai|délai de rigueur|maximum|impérativement)/i.test(after)||/(?:au plus tard|date limite|dernier délai|délai fixé|échéance)[^.;]*$/i.test(before))return [{date,firm:true}];
  return /(?:avant le|d['’]ici (?:le|au)|jusqu['’]au|soit (?:pour )?le|pour le)\s*(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)?\s*$/i.test(before)&&(asks(normal(sentence))||/\b(?:reponse|retour|delai|sous \d+ jours)\b/.test(normal(sentence)))?[{date,firm:false}]:[];
 });
}
/** Échéance du mail. Deux dates possibles : aucune n'est retenue. */
export function deadline(text:string,received:string):{date:string;several:string[]}{
 const all=sentences(text).flatMap(s=>limitsIn(s,received)),firm=all.filter(x=>x.firm),dates=[...new Set((firm.length?firm:all).map(x=>x.date))].sort();
 return dates.length===1?{date:dates[0],several:[]}:{date:'',several:dates};
}

/* ---------- Nature du message ---------- */
function asks(t:string){return /\bmerci (?:donc |ainsi )?de (?!votre |vos |ta |ton |cette |cet |ces |ce |nous avoir |m avoir )|\bveuillez (?!trouver|agreer|recevoir|noter|croire)|\bvous voudrez bien\b|\b(?:nous|je) vous (?:demandons|demande|prions|prie|invitons|invite|remercions de bien|remercie de bien|saurions gre)\b|\b(?:pourriez|pouvez) vous\b|\bil (?:nous |vous |me )?manque\b|\ben attente de\b|\bne (?:pouvons|pourrons) pas certifier\b|\b(?:pour|afin de) vous permettre\b|\bil convient de\b|\ba (?:fournir|transmettre|integrer|completer|joindre|corriger|justifier)\b/.test(t);}
const strong=/\bdemandes? (?:d )?integrations?\b|\bdemandes? (?:de )?complement(?:s|aires?)?\b|\bintegrations? (?:ci apres|suivantes?|demandees?)\b|\bvoici nos (?:observations|remarques|demandes)\b|\bexamen des (?:depenses|justificatifs)\b|\bavons examine\b|\bont ete examinees\b|\b(?:re ?ouvert|rouvert)e?\b|\bne (?:pouvons|pourrons) pas certifier\b|\bil (?:nous |vous |me )?manque\b|\b(?:pieces?|justificatifs?|documents?|elements?) (?:complementaires?|manquante?s?)\b/;
const expense=/\b(?:depenses?|certifi\w*|rapport|jems|justificatifs?|factures?|fiches? de temps|bulletins?|periode \d+|semestre \d+|controleur|frais)\b/;
const gathering=/\b(?:invitation|reunion|comite|copil|cotech|atelier|seminaire|webinaire|conference|evenement|inscription|inscrire|visite|(?:controle|verification)s? sur place|rendez vous|visioconference|ordre du jour|formation|journee d)\b/;
const reminder=/\b(?:relancer|relance|rappel|nous vous adressions|je vous adressais|a ce jour|sans (?:reponse|retour) de votre part)\b/;
const automatic=/^\s*(?:réponse automatique|automatic reply|réponse d['’]absence|absen(?:ce|t)\b|out of office|risposta automatica|accept[ée]e?\s*:|refus[ée]e?\s*:|provisoire\s*:|annul[ée]e?\s*:|non remis|undeliverable|(?:lu|read)\s*:)/i;
const absent=/^(?:bonjour )?(?:je suis (?:actuellement )?(?:absente?|en conges?)|je serai (?:absente?|en conges?)|actuellement absente?)/;
/** « Les dépenses … sont certifiées », dit au présent et sans condition. */
const certified=(text:string)=>sentences(text).some(s=>{const t=normal(s);return /\b(?:sont|ont ete|ont bien ete|est|a ete|a bien ete) (?:desormais |maintenant |donc |entierement |toutes |integralement )?certifiee?s?\b/.test(t)&&!/\b(?:lorsque|lorsqu|une fois|si|des que|avant que|afin que|pour que|tant que|quand|ne sont pas|n ont pas|n est pas|n a pas)\b/.test(t);});
type Nature='request'|'doubt'|'certified'|'other';
function nature(mail:PoleMail,text:string,dated:boolean,identified:boolean):{nature:Nature;relance:boolean}{
 const t=normal(text),s=normal(mail.subject),pole=[mail.address,...mail.others].some(a=>a.trim().toLowerCase()===poleBox),is=(n:Nature,relance=false)=>({nature:n,relance});
 if(!t||mail.event||automatic.test(mail.subject)||automatic.test(mail.subject.replace(replyPrefix,''))||absent.test(t))return is('other');
 const ask=asks(t),wants=strong.test(t),about=expense.test(t)||identified&&expense.test(s)||identified,meets=gathering.test(s)||gathering.test(t),again=reminder.test(t)&&(wants||about&&ask);
 if(certified(text))return ask&&(wants||dated)?is('doubt'):is('certified');
 const listed=/\b(?:ci apres|ci dessous|suivantes?|suivants?|voici)\b/.test(t)||/^\s*[-–—•·*▪]\s/m.test(text);
 if(meets&&!/\bdemandes? (?:d )?integrations?\b|\bexamen des depenses\b|\bavons examine\b/.test(t))return is(wants&&about&&ask?'doubt':'other');
 if(again&&(about||pole))return is('request',true);
 if(wants&&(about||pole)&&(ask||dated||listed))return is(gathering.test(s)?'doubt':'request');
 if(pole&&ask&&about)return is('request');
 return is(about&&(ask&&(dated||identified)||wants)||wants&&pole?'doubt':'other');
}

/* ---------- Projet, client et rapport ---------- */
const programme=/\b(?:interreg(?:\s+vi\s*-?\s*a)?|italie\s*[-–]?\s*france|marittim[eo]|programme)\b|\b20\d\d\s*[-–/]\s*20\d\d\b/gi;
/** « P5 » ou « période 5 » ; « R.5 » ou « rapport n° 5 ». « R2.22 » est une ligne de dépense, pas un rapport. */
const periodMark=(subject:boolean)=>new RegExp(String.raw`(?<![\p{L}\d.])(?:(?:[Pp][ée]riodes?|[Ss]emestres?)\s*(?:[Nn]\s*[°ºo]\s*)?P?|P${subject?String.raw`\s?\.?\s?`:' ?'})(\d{1,2})(?![\d\p{L}°]|[.,]\d)`,subject?'giu':'gu');
const reportMark=(subject:boolean)=>new RegExp(String.raw`(?<![\p{L}\d.])(?:[Rr]apports?\s*(?:partenaires?\s*)?(?:[Nn]\s*[°ºo]\s*)?(?:R\s?\.?\s?)?|R\s?\.?\s?)(\d{1,2})(?![\d\p{L}°]|\.\d|,\d)`,subject?'giu':'gu');
const listMark=/(?<!\p{L})(rapports|périodes|periodes|semestres)\s+(?:n\s*[°ºo]s?\s*)?(\d{1,2})\s*(?:,|et|&|\/)\s*(\d{1,2})(?![\d.])/giu;
function marks(text:string,subject:boolean){
 const periodes=new Set<number>(),numeros=new Set<number>();
 for(const m of text.matchAll(listMark))for(const n of [m[2],m[3]])(/^r/i.test(m[1])?numeros:periodes).add(Number(n));
 for(const m of text.matchAll(periodMark(subject)))periodes.add(Number(m[1]));for(const m of text.matchAll(reportMark(subject)))numeros.add(Number(m[1]));
 return {periodes:[...periodes].filter(n=>n>0).sort((a,b)=>a-b),numeros:[...numeros].filter(n=>n>0).sort((a,b)=>a-b)};
}
const tidy=(name:string)=>{const v=name.replace(/\s+/g,' ').replace(/^[\s\-–—:,;«"“|/]+|[\s\-–—:,;»"”|/&]+$/g,'').trim();return /^\S*\.\S*\.$/.test(v)?v:v.replace(/\.+$/,'');};
/** Le « + » d'un acronyme le distingue d'un autre projet. */
const projectName=(name:string)=>name.replace(/\+/g,' plus ');
export const sameMailProject=(a:string,b:string)=>sameMailName(projectName(a),projectName(b));
const filler=/^(?:(?:demandes?|integrations?|complements?|complementaires?|certifications?|certif|certificat|controles?|depenses?|relances?|rappel|urgent|examen|observations?|rapports?|periodes?|semestres?|pieces?|justificatifs?|suite|suivi|retour|premier|niveau|reponses?|finales?|sur|et|a|au|aux|d|de|des|du|la|le|les|l|euro|med|vi|n|projets?|partenaires?|clients?|pour|ci|apres)(?: |$))+$/;
const lead=/^(?:(?:demandes?|certification|certif|relance|rappel|contrôle|examen|suivi|remontée)(?:\s+(?:d['’]\s*intégrations?|(?:de\s+)?compléments?|complémentaires?|des dépenses|de dépenses))?\s*(?:(?:du|de|des|de la)\s+)?[:\s]\s*)+/i;
/** Sépare « PROJET CLIENT » grâce aux projets déjà suivis. */
function splitKnown(text:string,projects:string[]):{projet:string;rest:string}|null{
 const words=text.split(/\s+/);let found:{projet:string;rest:string}|null=null;
 for(let k=1;k<=Math.min(words.length,8);k++){const name=words.slice(0,k).join(' ');if(projects.some(p=>sameMailProject(p,name)))found={projet:tidy(name),rest:tidy(words.slice(k).join(' '))};}
 return found;
}
interface Names {projet:string;client:string;/** Un seul bloc de plusieurs mots : projet et client peut-être ensemble. */joined?:boolean}
function subjectNames(subject:string,projects:string[]):Names{
 let text=subject.replace(replyPrefix,'').replace(/_/g,' | ').replace(programme,' ').replace(listMark,' | ');
 text=text.replace(periodMark(true),' | ').replace(reportMark(true),' | ');
 const parts=text.split(/\s*[|–—]\s*|\s+-\s*|\s*-\s+|\s+\/\s+/).map(tidy).filter(Boolean);let projet='',client='';const loose:string[]=[];
 for(const part of parts){
  const labelled=part.match(/^(?:.*?\s)?projet\s+(.+?)(?:\s+(?:client|partenaire)\s+(.+))?$/i),partner=part.match(/^(?:client|partenaire)\s*:?\s+(.+)$/i);
  if(labelled&&!filler.test(normal(labelled[1]))){projet||=tidy(labelled[1]);if(labelled[2])client||=tidy(labelled[2]);}
  else if(partner)client||=tidy(partner[1]);
  else if(!filler.test(normal(part))){const name=tidy(part.replace(lead,''));if(name&&!filler.test(normal(name)))loose.push(name);}
 }
 if(!projet&&loose.length){
  const at=loose.findIndex(x=>projects.some(p=>sameMailProject(p,x)));
  if(at>=0)projet=loose.splice(at,1)[0];
  else{const known=loose.length===1?splitKnown(loose[0],projects):null;if(known){projet=known.projet;loose.splice(0,1,...known.rest?[known.rest]:[]);}else projet=loose.shift()!;
   if(!known&&!loose.length&&!client&&/\s/.test(projet))return {projet,client,joined:true};}
 }
 if(!client&&loose.length)client=loose[0];
 return {projet,client};
}
const nameEnd=String.raw`(?=\s*(?:[,;:()\n«»"]|\.(?:\s|$)|$)|\s+(?:pour|dans|au titre|concernant|relati\p{L}*|sur|du projet|de la période|du semestre|du rapport|merci|afin|nous|vous|avons|ont|a été|sont|est|et (?:avons|a|ont|le|nous|vous|il|que))(?!\p{L}))`;
/** Nom lu dans la phrase d'introduction : « du projet X », « pour le partenaire Y », « des dépenses de Y pour… ». */
function textNames(text:string):Names{
 const flat=sentences(text).slice(0,12).join('\n').replace(programme,' ').replace(/ +/g,' ');
 const project=flat.match(/(?<!\p{L})projets?\s+[«"“]?\s*((?:[\p{Lu}\d][^\s,;:()«»"“”]*|[&+-])(?:\s+(?:[\p{Lu}\d][^\s,;:()«»"“”]*|[&+-]))*)/u)?.[1]||'';
 const client=(flat.match(new RegExp(String.raw`(?<!\p{L})partenaires?\s+[«"“]?\s*(\p{Lu}[^\n]{1,150}?)`+nameEnd,'u'))
  ||flat.match(new RegExp(String.raw`(?<!\p{L})projet\s+[^\n,;:]{1,80}?\s+pour\s+(?:la\s+|le\s+|les\s+|l['’]\s*)?(\p{Lu}[^\n]{1,150}?)`+nameEnd,'u'))
  ||flat.match(new RegExp(String.raw`(?<!\p{L})dépenses\s+(?:de\s+la\s+|de\s+l['’]\s*|du\s+|des\s+|de\s+|d['’]\s*)(\p{Lu}[^\n]{1,150}?)`+nameEnd,'u')))?.[1]||'';
 // Un sigle suivi d'un numéro, « P5 » ou « R.5 », n'est ni un projet ni un client.
 const clean=(v:string)=>{const name=tidy(v.replace(/\s+(?:P\s?\d|R\s?\.?\s?\d).*$/u,'').replace(/(\p{L}{2,})\.\s.*$/u,'$1'));return /^(?:P|R)\s?\.?\s?\d/.test(name)?'':name.slice(0,200);};
 return {projet:clean(project).slice(0,120),client:clean(client)};
}
const sameParty=(a:string,b:string)=>sameMailName(a,b)||mailAliasOf(a)>=0&&mailAliasOf(a)===mailAliasOf(b)||mailAliasOf(a)<0&&mailAliasOf(b)<0&&sameClient(a,b);
interface Identity {projet:string;client:string;clients:string[];periodes:number[];numeros:number[];doutes:string[]}
/** Projet, client et rapport d'un mail. Quand l'objet et le texte se contredisent, l'information reste vide et le doute est expliqué. */
export function identify(subject:string,text:string,projects:string[]=[]):Identity{
 const doutes:string[]=[],inSubject=subjectNames(subject,projects),inText=textNames(text),bare=subject.replace(replyPrefix,'').replace(programme,' ').replace(/_/g,' | '),a=marks(bare,true);
 const phrase=sentences(text).slice(0,12).map(s=>({s,m:marks(s.replace(programme,' '),false)})).find(({s,m})=>/projet|dépenses|rapport/i.test(s)&&(m.periodes.length||m.numeros.length)),b=phrase?.m||{periodes:[],numeros:[]};
 let {projet,client}=inSubject;
 if(inSubject.joined){// « PROJET CLIENT » sans séparateur : le texte départage.
  if(inText.projet){client=sameMailProject(projet,inText.projet)?'':splitKnown(projet,[inText.projet])?.rest||'';projet=inText.projet;}else doutes.push('Projet et client à séparer.');}
 else if(projet&&inText.projet&&!sameMailProject(projet,inText.projet)){
  const known=(p:string)=>projects.some(x=>sameMailProject(x,p)),starts=(a:string,b:string)=>normal(projectName(a)).startsWith(normal(projectName(b))+' ');
  if(!client&&inText.client&&sameParty(projet,inText.client)){client=projet;projet=inText.projet;}// Objet avec le seul client.
  else if(client&&sameMailProject(client,inText.projet)){client=projet;projet=inText.projet;}// Objet « CLIENT - PROJET ».
  else if(starts(inText.projet,projet)&&known(inText.projet)&&!known(projet))projet=inText.projet;
  // Un nom seulement écourté dans le texte ne contredit pas l'objet.
  else if(known(inText.projet)||!starts(projet,inText.projet)){doutes.push(`Projet ${projet} dans l’objet, ${inText.projet} dans le texte.`);projet='';}
 }
 projet||=doutes.length?'':inText.projet;
 if(!projet&&!doutes.length){const words=' '+normal(projectName(bare+' '+(phrase?.s||'')))+' ',known=projects.filter((p,i)=>normal(p).length>2&&projects.findIndex(x=>sameMailProject(x,p))===i&&words.includes(' '+normal(projectName(p))+' '));if(known.length===1)projet=known[0];}
 let clients=[...new Set([client,inText.client].filter(Boolean))];
 if(clients.length===2&&!sameParty(clients[0],clients[1])){doutes.push(`Client ${clients[0]} dans l’objet, ${clients[1]} dans le texte.`);clients=[];}
 const pick=(x:number[],y:number[],letter:string)=>{if(x.length&&y.length&&!y.every(n=>x.includes(n))){doutes.push(`${letter}${x.join(', '+letter)} dans l’objet, ${letter}${y.join(', '+letter)} dans le texte.`);return [];}return x.length?x:y;};
 return {projet:projet.slice(0,120),client:clients[0]||'',clients,periodes:pick(a.periodes,b.periodes,'P'),numeros:pick(a.numeros,b.numeros,'R.'),doutes};
}

/* ---------- Points demandés ---------- */
const bullet=/^\s*(?:[-–—•·*▪◦‣➢✓]\s*|o\s+(?=\p{Lu})|\d{1,2}\s?[.)/]\s+|[a-z]\)\s+)/u,expenseLine=/^\W*R\s?\d{1,2}\.\d{1,3}\b/;
const closing=/^(?:(?:bien|très|tres)?\s*cordialement|cdt\b|cdlt|bien à (?:vous|toi)|sincères salutations|salutations|(?:avec mes |mes |nos )?(?:meilleures|respectueuses) salutations|(?:je vous souhaite une |bonne|belle|excellente) (?:journée|fin de journée|soirée|semaine)|envoyé (?:depuis|de mon)|merci (?:d['’]avance|par avance)[^,;:]{0,40}$)/i;
const greeting=/^(?:bonjour|bonsoir|madame|monsieur|mesdames|messieurs|chers?|chères?)\b/i;
const boiler=/\b(?:apres|suite a l) examen\b|\bavons examine\b|\bont ete examinees\b|\bvoici nos\b|\bveuillez trouver\b|\bdemandes? (?:d )?integrations?\b|\bintegrations? (?:ci apres|suivantes?)\b|\bdemandes? complementaires? (?:ci|suivantes?|concernant)\b|\brelancer\b|\bnous vous adressions\b|^a ce jour\b|\b(?:re ?ouvert|rouvert)e?\b|\b(?:reste|restons|demeure|demeurons) a (?:votre|ton) (?:entiere )?disposition\b|\bn hesitez pas\b|\bbonne reception\b|^merci (?:par|d) avance\b|^je vous (?:en )?remercie\b|^merci (?:beaucoup )?pour\b|^sans (?:ces|cela|reponse|retour|ceux ci)\b|\bvous souhait/;
/** Point sans suite à donner : « … : OK », « RAS », « conforme ». */
const settled=(line:string)=>{const t=normal(line);return (/(?:^| )(?:ok|ras|r a s|conformes?|valides?|validee?s?|rien a signaler|sans observation|pas d observation|aucune observation)$/.test(t)||/^(?:ok|ras)\b/.test(t))&&!/\b(?:non|sauf|mais|hors|excepte|toutefois|manque|manquante?s?|pas (?!d observation)|merci|a fournir)\b/.test(t);};
export function requestedPoints(text:string,received:string,sender=''):string[]{
 const me=normal(sender).split(' ').filter(Boolean).sort().join(' '),rows=text.split('\n'),items:{text:string;list:boolean}[]=[];let open=false;
 for(const raw of rows){
  const row=raw.trim();if(!row){open=false;continue;}
  if(closing.test(row)||me.includes(' ')&&normal(row).split(' ').sort().join(' ')===me)break;
  const listed=bullet.test(row)||expenseLine.test(row),content=row.replace(bullet,'').trim();if(!content)continue;
  const last=items.at(-1);
  if(listed)items.push({text:content,list:true});else if(open&&last&&!(/[.:;!?]$/.test(last.text)&&/^[\p{Lu}«"]/u.test(content)))last.text+=' '+content;else items.push({text:content,list:false});
  open=true;
 }
 const points:string[]=[],late:string[]=[],add=(text:string)=>{const v=tidyPoint(text);if(v&&/[\p{L}\d]{2}/u.test(v)&&!settled(v)&&!points.some(p=>normal(p)===normal(v)))points.push(v);};let heading='';
 for(const [i,item] of items.entries()){
  let value=item.text;
  // Titre de rubrique en capitales, suivi de ses demandes.
  if(!item.list&&items[i+1]&&value.length<=80&&!/[\d\p{Ll}]/u.test(value))continue;
  if(!item.list&&greeting.test(value)){const rest=value.replace(/^[^,.!:]{0,80}[,.!:]\s*/,'');if(rest===value||!rest)continue;value=rest[0].toUpperCase()+rest.slice(1);}
  // Plusieurs lignes de dépense dans le même paragraphe : une par point.
  for(const part of value.split(/(?<=[.;:])\s+(?=R\s?\d{1,2}\.\d{1,3}\b)/)){
   const listed=item.list||expenseLine.test(part),kept=(listed?[part]:sentences(part)).flatMap(s=>{
    const t=normal(s);
    if(limitsIn(s,received).length||/^\W*(?:merci|veuillez|vous voudrez)[^:]*\bsous \d+ (?:jours|semaines)\b/i.test(s)){if(!listed&&generic.test(t))return [];if(!listed)late.push(s);return listed?[s]:[];}
    if(listed||!boiler.test(t)||/\bpermettre d (?:inserer|joindre|ajouter|fournir|deposer|televerser)\b/.test(t))return [s];
    // Introduction suivie, après les deux-points, de la demande elle-même.
    const at=s.search(/\s?:\s/);return at>=0&&s.slice(at+2).trim().length>8?[s.slice(at).replace(/^\s?:\s+/,'')]:[];
   }).join(' ').trim();
   if(!kept){if(!listed)heading='';continue;}
   if(!listed&&/:$/.test(kept)&&kept.length<=200){heading=/\b(?:suivante?s?|ci (?:apres|dessous))\b/.test(normal(kept))?'':kept;continue;}
   add(heading?heading+' '+kept:kept);if(!listed)heading='';
  }
 }
 // Une phrase qui porte à la fois la demande et l'échéance n'est jamais perdue.
 for(const s of late)add(s);
 return points;
}
const tidyPoint=(text:string)=>text.replace(/\s+/g,' ').replace(/^[\s:;,]+|[\s;,]+$/g,'').trim();

/* ---------- Lecture d'un ensemble de mails ---------- */
const subjectKey=(subject:string)=>normal(subject.replace(replyPrefix,'').replace(replyPrefix,''));
const nearSame=(a:string,b:string)=>a===b||Math.min(a.length,b.length)>=60&&(a.startsWith(b)||b.startsWith(a));
const sameReport=(a:Identity,b:Identity)=>{const hit=(x:number[],y:number[])=>!x.length||!y.length?null:x.some(n=>y.includes(n)),p=hit(a.periodes,b.periodes),n=hit(a.numeros,b.numeros);return p!==false&&n!==false&&(p===true||n===true);};
const outlookLink=(link:string)=>{try{const u=new URL(link);return u.protocol==='https:'&&/^outlook\.(?:office365|office|live|cloud\.microsoft)(?:\.com)?$/.test(u.hostname)&&link.length<2000?link:'';}catch{return '';}};
export interface Reading {requests:PoleRequest[];/** Mails du domaine lus et écartés. */ignored:number}
export function readRequests(mails:PoleMail[],replies:PoleReply[],dossiers:StoredDossier[]):Reading{
 const projects=[...new Set(dossiers.map(d=>d.projet))],seen:{at:number;who:string;subject:string;text:string}[]=[];let ignored=0;
 const targetOf=(who:Identity)=>who.periodes.length>1||who.numeros.length>1?null:matchRequest({projet:who.projet,clients:who.clients,periode:who.periodes[0]??null,numero:who.numeros[0]??null},dossiers);
 const read=mails.filter(m=>fromPole(m.address)&&Number.isFinite(Date.parse(m.receivedAt))).sort((a,b)=>a.receivedAt.localeCompare(b.receivedAt)).flatMap(mail=>{
  const text=ownText(mail),at=Date.parse(mail.receivedAt),key={at,who:mail.address.toLowerCase(),subject:subjectKey(mail.subject),text:normal(text)};
  // Le même mail rangé deux fois dans la boîte.
  if(seen.some(s=>Math.abs(s.at-at)<6e5&&s.who===key.who&&s.subject===key.subject&&s.text===key.text))return [];seen.push(key);
  const day=parisDay(new Date(at)),limit=deadline(text,day),who=identify(mail.subject,text,projects),identified=!!who.projet&&(who.periodes.length>0||who.numeros.length>0||projects.some(p=>sameMailProject(p,who.projet)));
  return [{mail,text,at,day,limit,who,...nature(mail,text,!!limit.date||limit.several.length>0,identified)}];
 });
 // Un message court d'une conversation reprend le projet, le client et le rapport qu'elle désigne sans ambiguïté.
 for(const x of read){
  if(!x.mail.conversation||x.who.doutes.length||x.who.projet&&x.who.client&&(x.who.periodes.length||x.who.numeros.length))continue;
  const others=read.filter(y=>y!==x&&y.mail.conversation===x.mail.conversation&&!y.who.doutes.length&&(!x.who.projet||!y.who.projet||sameMailProject(x.who.projet,y.who.projet)));
  const one=<T>(values:T[],same:(a:T,b:T)=>boolean)=>values.length&&values.every(v=>same(v,values[0]))?values[0]:undefined;
  if(!x.who.projet)x.who.projet=one(others.map(y=>y.who.projet).filter(Boolean),sameMailProject)||'';
  if(!x.who.client){const c=one(others.map(y=>y.who.clients).filter(c=>c.length),(a,b)=>sameMailName(a[0],b[0]));if(c){x.who.client=c[0];x.who.clients=c;}}
  if(!x.who.periodes.length&&!x.who.numeros.length){const r=one(others.map(y=>y.who).filter(w=>w.periodes.length||w.numeros.length),(a,b)=>a.periodes.join()===b.periodes.join()&&a.numeros.join()===b.numeros.join());if(r){x.who.periodes=r.periodes;x.who.numeros=r.numeros;}}
 }
 const asked=read.filter(x=>x.nature==='request'||x.nature==='doubt'),done=read.filter(x=>x.nature==='certified').map(x=>({...x,target:targetOf(x.who)}));ignored=read.length-asked.length;
 const requests=asked.flatMap(x=>{
  const {mail,who}=x,next=asked.find(y=>y.at>x.at&&!!mail.conversation&&y.mail.conversation===mail.conversation)?.at??Infinity;
  const answer=mail.conversation?replies.filter(r=>r.conversation===mail.conversation).map(r=>Date.parse(r.at)).filter(t=>t>x.at&&t<next).sort((a,b)=>b-a)[0]:undefined;
  // Même rapport, désigné parfois par sa période et parfois par son numéro : le dossier du suivi fait le lien.
  const closed=(one:Identity)=>{const target=targetOf(one);return done.find(y=>y.at>x.at&&(!!target&&y.target?.id===target.id||!!one.projet&&!!y.who.projet&&sameMailProject(one.projet,y.who.projet)&&one.clients.some(a=>y.who.clients.some(b=>sameParty(a,b)))&&sameReport(one,y.who)||!!mail.conversation&&y.mail.conversation===mail.conversation&&(!y.who.periodes.length&&!y.who.numeros.length||sameReport(one,y.who))));};
  const shared=mail.address.trim().toLowerCase()===poleBox,sender=(mail.name.trim()||mail.address).slice(0,200),points=requestedPoints(x.text,x.day,mail.name),doutes=[...who.doutes,...x.limit.several.length?[`Plusieurs échéances possibles : ${x.limit.several.map(frenchDay).join(', ')}.`]:[]];
  const base:PoleRequest={id:mail.id,sure:x.nature==='request',relance:x.relance,rouvert:/\b(?:re ?ouvert|rouvert)e?\b/.test(normal(x.text)),projet:who.projet,client:who.client,clients:who.clients,periode:who.periodes.length===1?who.periodes[0]:null,numero:who.numeros.length===1?who.numeros[0]:null,rapports:1,
   recuA:mail.receivedAt,recuLe:x.day,echeance:x.limit.date,certificateur:shared?'':sender,expediteur:sender,points,objet:spaces(mail.subject).replace(/\s+/g,' ').trim().slice(0,300),texte:x.text,lien:outlookLink(mail.link),doutes,closLe:'',reponseLe:answer?parisDay(new Date(answer)):''};
  const many=who.numeros.length>1?who.numeros:who.periodes.length>1?who.periodes:null;
  if(!many){const end=closed(who);return [{...base,closLe:end?end.day:''}];}
  // Plusieurs rapports dans un même mail : une ligne par rapport, avec ses propres lignes de dépense quand elles portent son numéro.
  const byNumber=who.numeros.length>1;
  return many.map(n=>{const own={...who,periodes:byNumber?[]:[n],numeros:byNumber?[n]:[]},end=closed(own);
   return {...base,id:mail.id+'#'+n,rapports:many.length,periode:byNumber?null:n,numero:byNumber?n:null,closLe:end?end.day:'',points:byNumber?points.filter(p=>{const lines=[...p.matchAll(/\bR\s?(\d{1,2})\.\d{1,3}\b/g)].map(m=>Number(m[1]));return !lines.length||lines.includes(n)||!lines.some(l=>many.includes(l));}):points,
    doutes:[...doutes,`Ce mail concerne ${many.length} rapports (${many.map(k=>(byNumber?'R.':'P')+k).join(', ')}) : une ligne par rapport, points à vérifier.`]};});
 });
 return {requests:requests.sort((a,b)=>b.recuA.localeCompare(a.recuA)),ignored};
}
const frenchDay=(day:string)=>day.split('-').reverse().join('/');

/* ---------- Rapprochement avec le suivi ---------- */
/** Dossier du suivi désigné par la demande, s'il n'y en a qu'un : nom exact d'abord, autre nom du même organisme ensuite, toujours pour le même rapport. */
export function matchRequest(r:Pick<PoleRequest,'projet'|'clients'|'periode'|'numero'>,dossiers:StoredDossier[]):StoredDossier|null{
 if(!r.projet||!r.clients.length||r.periode===null&&r.numero===null)return null;
 const same=dossiers.filter(d=>{
  if(!sameMailProject(d.projet,r.projet))return false;const key=reportKey(d.rapport),period=key?.kind==='P'?key.number:null,number=d.numero?Number(d.numero):key?.kind==='R'?key.number:null;
  if(r.periode!==null&&period!==null&&r.periode!==period||r.numero!==null&&number!==null&&r.numero!==number)return false;
  return r.periode!==null&&r.periode===period||r.numero!==null&&r.numero===number;
 });
 const known=r.clients.map(mailAliasOf).filter(i=>i>=0);
 for(const test of [(d:StoredDossier)=>r.clients.some(c=>sameMailName(c,d.client)),(d:StoredDossier)=>known.includes(mailAliasOf(d.client)),(d:StoredDossier)=>!known.length&&mailAliasOf(d.client)<0&&r.clients.some(c=>sameClient(c,d.client))]){const found=same.filter(test);if(found.length)return found.length===1?found[0]:null;}
 return null;
}
const words=(name:string)=>normal(name).split(' ').filter(Boolean),sameSender=(a:string,b:string)=>{const x=words(a),y=words(b);return x.length>0&&y.length>0&&(x.every(w=>y.includes(w))||y.every(w=>x.includes(w)));};
/** Mail relevé ici : son objet, séparé de son texte. null pour un échange saisi ou importé. */
export function mailOf(e:Exchange):{objet:string;texte:string;partie:number}|null{const m=e.texte.match(/^Objet : ([^\n]*)\n(?:\(partie (\d+) sur \d+\)\n)?\n([^]*)$/);return m&&{objet:m[1],texte:m[3],partie:Number(m[2]||0)};}
const clock=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export const parisTime=(at:string)=>clock.format(new Date(at));
/** L'échange est-il ce mail ? Le lien n'est pas comparé : il change d'une boîte à l'autre. */
function isExchange(e:Exchange,r:PoleRequest,here:boolean):boolean{
 // Quelques secondes séparent les deux boîtes, parfois de part et d'autre de minuit.
 const at=Date.parse(r.recuA);if(![at,at-9e5,at+9e5].some(t=>parisDay(new Date(t))===e.date)||!sameSender(e.qui,r.expediteur))return false;
 const mail=mailOf(e);
 return mail&&mail.partie<2?subjectKey(mail.objet)===subjectKey(r.objet)&&nearSame(normal(mail.texte),normal(r.texte)):here&&nearSame(normal(e.texte),normal(r.texte));
}
/** Vrai si ce mail figure déjà dans les échanges du suivi, relevé ici ou depuis l'autre boîte. */
export function alreadyRecorded(r:PoleRequest,dossiers:StoredDossier[]):boolean{
 const target=matchRequest(r,dossiers),holders=dossiers.filter(d=>d.historique.some(e=>isExchange(e,r,d.id===target?.id||sameMailProject(d.projet,r.projet))));
 return r.rapports===1?holders.length>0:target?holders.includes(target):holders.length>=r.rapports;
}

/* ---------- Enregistrement ---------- */
export const reportLabel=(r:Pick<PoleRequest,'periode'|'numero'>)=>r.periode!==null?'P'+r.periode:r.numero!==null?'R'+r.numero:'';
export function newDossier(fields:{projet:string;client:string;rapport:string},requests:PoleRequest[]):Dossier{
 const numero=requests.find(r=>r.numero!==null&&reportLabel(r)===fields.rapport)?.numero;
 return validateDossier({...fields,numero:numero?String(numero):'',statut:requests.some(r=>r.rouvert)?'rouvert':'controle'});
}
/** Découpe un texte trop long à une fin de phrase ou de ligne. Rien n'est perdu. */
function pieces(text:string,max:number):string[]{
 const out:string[]=[];let rest=text;
 while(rest.length>max){const part=rest.slice(0,max),at=Math.max(part.lastIndexOf('\n'),part.lastIndexOf('. ')+1,part.lastIndexOf('; ')+1),cut=at>max/2?at:part.lastIndexOf(' ')>max/2?part.lastIndexOf(' '):max;out.push(rest.slice(0,cut).trim());rest=rest.slice(cut).trim();}
 if(rest)out.push(rest);return out;
}
export const recordLimits={points:200,point:2000,text:20000,exchanges:500};
export interface Confirmed {request:PoleRequest;/** Case « répondu » cochée. */answered:boolean}
/** Ajoute des demandes à un dossier, dans l'ordre des dates. Note, prochaine action et informations JEMS ne changent jamais. */
export function recordRequests<D extends Dossier>(dossier:D,items:Confirmed[]):{dossier:D;notes:string[]}{
 const next={...dossier,pointsDemandes:[...dossier.pointsDemandes],historique:[...dossier.historique]},notes:string[]=[];let latest:Confirmed|null=null,answered='',unplaced=0;
 for(const item of [...items].sort((a,b)=>a.request.recuA.localeCompare(b.request.recuA))){
  const r=item.request;
  if(!next.historique.some(e=>isExchange(e,r,true))){
   const head=`Objet : ${r.objet||'(sans objet)'}\n`,parts=pieces(r.texte,recordLimits.text-head.length-60);
   parts.forEach((part,i)=>next.historique.push({date:r.recuLe,heure:parisTime(r.recuA),qui:r.expediteur,texte:head+(parts.length>1?`(partie ${i+1} sur ${parts.length})\n`:'')+'\n'+part,...(r.lien?{lien:r.lien}:{})}));
   if(parts.length>1)notes.push('Texte long, enregistré en '+parts.length+' échanges.');
  }
  const open=!!next.demandeLe&&!(next.reponduLe>=next.demandeLe);
  if(r.relance&&open&&r.recuLe>=next.demandeLe){// La demande d'origine reste celle qui est suivie.
   if(r.echeance)next.echeance=r.echeance;latest=item;}
  else if(r.recuLe>=next.demandeLe){
   // Une échéance déjà passée ne vaut plus pour une nouvelle demande qui n'en donne pas.
   next.echeance=r.echeance||(next.demandeLe&&next.demandeLe<r.recuLe&&next.echeance<r.recuLe?'':next.echeance);next.demandeLe=r.recuLe;latest=item;}
  next.certificateur||=r.certificateur;
  for(const point of r.points.flatMap(p=>pieces(p.replace(/\s+/g,' '),recordLimits.point)))if(!next.pointsDemandes.some(p=>normal(p)===normal(point))){if(next.pointsDemandes.length<recordLimits.points)next.pointsDemandes.push(point);else unplaced++;}
  if(item.answered&&r.reponseLe>answered)answered=r.reponseLe;
 }
 if(unplaced)notes.push(`${unplaced} point${unplaced>1?'s':''} non ajouté${unplaced>1?'s':''} à la liste (200 au maximum) : le texte complet est dans les échanges.`);
 // Une réponse à une demande ancienne ne clôt pas une demande plus récente restée sans réponse.
 if(answered>next.reponduLe){if(latest?.answered||answered<next.demandeLe)next.reponduLe=answered;else notes.push(`Réponse du ${frenchDay(answered)} non notée : une demande plus récente attend encore.`);}
 if(next.historique.length>recordLimits.exchanges)throw new Error('Ce dossier contient déjà 500 échanges, le maximum.');
 return {dossier:next,notes};
}
