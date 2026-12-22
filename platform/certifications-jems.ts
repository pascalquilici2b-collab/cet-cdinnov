/** Lecture seule de JEMS (programme Interreg Maritime). Les adresses et les noms de champs
 * sont ceux qu'utilise l'interface web de JEMS (relevés le 22 décembre 2026). Interact ne
 * publie pas ce contrat : toute réponse inattendue arrête le contrôle sans rien modifier. */
import type {Deadline,JemsReport,JemsStatus} from './certifications-domain';
import {expectedReports,sameProject} from './certifications-domain';
const origin='https://jems.interreg-marittimo.eu';
export class JemsError extends Error{readonly kind:'credentials'|'session'|'format'|'unavailable';constructor(kind:JemsError['kind']){super('JEMS : '+kind);this.kind=kind;}}
const reportStatus:Record<string,JemsStatus>={Draft:'brouillon',Submitted:'envoye',ReOpenSubmittedLast:'rouvert',ReOpenSubmittedLimited:'rouvert',InControl:'controle',ReOpenInControlLast:'rouvert',ReOpenInControlLimited:'rouvert',Certified:'certifie',ReOpenCertified:'rouvert'};
type Json=Record<string,any>;
async function send(path:string,init:RequestInit={}):Promise<Response>{
 try{return await fetch(origin+path,{...init,redirect:'manual',signal:AbortSignal.timeout(20000)});}catch{throw new JemsError('unavailable');}
}
async function json(response:Response):Promise<any>{try{return await response.json();}catch{throw new JemsError('format');}}
export async function jemsLogin(credentials:{username:string;password:string}):Promise<string>{
 const response=await send('/api/auth/login',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({email:credentials.username,password:credentials.password})});
 if(response.status>=500||response.status===429)throw new JemsError('unavailable');
 if(!response.ok)throw new JemsError(response.status<400?'format':'credentials');
 const user=await json(response);if(!(user?.id>0))throw new JemsError('credentials');
 const cookie=response.headers.getSetCookie().map(c=>c.split(';')[0]).filter(c=>/^[^=\s]+=.+/.test(c)).join('; ');
 if(!cookie)throw new JemsError('format');return cookie;
}
async function read(cookie:string,path:string,optional=false):Promise<any>{
 const response=await send(path,{headers:{Accept:'application/json',Cookie:cookie}});
 if(response.status===401)throw new JemsError('session');
 if(optional&&(response.status===403||response.status===404))return null;
 if(response.status>=500||response.status===429)throw new JemsError('unavailable');
 if(!response.ok)throw new JemsError('format');return json(response);
}
const list=(value:unknown):Json[]=>Array.isArray(value)?value as Json[]:(()=>{throw new JemsError('format');})();
const id=(value:unknown):number=>Number.isSafeInteger(value)&&(value as number)>0?value as number:(()=>{throw new JemsError('format');})();
async function calendar(cookie:string,pid:number):Promise<Deadline[]|null>{
 const rows=await read(cookie,`/api/project/${pid}/contracting/reporting`,true),periods=rows&&await read(cookie,`/api/project/${pid}/contracting/monitoring/periods`,true);if(!rows||!periods)return null;
 const ends=new Map(list(periods).map(p=>[p.number,date(p.endDate)])),out=new Map<number,Deadline>();
 for(const r of list(rows)){
  const periode=r.periodNumber,fin=ends.get(periode),limite=date(r.date);if(r.type==='Content'||!fin||!limite)continue;
  const known=out.get(periode),closed=Array.isArray(r.linkedSubmittedProjectReportNumbers)&&r.linkedSubmittedProjectReportNumbers.length>0;
  out.set(periode,{periode,fin,limite:known&&known.limite<limite?known.limite:limite,closed:closed||!!known?.closed});
 }
 return [...out.values()].sort((a,b)=>a.periode-b.periode);
}
const date=(value:unknown):string=>{if(value===null||value===undefined||value==='')return '';const d=new Date(String(value));if(Number.isNaN(d.getTime()))throw new JemsError('format');return d.toLocaleDateString('sv-SE',{timeZone:'Europe/Paris'});};
/** Projets ouverts à ce compte. */
export async function jemsProjects(cookie:string):Promise<{projet:string;code:string}[]>{
 return list(await read(cookie,'/api/project/mine/unpaged')).map(p=>({projet:String(p.acronym??'').trim().slice(0,120),code:String(p.customIdentifier??'').trim().slice(0,60)})).filter(p=>p.projet);
}
export interface JemsReading {reports:JemsReport[];partners:{client:string;reports:number;ref:string}[];calendar:boolean}
/** Rapports de TOUS les partenaires ouverts à ce compte, ou null si le projet ne lui est pas ouvert. */
export async function jemsReports(cookie:string,projet:string,today:string):Promise<JemsReading|null>{
 const projects=list(await read(cookie,'/api/project/mine/unpaged')).filter(p=>sameProject(String(p.acronym??''),projet)||sameProject(String(p.customIdentifier??''),projet));
 if(!projects.length)return null;
 const reports:JemsReport[]=[],opened:JemsReading['partners']=[];let complete=true;
 for(const project of projects){
  const pid=id(project.id),versions=list(await read(cookie,`/api/project/${pid}/versions`));
  const last=versions.filter(v=>v.status==='CONTRACTED'||v.status==='CLOSED').sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  if(!last)continue;
  const partners=list(await read(cookie,`/api/project/report/partner/listPartners/byProjectId/${pid}?sort=sortNumber&version=${encodeURIComponent(String(last.version))}`));
  const deadlines=await calendar(cookie,pid).catch(error=>{if(error instanceof JemsError&&error.kind==='format')return null;throw error;});if(!deadlines?.length)complete=false;
  // Séquentiel : un contrôle ne doit pas charger le serveur du programme.
  for(const partner of partners.slice(0,40)){
   const partnerId=id(partner.id),page=await read(cookie,`/api/project/report/partner/byPartnerId/${partnerId}?page=0&size=100&sort=id,desc`,true);
   if(!page)continue;
   const client=String(partner.abbreviation??'').trim().slice(0,200)||'Partenaire '+partnerId;opened.push({client,reports:list(page.content).length,ref:`${pid}/${partnerId}`});const mine:{numero:number;periode:number|null}[]=[];
   for(const r of list(page.content)){
    const statut=Object.hasOwn(reportStatus,String(r.status))?reportStatus[r.status]:null;if(!statut)throw new JemsError('format');
    const numero=id(r.reportNumber),periode:number|null=Number.isSafeInteger(r.periodDetail?.number)?r.periodDetail.number:null,row=periode===null?undefined:deadlines?.find(d=>d.periode>=periode),due=periode===null?undefined:deadlines?.find(d=>d.periode>=periode&&!d.closed);mine.push({numero,periode});
    reports.push({ref:`${pid}/${partnerId}/${id(r.id)}`,projet,client,numero,periode,ligne:row?.periode,finPeriode:row?.periode===periode?row?.fin:'',...(deadlines?{dateLimite:due?.limite||''}:{}),statut,envoyeLe:date(r.lastReSubmission||r.firstSubmission),certifieLe:statut==='certifie'?date(r.controlEnd):''});
   }
   if(deadlines&&partner.active!==false)for(const {numero,deadline:d} of expectedReports(deadlines,mine,today))reports.push({ref:`${pid}/${partnerId}/P${d.periode}`,projet,client,numero,periode:d.periode,statut:'a_creer',envoyeLe:'',certifieLe:'',finPeriode:d.fin,dateLimite:d.limite});
  }
 }
 return {reports,partners:opened,calendar:complete};
}
