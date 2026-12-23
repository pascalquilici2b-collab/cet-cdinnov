/** Lecture seule de JEMS, pour les programmes Interreg Maritime et Euro-MED. Les adresses et les noms de champs
 * sont ceux qu'utilise l'interface web de JEMS (relevés sur Maritime le 22 décembre 2026 et comparés sur Euro-MED le 23). Interact ne
 * publie pas ce contrat : toute réponse inattendue arrête le contrôle sans rien modifier. */
import type {Deadline,JemsReport,JemsStatus,Site} from './certifications-domain';
import {expectedReports,parisDay,refPrefix,sameProject} from './certifications-domain';
const origins:Record<Site,string>={maritime:'https://jems.interreg-marittimo.eu',euromed:'https://jems.interreg-euro-med.eu'};
export class JemsError extends Error{readonly kind:'credentials'|'expired'|'blocked'|'session'|'format'|'unavailable';/** Code de la réponse JEMS, sans donnée personnelle, pour comprendre un refus. */readonly detail:string;constructor(kind:JemsError['kind'],detail=''){super('JEMS : '+kind);this.kind=kind;this.detail=detail;}}
const reportStatus:Record<string,JemsStatus>={Draft:'brouillon',Submitted:'envoye',ReOpenSubmittedLast:'rouvert',ReOpenSubmittedLimited:'rouvert',InControl:'controle',ReOpenInControlLast:'rouvert',ReOpenInControlLimited:'rouvert',Certified:'certifie',ReOpenCertified:'rouvert'};
type Json=Record<string,any>;
/** Limites d'une requête du navigateur (60 s) et d'un appel du Worker (50 sous-requêtes, 10 ms de calcul). */
export const pace={parallel:4,partners:12,stepMs:20000,callMs:15000,totalMs:50000,maxPartners:200};
/** Session JEMS et heure limite commune à tous les appels de la requête en cours. */
export interface JemsLink {site:Site;cookie:string;started:number}
async function send({site,started}:{site:Site;started:number},path:string,init:RequestInit={}):Promise<Response>{
 const left=started+pace.totalMs-Date.now();if(left<=0)throw new JemsError('unavailable');
 try{return await fetch(origins[site]+path,{...init,redirect:'manual',signal:AbortSignal.timeout(Math.min(pace.callMs,left))});}catch{throw new JemsError('unavailable');}
}
async function json(response:Response):Promise<any>{try{return await response.json();}catch(error){throw new JemsError(error instanceof SyntaxError?'format':'unavailable');}}
/** Un refus n'est pas toujours un mauvais mot de passe : mot de passe expiré, ou connexion bloquée avant même d'atteindre JEMS. */
async function refusal(response:Response):Promise<JemsError>{
 if(response.status<400)return new JemsError('format');
 let answer:Json={};try{const value=await response.json();if(value&&typeof value==='object')answer=value as Json;}catch{/* réponse vide ou page web */}
 const reason=[answer.i18nMessage?.i18nKey,answer.i18nKey,answer.code].find(v=>typeof v==='string'&&/^[a-z0-9._-]{1,80}$/i.test(v)) as string|undefined,detail=[response.status,reason].filter(Boolean).join(', ');
 if(reason==='password.expired.or.reset')return new JemsError('expired',detail);
 return new JemsError(response.status===401||reason?'credentials':'blocked',detail);
}
export async function jemsLogin(site:Site,credentials:{username:string;password:string},started=Date.now()):Promise<string>{
 const response=await send({site,started},'/api/auth/login',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({email:credentials.username,password:credentials.password})});
 if(response.status>=500||response.status===429)throw new JemsError('unavailable');
 if(!response.ok)throw await refusal(response);
 const user=await json(response);if(!(user?.id>0))throw new JemsError('credentials');
 const cookie=response.headers.getSetCookie().map(c=>c.split(';')[0]).filter(c=>/^[^=\s]+=.+/.test(c)).join('; ');
 if(!cookie)throw new JemsError('format');return cookie;
}
/** undefined : lecture facultative refusée à ce compte. */
async function read(link:JemsLink,path:string,optional=false):Promise<any>{
 const response=await send(link,path,{headers:{Accept:'application/json',Cookie:link.cookie}});
 if(response.status===401)throw new JemsError('session');
 if(optional&&(response.status===403||response.status===404))return undefined;
 if(response.status>=500||response.status===429)throw new JemsError('unavailable');
 if(!response.ok)throw new JemsError('format');return json(response);
}
/** Les lignes vides (null) renvoyées par JEMS sont écartées ; une réponse qui n'est pas une liste arrête la lecture. */
const list=(value:unknown):Json[]=>Array.isArray(value)?value.filter(row=>row&&typeof row==='object'):(()=>{throw new JemsError('format');})();
const id=(value:unknown):number=>Number.isSafeInteger(value)&&(value as number)>0?value as number:(()=>{throw new JemsError('format');})();
const date=(value:unknown):string=>{if(value===null||value===undefined||value==='')return '';const d=new Date(String(value));if(Number.isNaN(d.getTime()))throw new JemsError('format');return parisDay(d);};
async function calendar(link:JemsLink,pid:number):Promise<Deadline[]|null>{
 const [rows,periods]=await Promise.all([read(link,`/api/project/${pid}/contracting/reporting`,true),read(link,`/api/project/${pid}/contracting/monitoring/periods`,true)]);if(!rows||!periods)return null;
 const ends=new Map(list(periods).map(p=>[p.number,date(p.endDate)])),out=new Map<number,Deadline>();
 for(const r of list(rows)){
  const periode=r.periodNumber,fin=ends.get(periode),limite=date(r.date);if(r.type==='Content'||!fin||!limite)continue;
  const known=out.get(periode),closed=Array.isArray(r.linkedSubmittedProjectReportNumbers)&&r.linkedSubmittedProjectReportNumbers.length>0;
  out.set(periode,{periode,fin,limite:known&&known.limite<limite?known.limite:limite,closed:closed||!!known?.closed});
 }
 return [...out.values()].sort((a,b)=>a.periode-b.periode);
}
/** Projets ouverts à ce compte. */
export async function jemsProjects(link:JemsLink):Promise<{projet:string;code:string}[]>{
 return list(await read(link,'/api/project/mine/unpaged')).map(p=>({projet:String(p.acronym??'').trim().slice(0,120),code:String(p.customIdentifier??'').trim().slice(0,60)})).filter(p=>p.projet);
}
interface Partner {id:number;client:string;active:boolean}
/** `sure` : calendrier et rapports lus en entier, on peut en déduire les rapports attendus. */
export interface OpenedPartner {client:string;reports:number;ref:string;sure:boolean}
/** Lecture d'un projet, reprise d'une requête à l'autre tant que `todo` ou `current` n'est pas vide. */
export interface JemsReading {
 projet:string;found:boolean;todo:number[];current:{pid:number;partners:Partner[];deadlines:Deadline[]|null}|null;
 read:number;total:number;reports:JemsReport[];partners:OpenedPartner[];calendar:boolean;notices:string[];
}
export const jemsDone=(r:JemsReading)=>!r.todo.length&&!r.current;
async function openProject(link:JemsLink,r:JemsReading):Promise<void>{
 const pid=r.todo.shift()!,versions=list(await read(link,`/api/project/${pid}/versions`));
 const last=versions.filter(v=>v.status==='CONTRACTED'||v.status==='CLOSED').sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)))[0];
 if(!last)return;
 const [rows,deadlines]=await Promise.all([read(link,`/api/project/report/partner/listPartners/byProjectId/${pid}?sort=sortNumber&version=${encodeURIComponent(String(last.version))}`),
  calendar(link,pid).catch(error=>{if(error instanceof JemsError&&error.kind==='format')return null;throw error;})]);
 const all=list(rows).map(p=>({id:id(p.id),client:String(p.abbreviation??'').trim().slice(0,200)||'Partenaire '+p.id,active:p.active!==false})),partners=all.slice(0,pace.maxPartners);
 if(all.length>partners.length)r.notices.push(`Partenaires non lus : ${all.length-partners.length}. Le contrôle s’arrête à ${pace.maxPartners} partenaires par projet.`);
 if(!deadlines?.length)r.calendar=false;
 r.total+=partners.length;if(partners.length)r.current={pid,partners,deadlines};
}
async function readPartner(link:JemsLink,r:JemsReading,{pid,deadlines}:{pid:number;deadlines:Deadline[]|null},partner:Partner,today:string):Promise<{opened:OpenedPartner;reports:JemsReport[];notice:string}|null>{
 const page=await read(link,`/api/project/report/partner/byPartnerId/${partner.id}?page=0&size=100&sort=id,desc`,true);if(page===undefined)return null;
 const rows=list(page?.content),lost=page.content.length-rows.length,more=Math.max(0,(Number(page.totalElements)||0)-page.content.length)||(Number(page.totalPages)>1?1:0),{client}=partner,ref=`${refPrefix(link.site)}${pid}/${partner.id}`;
 const reports:JemsReport[]=[],mine:{numero:number;periode:number|null}[]=[];
 for(const row of rows){
  const statut=Object.hasOwn(reportStatus,String(row.status))?reportStatus[row.status]:null;if(!statut)throw new JemsError('format');
  const numero=id(row.reportNumber),periode:number|null=Number.isSafeInteger(row.periodDetail?.number)?row.periodDetail.number:null;
  const line=periode===null?undefined:deadlines?.find(d=>d.periode>=periode),due=periode===null?undefined:deadlines?.find(d=>d.periode>=periode&&!d.closed);mine.push({numero,periode});
  // Sans échéance ouverte dans le calendrier, la date déjà notée dans le suivi est conservée.
  reports.push({ref:`${ref}/${id(row.id)}`,projet:r.projet,client,numero,periode,ligne:line?.periode,finPeriode:line?.periode===periode?line?.fin:'',...(due?{dateLimite:due.limite}:{}),statut,envoyeLe:date(row.lastReSubmission||row.firstSubmission),certifieLe:statut==='certifie'?date(row.controlEnd):''});
 }
 if(deadlines&&partner.active&&!lost)for(const {numero,deadline:d} of expectedReports(deadlines,mine,today))reports.push({ref:`${ref}/P${d.periode}`,projet:r.projet,client,numero,periode:d.periode,statut:'a_creer',envoyeLe:'',certifieLe:'',finPeriode:d.fin,dateLimite:d.limite});
 return {opened:{client,reports:rows.length,ref,sure:!!deadlines?.length&&!lost},reports,notice:more?`${client} : liste de rapports trop longue, les plus anciens n’ont pas été lus.`:lost?`${client} : JEMS a renvoyé ${lost>1?lost+' lignes vides, ignorées':'une ligne vide, ignorée'}.`:''};
}
/** Avance la lecture des rapports de TOUS les partenaires ouverts à ce compte, puis rend la main avant la limite du navigateur.
 * Rien n'est écrit dans le suivi tant que le projet n'est pas lu en entier. L'état reçu n'est pas modifié. */
export async function jemsReports(link:JemsLink,projet:string,today:string,previous:JemsReading|null):Promise<JemsReading>{
 const r:JemsReading=previous?structuredClone(previous):{projet,found:false,todo:[],current:null,read:0,total:0,reports:[],partners:[],calendar:true,notices:[]};
 if(!previous){r.todo=list(await read(link,'/api/project/mine/unpaged')).filter(p=>sameProject(String(p.acronym??''),projet)||sameProject(String(p.customIdentifier??''),projet)).map(p=>id(p.id));r.found=r.todo.length>0;}
 let partners=0,projects=0;const late=()=>Date.now()-link.started>pace.stepMs;
 while(!jemsDone(r)){
  if(!r.current){if(projects++>=3)break;await openProject(link,r);}
  else{
   const current=r.current,group=current.partners.splice(0,pace.parallel);
   for(const result of await Promise.all(group.map(p=>readPartner(link,r,current,p,today)))){if(!result)continue;r.partners.push(result.opened);r.reports.push(...result.reports);if(result.notice)r.notices.push(result.notice);}
   r.read+=group.length;partners+=group.length;if(!current.partners.length)r.current=null;
  }
  if(partners>=pace.partners||late())break;
 }
 return r;
}
