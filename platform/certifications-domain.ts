/** Règles du suivi des certifications, partagées par le serveur et l'interface. */
/** Les statuts sont ceux des rapports partenaire dans Jems, avec les mêmes libellés. */
export const jemsStatuses={brouillon:'Brouillon',envoye:'Envoyé',controle:'Contrôle en cours',rouvert:'Rouvert',certifie:'Certifié'} as const;
export type JemsStatus=keyof typeof jemsStatuses;
export const statuses=jemsStatuses;
export type Status=keyof typeof statuses;
export interface Exchange {date:string;qui:string;texte:string;lien?:string}
export interface Dossier {
 projet:string;client:string;rapport:string;certificateur:string;statut:Status;
 transmisLe:string;demandeLe:string;echeance:string;reponduLe:string;certifieLe:string;
 pointsDemandes:string[];prochaineAction:string;note:string;historique:Exchange[];
 jemsRef:string;jemsVuLe:string;jemsVuPar:string;jemsCompte:string;
}
export interface StoredDossier extends Dossier {id:string;version:number;updatedAt:string;updatedBy:string}
/** Rapport partenaire lu sur JEMS, réduit aux seules informations utiles au suivi. */
export interface JemsReport {ref:string;projet:string;client:string;numero:number;periode:number|null;statut:JemsStatus;envoyeLe:string;certifieLe:string}

const dates=['transmisLe','demandeLe','echeance','reponduLe','certifieLe'] as const;
const limits:Record<string,number>={projet:120,client:200,rapport:80,certificateur:200,prochaineAction:2000,note:5000,jemsRef:120,jemsVuLe:40,jemsVuPar:254,jemsCompte:254};
export const isDate=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value)&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const bad=(message:string):never=>{throw Object.assign(new Error(message),{status:400});};
export function validateDossier(input:unknown):Dossier {
 if(!input||typeof input!=='object'||Array.isArray(input))return bad('Dossier invalide.');
 const raw=input as Record<string,unknown>,out:Record<string,unknown>={};
 for(const [key,max] of Object.entries(limits)){const value=raw[key]??'';if(typeof value!=='string'||value.length>max)bad('Champ trop long ou invalide : '+key+'.');out[key]=(value as string).trim();}
 if(!out.projet)bad('Indiquez le projet.');if(!out.client)bad('Indiquez le client.');
 for(const key of dates){const value=raw[key]??'';let ok=value==='';try{ok=ok||isDate(value);}catch{}if(!ok)bad('Date invalide.');out[key]=value;}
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
 return {...dossier,statut:report.statut,transmisLe:report.envoyeLe||dossier.transmisLe,certifieLe:report.statut==='certifie'?report.certifieLe||dossier.certifieLe:'',jemsRef:report.ref,jemsVuLe:now,jemsVuPar:by,jemsCompte:account};
}
/** Demande de compléments du pôle encore sans réponse. */
export const openRequest=(d:Dossier):boolean=>d.statut!=='certifie'&&(d.reponduLe?d.demandeLe>d.reponduLe:!!(d.demandeLe||d.echeance));
export const searchable=(d:Dossier)=>normal([d.projet,d.client,d.rapport,d.certificateur,d.prochaineAction,d.note].join(' '));
