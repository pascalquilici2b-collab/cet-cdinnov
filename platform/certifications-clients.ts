import type {Database} from './contracts';
import {normal,ownerOf} from './certifications-domain.ts';
import type {Dossier} from './certifications-domain.ts';

/** Chef de file, l'équipe voit sur JEMS les rapports de tous les partenaires, y compris ceux qui ne sont pas ses clients.
 * suivi : client, avec une trace de ce projet (ou aucun autre partenaire n'en a). verifier : client, mais seul un autre
 * partenaire a une trace de ce projet. masque : absent de la base clients et des affaires. Un choix manuel l'emporte. */
export type Follow='suivi'|'verifier'|'masque';
export interface Partner {owner:string;projet:string;client:string;etat:Follow;choix:boolean}
/** `saisi` : l'équipe y a déjà écrit quelque chose, il n'est donc jamais masqué sans demander. */
export interface Found {ref:string;projet:string;client:string;saisi?:boolean}
/** Un client et tous ses noms connus, le nom principal en premier. */
export interface Client {names:string[]}
/** Une affaire : à qui, et pour quoi (code d'affaires, facture, devis, marché). */
export interface Deal {client:string;text:string}

const small=new Set(['de','du','des','d','la','le','les','l','et','en','a']);
/** Les mêmes noms sont comparés des milliers de fois : chaque forme n'est calculée qu'une fois. */
const once=<T>(run:(value:string)=>T)=>{const known=new Map<string,T>();return (value:string)=>{let out=known.get(value);if(out===undefined){if(known.size>=5000)known.clear();known.set(value,out=run(value));}return out;};};
const words=once((value:string)=>normal(value).split(' ').filter(w=>w&&!small.has(w)));
/** « FT PACA » abrège « France Travail PACA » : chaque mot est repris tel quel, ou réduit à son initiale avec ses voisins. */
function shortens(short:string[],long:string[],exact:boolean):boolean{
 if(!short.length)return !long.length&&exact;
 const [first,...rest]=short;if(!long.length)return false;
 if(first===long[0]&&shortens(rest,long.slice(1),true))return true;
 const n=first.length;return n<=long.length&&/^[a-z]+$/.test(first)&&[...first].every((c,i)=>long[i][0]===c)&&shortens(rest,long.slice(n),exact);
}
const within=(part:string[],whole:string[])=>part.length>0&&part.join('').length>2&&whole.some((_,i)=>part.every((w,j)=>whole[i+j]===w));
/** Deux façons d'écrire le même organisme. Un sigle seul, sans aucun mot commun, prête à confusion : il n'est accepté que si `sigle` le permet. */
export function sameBody(a:string,b:string,sigle=true):boolean{const x=words(a),y=words(b);if(!x.length||!y.length)return false;return within(x,y)||within(y,x)||(x.join('').length>2&&shortens(x,y,sigle))||(y.join('').length>2&&shortens(y,x,sigle));}
/** Un nom de projet court (« ALE », « IVC ») doit former un mot entier. */
function mentions(text:string,projet:string):boolean{const name=normal(projet).replace(/ /g,'');if(!name)return false;const plain=normal(text);return name.length>=5?plain.replace(/ /g,'').includes(name):(' '+plain+' ').includes(' '+name+' ')||(' '+plain+' ').includes(' '+normal(projet)+' ');}

export function classify(partners:{owner:string;projet:string;client:string;saisi?:boolean}[],clients:Client[],deals:Deal[],choices:Map<string,boolean>):Partner[]{
 const bodies=once((name:string)=>clients.filter(c=>c.names.some((n,i)=>sameBody(name,n,!i)))),known=once((name:string)=>bodies(name).length>0||deals.some(d=>sameBody(name,d.client,false)));
 const related=once((projet:string)=>deals.filter(d=>mentions(d.client+' '+d.text,projet)));
 const traced=(p:{projet:string;client:string})=>{const names=[p.client,...bodies(p.client).flatMap(c=>c.names)];return related(p.projet).some(d=>names.some(n=>sameBody(n,d.client)));};
 const rows=partners.map(p=>({...p,known:known(p.client),traced:false}));for(const r of rows)r.traced=r.known&&traced(r);
 return rows.map(({owner,projet,client,saisi,known,traced})=>{
  const choice=choices.get(owner);if(choice!==undefined)return {owner,projet,client,etat:choice?'suivi':'masque',choix:true};
  const others=rows.some(r=>r.traced&&normal(r.projet)===normal(projet)&&!bodies(r.client).some(c=>bodies(client).includes(c)));
  return {owner,projet,client,etat:!known?saisi?'verifier':'masque':traced||!others?'suivi':'verifier',choix:false};
 });
}

const list=(value:unknown)=>{try{const v=JSON.parse(String(value??'[]'));return Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'&&!!x.trim()):[];}catch{return [];}};
/** Lecture seule de la base clients, des affaires et des choix de cette personne. */
export async function partnersOf(db:Database,me:string,found:Found[]):Promise<Partner[]>{
 const partners=new Map<string,{owner:string;projet:string;client:string;saisi:boolean}>();
 for(const d of found)if(d.ref){const owner=ownerOf(d.ref),known=partners.get(owner);if(!known)partners.set(owner,{owner,projet:d.projet,client:d.client,saisi:!!d.saisi});else known.saisi||=!!d.saisi;}
 if(!partners.size)return [];
 const [base,directory,codes,invoices,documents,markets,choices]=await Promise.all([
  db.prepare("SELECT json_extract(data_json,'$.id') id,json_extract(data_json,'$.name') name,json_extract(data_json,'$.aliases') aliases,(SELECT json_group_array(json(a.data_json)) FROM budget_client_aliases a WHERE a.parent_key=budget_clients.record_key) more FROM budget_clients").all<{id:string;name:string;aliases:string|null;more:string}>(),
  db.prepare("SELECT id,json_extract(data_json,'$.party.name') name FROM billing_directory WHERE kind='clients'").all<{id:string;name:string}>(),
  // Programmes 2021-2027 : une affaire plus ancienne ne dit rien du client actuel.
  db.prepare("SELECT json_extract(data_json,'$.client') client,json_extract(data_json,'$.label') text FROM portal_business_codes WHERE CAST(json_extract(data_json,'$.code1') AS INTEGER)>=22").all<Deal>(),
  db.prepare("SELECT DISTINCT json_extract(data_json,'$.client') client,json_extract(data_json,'$.project') text FROM portal_invoices WHERE json_extract(data_json,'$.dateFacture')>='2022'").all<Deal>(),
  db.prepare("SELECT json_extract(data_json,'$.buyer.name') client,json_extract(data_json,'$.title') text FROM billing_documents d WHERE NOT EXISTS(SELECT 1 FROM billing_document_trash t WHERE t.document_id=d.id)").all<Deal>(),
  db.prepare("SELECT json_extract(payload,'$.clientName') client,coalesce(json_extract(payload,'$.title'),json_extract(payload,'$.name')) text FROM markets").all<Deal>(),
  db.prepare('SELECT owner,followed FROM cert_partner_choices WHERE person=?').bind(me).all<{owner:string;followed:number}>()]);
 const clients=new Map<string,Client>();
 for(const c of base.results)if(c.id&&c.name)clients.set(c.id,{names:[c.name,...list(c.aliases),...list(c.more)]});
 for(const c of directory.results)if(c.name){const known=clients.get(c.id);if(known)known.names.push(c.name);else clients.set(c.id,{names:[c.name]});}
 const deals=[codes,invoices,documents,markets].flatMap(r=>r.results).filter(d=>d.client).map(d=>({client:String(d.client),text:String(d.text??'')}));
 // Base illisible ou vide : rien ne permet de dire qui est client, tout reste affiché.
 if(!clients.size)return [];
 return classify([...partners.values()],[...clients.values()],deals,new Map(choices.results.map(c=>[c.owner,c.followed===1])));
}
export const foundIn=(dossiers:Dossier[],typed:(d:Dossier)=>boolean):Found[]=>dossiers.filter(d=>d.jemsRef).map(d=>({ref:d.jemsRef,projet:d.projet,client:d.client,saisi:typed(d)}));
