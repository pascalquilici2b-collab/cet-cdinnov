/** Règles du suivi des certifications, partagées par le serveur et l'interface. */
/** Les statuts sont ceux des rapports partenaire dans Jems, avec les mêmes libellés. */
export const jemsStatuses={brouillon:'Brouillon',envoye:'Envoyé',controle:'Contrôle en cours',rouvert:'Rouvert',certifie:'Certifié'} as const;
export type JemsStatus=keyof typeof jemsStatuses;
/** « Pas encore créé » vient du calendrier des rapports du projet, pas d'un statut Jems. */
export const statuses={a_creer:'Rapport pas encore créé',...jemsStatuses} as const;
export type Status=keyof typeof statuses;
export interface Exchange {date:string;qui:string;texte:string;lien?:string}
export interface Dossier {
 projet:string;client:string;rapport:string;certificateur:string;statut:Status;
 transmisLe:string;demandeLe:string;echeance:string;reponduLe:string;certifieLe:string;
 pointsDemandes:string[];prochaineAction:string;note:string;historique:Exchange[];
 /** Numéro du rapport partenaire (R.1, R.2…), fin de sa période et date d'envoi du rapport projet. */
 numero:string;finPeriode:string;dateLimite:string;
 jemsRef:string;jemsVuLe:string;jemsVuPar:string;jemsCompte:string;
}
export interface StoredDossier extends Dossier {id:string;version:number;updatedAt:string;updatedBy:string}
/** Rapport partenaire lu sur JEMS, réduit aux seules informations utiles au suivi. */
export interface JemsReport {ref:string;projet:string;client:string;numero:number;periode:number|null;statut:Status;envoyeLe:string;certifieLe:string;finPeriode?:string;dateLimite?:string;/** Période de la ligne du calendrier qui couvre ce rapport. */ligne?:number}

const dates=['transmisLe','demandeLe','echeance','reponduLe','certifieLe','finPeriode','dateLimite'] as const;
const limits:Record<string,number>={projet:120,client:200,rapport:80,numero:3,certificateur:200,prochaineAction:2000,note:5000,jemsRef:120,jemsVuLe:40,jemsVuPar:254,jemsCompte:254};
export const isDate=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value)&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const bad=(message:string):never=>{throw Object.assign(new Error(message),{status:400});};
export function validateDossier(input:unknown):Dossier {
 if(!input||typeof input!=='object'||Array.isArray(input))return bad('Dossier invalide.');
 const raw=input as Record<string,unknown>,out:Record<string,unknown>={};
 for(const [key,max] of Object.entries(limits)){const value=raw[key]??'';if(typeof value!=='string'||value.length>max)bad('Champ trop long ou invalide : '+key+'.');out[key]=(value as string).trim();}
 if(!out.projet)bad('Indiquez le projet.');if(!out.client)bad('Indiquez le client.');
 for(const key of dates){const value=raw[key]??'';let ok=value==='';try{ok=ok||isDate(value);}catch{}if(!ok)bad('Date invalide.');out[key]=value;}
 if(!/^\d{0,3}$/.test(out.numero as string))bad('Le numéro du rapport doit être un nombre.');
 out.statut=Object.hasOwn(statuses,String(raw.statut))?raw.statut:bad('État invalide.');
 const points=raw.pointsDemandes??[];if(!Array.isArray(points)||points.length>200||points.some(p=>typeof p!=='string'||p.length>2000))bad('Points demandés invalides.');
 out.pointsDemandes=(points as string[]).map(p=>p.trim()).filter(Boolean);
 const history=raw.historique??[];if(!Array.isArray(history)||history.length>500)bad('Historique invalide.');
 out.historique=(history as Record<string,unknown>[]).map(e=>{
  const item={date:String(e?.date??''),qui:String(e?.qui??'').slice(0,200),texte:String(e?.texte??'').slice(0,4000),lien:String(e?.lien??'')};
  return {date:/^\d{4}-\d\d-\d\d$/.test(item.date)?item.date:'',qui:item.qui,texte:item.texte,...(/^https:\/\//.test(item.lien)&&item.lien.length<2000?{lien:item.lien}:{})};
 });
 return out as unknown as Dossier;
}
export const normal=(value:unknown)=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const compact=(value:unknown)=>normal(value).replace(/ /g,'');
export const sameProject=(a:string,b:string)=>!!compact(a)&&compact(a)===compact(b);
/** « P3 » désigne la période 3, « R2 » ou « R.2 » le rapport numéro 2. */
export function reportKey(label:string):{kind:'P'|'R';number:number}|null{const m=label.match(/^\s*([PR])[.\s]?(\d{1,2})\b/i);return m?{kind:m[1].toUpperCase() as 'P'|'R',number:Number(m[2])}:null;}
const initials=(value:string)=>value.split(/[^\p{L}\p{N}]+/u).filter(w=>/^\p{Lu}/u.test(w)).map(w=>normal(w)[0]).join('');
export function sameClient(a:string,b:string):boolean{const x=normal(a),y=normal(b);if(!x||!y)return false;return x===y||(' '+x+' ').includes(' '+y+' ')||(' '+y+' ').includes(' '+x+' ')||(compact(a).length>2&&compact(a)===initials(b))||(compact(b).length>2&&compact(b)===initials(a));}
/** Rattache un rapport à un dossier sans jamais deviner : un doute laisse le rapport à rattacher à la main. */
export function matchReport(report:JemsReport,dossiers:StoredDossier[]):StoredDossier|null {
 const linked=dossiers.filter(d=>d.jemsRef===report.ref);if(linked.length)return linked.length===1?linked[0]:null;
 // Le rapport attendu vient d'être créé : il prend la suite du même dossier.
 const owner=report.ref.split('/').slice(0,2).join('/')+'/P',expected=dossiers.filter(d=>d.jemsRef.startsWith(owner)&&(report.periode===null?d.numero===String(report.numero):d.jemsRef===owner+(report.ligne??report.periode)));if(expected.length===1)return expected[0];
 const candidates=dossiers.filter(d=>{if(d.jemsRef||!sameProject(d.projet,report.projet)||!sameClient(d.client,report.client))return false;const key=reportKey(d.rapport);return !!key&&(key.kind==='P'?key.number===report.periode:key.number===report.numero);});
 return candidates.length===1?candidates[0]:null;
}
/** Rapproche tout un relevé. Deux rapports possibles pour un même dossier restent à rattacher à la main. */
export function matchReports(reports:JemsReport[],dossiers:StoredDossier[]):{report:JemsReport;dossier:StoredDossier|null}[] {
 const found=reports.map(report=>({report,dossier:matchReport(report,dossiers)}));
 return found.map(m=>m.dossier&&found.filter(x=>x.dossier?.id===m.dossier!.id).length>1?{...m,dossier:null}:m);
}
/** Jems fait foi : le statut et ses dates remplacent ceux du suivi. Notes, demandes et échanges sont conservés. */
export function applyReport(dossier:Dossier,report:JemsReport,now:string,by:string,account:string):Dossier {
 return {...dossier,rapport:report.periode&&/^\s*[PR][.\s]?\d+\s*$/i.test(dossier.rapport)?'P'+report.periode:dossier.rapport,statut:report.statut,transmisLe:report.envoyeLe||(['a_creer','brouillon'].includes(report.statut)?'':dossier.transmisLe),certifieLe:report.statut==='certifie'?report.certifieLe||dossier.certifieLe:'',numero:String(report.numero),finPeriode:report.finPeriode||dossier.finPeriode,dateLimite:report.dateLimite??dossier.dateLimite,jemsRef:report.ref,jemsVuLe:now,jemsVuPar:by,jemsCompte:account};
}
/** Référence d'un rapport attendu mais pas encore créé : projet/partenaire/P<période>. */
export const isExpected=(ref:string)=>/^\d+\/\d+\/P\d+$/.test(ref);
/** Un rapport à créer n'apparaît qu'une fois sa période terminée. */
export const upcoming=(d:Dossier,today:string)=>d.statut==='a_creer'&&d.finPeriode>=today;
export const daysTo=(date:string,today:string)=>Math.round((Date.parse(date)-Date.parse(today))/864e5);
/** Urgence avant l'envoi du rapport projet : le certificat doit être obtenu d'ici là. */
export function urgency(d:Dossier,today:string):'critical'|'warn'|'calm'|null{
 if(d.statut==='certifie'||!d.dateLimite||upcoming(d,today))return null;
 const left=daysTo(d.dateLimite,today);return left<=15?'critical':left<=45?'warn':'calm';
}
/** Rapport à créer ou à compléter : c'est à l'équipe d'agir. */
export const toWrite=(d:Dossier,today:string)=>(d.statut==='a_creer'||d.statut==='brouillon')&&!upcoming(d,today);
/** Calendrier des rapports du projet : période couverte, sa fin, et date d'envoi du rapport projet. */
export interface Deadline {periode:number;fin:string;limite:string;closed:boolean}
/** Rapports attendus : périodes terminées sans rapport, puis la période en cours. Les numéros suivent l'ordre de création. */
export function expectedReports(deadlines:Deadline[],reports:{numero:number;periode:number|null}[],today:string):{numero:number;deadline:Deadline}[]{
 const last=Math.max(0,...reports.map(r=>r.periode===null?0:deadlines.find(d=>d.periode>=r.periode!)?.periode??r.periode)),next=Math.max(0,...reports.map(r=>r.numero))+1;
 // Un brouillon sans période choisie occupe la première place libre.
 const free=deadlines.filter(d=>d.periode>last&&!d.closed).slice(reports.filter(r=>r.periode===null&&r.numero>Math.max(0,...reports.filter(x=>x.periode!==null).map(x=>x.numero))).length);
 const current=free.findIndex(d=>d.fin>=today);return (current<0?free:free.slice(0,current+1)).map((deadline,i)=>({numero:next+i,deadline}));
}
/** Demande de compléments du pôle encore sans réponse. */
export const openRequest=(d:Dossier):boolean=>d.statut!=='certifie'&&(d.reponduLe?d.demandeLe>d.reponduLe:!!(d.demandeLe||d.echeance));
export const searchable=(d:Dossier)=>normal([d.projet,d.client,d.rapport,d.certificateur,d.prochaineAction,d.note].join(' '));
