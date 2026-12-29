/** Règles du suivi des certifications, partagées par le serveur et l'interface. */
/** Les statuts sont ceux des rapports partenaire dans Jems, avec les mêmes libellés. */
export const jemsStatuses={brouillon:'Brouillon',envoye:'Envoyé',controle:'Contrôle en cours',rouvert:'Rouvert',certifie:'Certifié'} as const;
export type JemsStatus=keyof typeof jemsStatuses;
/** « Pas encore créé » vient du calendrier des rapports du projet, pas d'un statut Jems. */
export const statuses={a_creer:'Rapport pas encore créé',...jemsStatuses} as const;
export type Status=keyof typeof statuses;
/** Sites JEMS suivis : chaque programme a le sien, avec ses propres comptes et ses propres numéros. */
export const sites={maritime:{name:'Marittimo'},euromed:{name:'Euro-MED'}} as const;
export type Site=keyof typeof sites;
/** Les références Marittimo gardent leur forme d'origine ; les autres commencent par le nom du site, car deux sites réutilisent les mêmes numéros. */
export const refPrefix=(site:Site)=>site==='maritime'?'':site+'-';
export const siteOf=(ref:string):Site|null=>!ref?null:ref.startsWith('euromed-')?'euromed':'maritime';
export interface Exchange {date:string;/** « 14:32 », heure de Paris, quand le mail est connu. */heure?:string;qui:string;texte:string;lien?:string}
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
const paris=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'});
/** Jour à Paris, au format AAAA-MM-JJ. Le formateur est coûteux à créer : un seul sert à toutes les dates. */
export const parisDay=(value:Date)=>paris.format(value);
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
  const item={date:String(e?.date??''),qui:String(e?.qui??''),texte:String(e?.texte??''),lien:String(e?.lien??'')};
  // Un texte trop long est refusé, jamais coupé sans le dire.
  if(item.qui.length>200)bad('Nom trop long dans un échange (200 caractères au maximum).');if(item.texte.length>20000)bad('Texte trop long dans un échange (20 000 caractères au maximum).');
  return {date:/^\d{4}-\d\d-\d\d$/.test(item.date)?item.date:'',...(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(e?.heure??''))?{heure:String(e.heure)}:{}),qui:item.qui,texte:item.texte,...(/^https:\/\//.test(item.lien)&&item.lien.length<2000?{lien:item.lien}:{})};
 });
 return out as unknown as Dossier;
}
export const normal=(value:unknown)=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
/** Un contrôle compare les mêmes quelques noms des milliers de fois : chaque forme n'est calculée qu'une fois. */
const once=(run:(value:string)=>string)=>{const known=new Map<string,string>();return (value:string)=>{let out=known.get(value);if(out===undefined){if(known.size>=2000)known.clear();known.set(value,out=run(value));}return out;};};
const plain=once(normal),compact=once(value=>plain(value).replace(/ /g,''));
export const sameProject=(a:string,b:string)=>!!compact(a)&&compact(a)===compact(b);
/** « P3 » désigne la période 3, « R2 » ou « R.2 » le rapport numéro 2. */
export function reportKey(label:string):{kind:'P'|'R';number:number}|null{const m=label.match(/^\s*([PR])[.\s]?(\d{1,2})\b/i);return m?{kind:m[1].toUpperCase() as 'P'|'R',number:Number(m[2])}:null;}
const initials=once(value=>value.split(/[^\p{L}\p{N}]+/u).filter(w=>/^\p{Lu}/u.test(w)).map(w=>normal(w)[0]).join(''));
export function sameClient(a:string,b:string):boolean{const x=plain(a),y=plain(b);if(!x||!y)return false;return x===y||(' '+x+' ').includes(' '+y+' ')||(' '+y+' ').includes(' '+x+' ')||(compact(a).length>2&&compact(a)===initials(b))||(compact(b).length>2&&compact(b)===initials(a));}
/** Noms d'un même organisme dans les mails du pôle. JEMS peut en faire deux partenaires d'un même projet :
 * ces noms ne servent donc qu'à proposer un dossier pour un mail, jamais au contrôle JEMS. */
const mailAliases=[['EPCIC','EPCI de Corse','CCI','CCIC','CCI de Corse','CCI Corse'],['France Travail PACA','FT PACA'],['Département du Var','CD83','CD Var']].map(names=>new Set(names.map(compact)));
export const sameMailName=(a:string,b:string)=>!!compact(a)&&compact(a)===compact(b);
export const mailAliasOf=(name:string)=>mailAliases.findIndex(names=>names.has(compact(name)));
/** « projet/partenaire/ » d'une référence JEMS. */
export const ownerOf=(ref:string)=>ref.split('/').slice(0,2).join('/')+'/';
/** Rattache un rapport à un dossier sans jamais deviner : un doute laisse le rapport à rattacher à la main. */
export function matchReport(report:JemsReport,dossiers:StoredDossier[]):StoredDossier|null {
 const linked=dossiers.filter(d=>d.jemsRef===report.ref);if(linked.length)return linked.length===1?linked[0]:null;
 // Le rapport attendu vient d'être créé : il prend la suite du même dossier.
 const owner=ownerOf(report.ref)+'P',expected=dossiers.filter(d=>d.jemsRef.startsWith(owner)&&(report.periode===null?d.numero===String(report.numero):d.jemsRef===owner+(report.ligne??report.periode)));if(expected.length===1)return expected[0];
 const candidates=dossiers.filter(d=>{if(d.jemsRef||!sameProject(d.projet,report.projet)||!sameClient(d.client,report.client))return false;const key=reportKey(d.rapport);return !!key&&(key.kind==='P'?key.number===report.periode:key.number===report.numero);});
 return candidates.length===1?candidates[0]:null;
}
/** Dossier déjà relevé sur JEMS que décrit une ligne d'import : même projet, même client, même rapport. Un doute ne rattache rien. */
export function sameDossier(row:Dossier,dossiers:StoredDossier[]):StoredDossier|null {
 const key=reportKey(row.rapport);if(!key||row.jemsRef)return null;
 const found=dossiers.filter(d=>d.jemsRef&&sameProject(d.projet,row.projet)&&sameClient(d.client,row.client)&&(key.kind==='P'?periodOf(d)===key.number:d.numero===String(key.number))&&(!row.numero||!d.numero||row.numero===d.numero));
 return found.length===1?found[0]:null;
}
const typed=['certificateur','demandeLe','echeance','reponduLe','prochaineAction','note'] as const;
/** Complète un dossier relevé sur JEMS avec les notes et échanges importés. Seuls les champs vides sont remplis : ni le statut JEMS, ni une saisie ne sont remplacés. */
export function complete(dossier:Dossier,row:Dossier):Dossier|null {
 const next={...dossier};let changes=false;
 for(const k of typed)if(!next[k]&&row[k]){next[k]=row[k];changes=true;}
 if(!next.pointsDemandes.length&&row.pointsDemandes.length){next.pointsDemandes=row.pointsDemandes;changes=true;}
 if(!next.historique.length&&row.historique.length){next.historique=row.historique;changes=true;}
 return changes?next:null;
}
/** Même rapport JEMS qu'avant une réinitialisation, y compris quand le rapport attendu a été créé depuis. */
export const sameReport=(old:Dossier,dossiers:StoredDossier[]):StoredDossier|undefined=>!old.jemsRef?undefined:dossiers.find(d=>d.jemsRef===old.jemsRef)||dossiers.find(d=>!!d.jemsRef&&ownerOf(d.jemsRef)===ownerOf(old.jemsRef)&&isExpected(d.jemsRef)!==isExpected(old.jemsRef)&&periodOf(d)!==null&&periodOf(d)===periodOf(old));
/** Rend à un dossier relu sur JEMS les saisies d'avant la réinitialisation. Une saisie plus récente reste ; l'ancienne est alors gardée dans les échanges. */
export function recover(now:Dossier,old:Dossier,resetDay:string):Dossier {
 const next=complete(now,old)||{...now},lost=([['note','Note'],['prochaineAction','Prochaine action'],['certificateur','Certificateur'],['demandeLe','Demande reçue le'],['echeance','Réponse attendue le'],['reponduLe','Répondu le']] as const).filter(([k])=>old[k]&&old[k]!==next[k]).map(([k,name])=>name+' : '+old[k]);
 const add=<T,>(a:T[],b:T[])=>{const known=new Set(a.map(x=>JSON.stringify(x)));return [...a,...b.filter(x=>!known.has(JSON.stringify(x)))];};
 return {...next,pointsDemandes:add(next.pointsDemandes,old.pointsDemandes),historique:add(next.historique,[...old.historique,...(lost.length?[{date:resetDay,qui:'Avant la suppression',texte:lost.join('\n')}]:[])])};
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
const seen=new Set(['jemsVuLe','jemsVuPar','jemsCompte']);
/** Vrai si le relevé change autre chose que la date et l'auteur du dernier contrôle. */
export const changed=(before:Dossier,after:Dossier)=>(Object.keys(after) as (keyof Dossier)[]).some(k=>!seen.has(k)&&after[k]!==before[k]);
/** Période d'un dossier, quand elle est connue. */
const periodOf=(d:Dossier)=>{const key=reportKey(d.rapport);return key?.kind==='P'?key.number:null;};
export interface CheckPlan {
 changes:{id:string;version:number;d:Dossier}[];seen:{id:string;version:number}[];inserts:Dossier[];removals:{id:string;version:number}[];proposed:JemsReport[];
}
/** Une lecture en plusieurs requêtes peut finir après un contrôle commencé plus tard. Les partenaires relevés
 * depuis son début en sont écartés : le relevé le plus récent est conservé. */
export function withoutOlder<R extends {reports:JemsReport[];partners:{ref:string;client:string}[]}>(reading:R,dossiers:StoredDossier[],since:string,now:string):{reading:R;kept:string[]} {
 const newer=new Set(dossiers.filter(d=>d.jemsRef&&d.jemsVuLe>since&&d.jemsVuLe<=now).map(d=>ownerOf(d.jemsRef)));if(!newer.size)return {reading,kept:[]};
 const older=(ref:string)=>newer.has(ref+'/');
 return {reading:{...reading,reports:reading.reports.filter(r=>!newer.has(ownerOf(r.ref))),partners:reading.partners.filter(p=>!older(p.ref))},kept:reading.partners.filter(p=>older(p.ref)).map(p=>p.client)};
}
/** L'équipe a écrit quelque chose dans ce dossier. */
export const typedIn=(d:Dossier):boolean=>!!(d.note||d.prochaineAction||d.certificateur||d.demandeLe||d.echeance||d.reponduLe||d.pointsDemandes.length||d.historique.length);
/** Décide de tout ce qu'un relevé change dans le suivi, sans rien écrire. */
export function planCheck(reading:{reports:JemsReport[];partners:{ref:string;sure:boolean}[]},dossiers:StoredDossier[],dismissed:Set<string>,now:string,by:string,account:string):CheckPlan {
 const plan:CheckPlan={changes:[],seen:[],inserts:[],removals:[],proposed:[]},handled=new Map<string,Dossier>(),loose:JemsReport[]=[];
 const take=(d:StoredDossier,report:JemsReport)=>{const next=applyReport(strip(d),report,now,by,account);handled.set(d.id,next);if(changed(d,next))plan.changes.push({id:d.id,version:d.version,d:next});else plan.seen.push({id:d.id,version:d.version});};
 for(const {report,dossier} of matchReports(reading.reports,dossiers)){if(dossier)take(dossier,report);else loose.push(report);}
 const refs=new Set(reading.reports.map(r=>r.ref)),expected=reading.reports.filter(r=>isExpected(r.ref));
 const sure=new Set(reading.partners.filter(p=>p.sure).map(p=>p.ref+'/')),manual=dossiers.filter(d=>!d.jemsRef),waiting=new Map<string,StoredDossier[]>(),names=new Map<string,string>();
 for(const d of dossiers)if(d.jemsRef){const owner=ownerOf(d.jemsRef);if(!names.has(owner))names.set(owner,d.client);if(isExpected(d.jemsRef))waiting.set(owner,[...waiting.get(owner)||[],d]);}
 // Un nouveau rapport entre au suivi sans demander, sauf s'il a été supprimé à la main ou s'il peut être l'un des dossiers déjà là : saisi à la main,
 // ou rapport attendu annoté, ou que ce compte ne peut pas vérifier faute de lire le calendrier. La personne choisit alors.
 const free=(r:JemsReport)=>{const owner=ownerOf(r.ref);return !candidates(r,[...manual,...waiting.get(owner)||[]]).some(d=>!handled.has(d.id)&&(!d.jemsRef||typedIn(d)||!sure.has(owner)));},enter=(r:JemsReport,client:string)=>plan.inserts.push(applyReport(fresh(r,client),r,now,by,account));
 for(const r of loose){
  if(!isExpected(r.ref)){if(!dismissed.has(r.ref)&&free(r))enter(r,names.get(ownerOf(r.ref))||r.client);else plan.proposed.push(r);continue;}
  const owner=ownerOf(r.ref);
  // Brouillon supprimé sur JEMS : son dossier redevient « à créer », avec ses notes, sur la période qui était la sienne.
  const ghost=dossiers.find(d=>{if(d.statut!=='brouillon'||!d.jemsRef.startsWith(owner)||isExpected(d.jemsRef)||refs.has(d.jemsRef)||handled.has(d.id))return false;
   const own=periodOf(d);return own===null?d.numero===String(r.numero):expected.find(x=>x.ref.startsWith(owner)&&x.periode!>=own)===r;});
  if(ghost){take(ghost,r);continue;}
  if(dismissed.has(r.ref))continue;
  // Client déjà suivi sur ce projet, ou nouveau partenaire : le rapport attendu entre au suivi. Un doute le laisse proposé.
  const same=dossiers.filter(d=>{const next=handled.get(d.id);return (next||d).jemsRef.startsWith(owner)||(!next&&!d.jemsRef&&sameProject(d.projet,r.projet)&&sameClient(d.client,r.client));});
  if(same.length?same.every(d=>d.jemsRef||handled.has(d.id)):free(r))enter(r,(same.find(d=>d.jemsRef)||same[0]||r).client);
  else plan.proposed.push(r);
 }
 // Un rapport attendu que JEMS n'attend plus est retiré s'il n'a reçu aucune saisie ; l'historique le conserve.
 for(const d of dossiers)if(d.statut==='a_creer'&&isExpected(d.jemsRef)&&!handled.has(d.id)&&sure.has(ownerOf(d.jemsRef))&&!d.note&&!d.prochaineAction&&!d.demandeLe&&!d.echeance&&!d.reponduLe&&!d.certificateur&&!d.pointsDemandes.length&&!d.historique.length)plan.removals.push({id:d.id,version:d.version});
 return plan;
}
/** Dossiers que ce rapport peut être : saisis à la main sur le même projet, ou en attente de ce partenaire. */
export const candidates=(r:JemsReport,dossiers:StoredDossier[]):StoredDossier[]=>dossiers.filter(d=>(!d.jemsRef&&sameProject(d.projet,r.projet))||(isExpected(d.jemsRef)&&!isExpected(r.ref)&&ownerOf(d.jemsRef)===ownerOf(r.ref)));
/** Nouveau dossier à partir d'un rapport JEMS. */
export const fresh=(r:JemsReport,client:string):Dossier=>validateDossier({projet:r.projet,client,rapport:r.periode?'P'+r.periode:'R'+r.numero,statut:'envoye'});
export const strip=({id:_id,version:_v,updatedAt:_a,updatedBy:_b,...d}:StoredDossier):Dossier=>d;
/** Référence d'un rapport attendu mais pas encore créé : projet/partenaire/P<période>, précédée du site s'il y a lieu. */
export const isExpected=(ref:string)=>/^(?:euromed-)?\d+\/\d+\/P\d+$/.test(ref);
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
/** La CCI de Corse est devenue l'EPCIC : JEMS en fait deux partenaires du même projet. */
const chamber=(client:string)=>{const name=normal(client).split(' ').filter(w=>!/^(?:pp\d+|de|la|du|corse|c)$/.test(w)).join('');return ['cci','ccic'].includes(name)?'cci':['epci','epcic'].includes(name)?'epcic':'';};
const filed=(d:Dossier)=>d.statut!=='brouillon'&&d.statut!=='a_creer';
/** Rapports qui ne seront jamais remplis : brouillons laissés de côté sur JEMS, où ils ne peuvent plus être supprimés, et rapports encore attendus.
 * Le même partenaire a déposé depuis un rapport pour cette période ou une suivante, ou l'EPCIC a pris la suite de la CCI. Une demande du pôle en cours garde le rapport affiché. */
export function abandoned(dossiers:StoredDossier[]):Set<string>{
 const out=new Set<string>(),done=dossiers.filter(filed),last=(list:Dossier[])=>list.reduce((m,d)=>d.finPeriode>m?d.finPeriode:m,'');
 for(const d of dossiers)if(!filed(d)&&!openRequest(d)){
  const mine=done.filter(o=>d.jemsRef&&o.jemsRef?ownerOf(o.jemsRef)===ownerOf(d.jemsRef):sameProject(o.projet,d.projet)&&sameClient(o.client,d.client));
  // Déposé depuis : numéro suivant, et jamais pour une période plus ancienne. Un brouillon créé après coup pour une période oubliée reste donc affiché.
  const passed=mine.some(o=>{const dated=!!o.finPeriode&&!!d.finPeriode;return o.numero&&d.numero?Number(o.numero)>Number(d.numero)&&!(dated&&o.finPeriode<d.finPeriode):dated&&o.finPeriode>d.finPeriode;});
  const heir=chamber(d.client)==='cci'?last(dossiers.filter(o=>(filed(o)||(d.statut==='a_creer'&&o.statut==='brouillon'))&&sameProject(o.projet,d.projet)&&chamber(o.client)==='epcic')):'';
  // Après la reprise, JEMS attend encore des rapports de la CCI pour les périodes suivantes : aucun ne sera créé, sauf si elle en prépare un pour une période que l'EPCIC n'a pas.
  const active=dossiers.some(o=>o.statut==='brouillon'&&o.finPeriode>heir&&chamber(o.client)==='cci'&&sameProject(o.projet,d.projet));
  if(passed||(heir&&mine.every(o=>o.finPeriode)&&heir>last(mine)&&(d.statut==='a_creer'?!active:heir>=d.finPeriode)))out.add(d.id);
 }
 return out;
}
/** Demande de compléments du pôle encore sans réponse. */
export const openRequest=(d:Dossier):boolean=>d.statut!=='certifie'&&(d.reponduLe?d.demandeLe>d.reponduLe:!!(d.demandeLe||d.echeance));
const searchable=(d:Dossier)=>{const key=reportKey(d.rapport),numero=d.numero||(key?.kind==='R'?String(key.number):''),periode=key?.kind==='P'?key.number:0;
 return ' '+normal([d.projet,d.client,d.rapport,d.certificateur,d.prochaineAction,d.note,numero&&`r ${numero} r${numero}`,periode&&`p ${periode} p${periode} periode ${periode}`].filter(Boolean).join(' '))+' ';};
/** Recherche libre. « R.3 », « P4 » et « période 4 » désignent un rapport précis : « R.3 » ne trouve pas R.30. */
export function matchesSearch(d:Dossier,query:string):boolean{
 const text=searchable(d),codes:string[]=[],rest=normal(query).replace(/(?<![a-z0-9])(?:r|p|periode) ?\d{1,3}(?![a-z0-9])/g,code=>{codes.push(code);return ' ';}).replace(/ +/g,' ').trim();
 return codes.every(code=>text.includes(' '+code+' '))&&text.includes(rest);
}
