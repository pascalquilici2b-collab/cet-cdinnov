import React,{useEffect,useId,useRef,useState} from 'react';
import {Check,ChevronDown,LoaderCircle,MailSearch,Reply,ShieldCheck} from 'lucide-react';
import {normal,openRequest,reportKey,statuses,strip,validateDossier} from '../certifications-domain';
import type {Dossier,Exchange,StoredDossier} from '../certifications-domain';
import {alreadyRecorded,mailOf,matchRequest,newDossier,parisTime,poleDomain,readRequests,recordRequests,reportLabel,sameMailProject} from '../certifications-mails';
import type {PoleRequest} from '../certifications-mails';
import type {Progress} from './certifications-outlook';
import './certifications-mails.css';

type Outlook=typeof import('./certifications-outlook');
type Transport=Parameters<Outlook['connect']>[0];
interface Failure {message:string;status?:number}
/** Vérification de la session CDInnov demandée autour de chaque lecture d'Outlook. */
export function mailTransport({baseUrl,getSession,send=fetch}:{baseUrl:string;getSession?:()=>Promise<string>;send?:typeof fetch}):Transport{
 return {session:async()=>{
  const closed=()=>Object.assign(new Error('Votre session CDInnov a expiré. Reconnectez-vous, puis recommencez.'),{status:401});
  let sessionId:string|undefined;try{sessionId=await getSession?.();}catch{throw closed();}
  const response=await send(baseUrl+'/api/v1/session',{credentials:'same-origin',cache:'no-store',headers:{'X-CDInnov-Request':'1'},signal:AbortSignal.timeout(20000)});
  if(response.status===401){window.dispatchEvent(new CustomEvent('cdinnov-session-expired',{detail:{sessionId}}));throw closed();}
  if(!response.ok)throw new Error('La session CDInnov n’a pas pu être vérifiée. Réessayez.');
  return response.json();
 }};
}
export const MailButton=({open}:{open:()=>void})=><button type="button" onClick={open}><MailSearch size={18} aria-hidden/>Relever les demandes du pôle</button>;

const day=(v:string)=>v.split('-').reverse().join('/'),plural=(n:number,one:string,many=one+'s')=>n+'\u00a0'+(n>1?many:one);
const when=(date:string,heure?:string)=>day(date)+(heure?` à ${heure.replace(':','\u00a0h\u00a0')}`:'');
/** À l'écran seulement : une ponctuation double ne passe pas seule à la ligne. */
const joined=(text:string)=>text.replace(/ (?=[:;!?»])/g,'\u00a0');
const Spin=()=><LoaderCircle className="cert-spin" size={18} aria-hidden/>;
const reportName=(r:PoleRequest)=>[r.numero!==null&&'R.'+r.numero,r.periode!==null&&'période '+r.periode].filter(Boolean).join(', ');
const title=(r:PoleRequest)=>[r.projet||'Projet non indiqué',r.client,reportName(r)].filter(Boolean).join(', ');
interface Row {r:PoleRequest;on:boolean;/** Détail affiché. */open:boolean;/** Identifiant du dossier, « new » ou vide. */target:string;projet:string;client:string;rapport:string;answered:boolean;error:string}
interface Outcome {saved:number;files:number;created:number;notes:string[];failed:{id:string;text:string}[];left:number}
interface Found {rows:Row[];dossiers:StoredDossier[];read:number;known:number;limited:boolean;unread:number;repliesUnknown:boolean}
/** Cochée d'avance seulement si la demande est certaine, son dossier unique et encore ouvert. */
function prepare(r:PoleRequest,dossiers:StoredDossier[]):Row{
 const d=matchRequest(r,dossiers),open=!!d&&d.statut!=='certifie'&&!(d.reponduLe>=r.recuLe);
 return {r,open:false,on:open&&r.sure&&!r.doutes.length&&!r.closLe,target:d?.id||(r.projet&&!dossiers.some(x=>sameMailProject(x.projet,r.projet))?'new':''),projet:r.projet,client:r.client,rapport:reportLabel(r),answered:false,error:''};
}
const sameFields=(d:Dossier,f:{projet:string;client:string;rapport:string})=>{const a=reportKey(d.rapport),b=reportKey(f.rapport);return sameMailProject(d.projet,f.projet)&&normal(d.client)===normal(f.client)&&!!a&&!!b&&(a.kind===b.kind?a.number===b.number:b.kind==='R'&&d.numero===String(b.number));};
const cleanFields=(x:Row)=>{const key=reportKey(x.rapport);return {projet:x.projet.trim(),client:x.client.trim(),rapport:key?key.kind+key.number:x.rapport.trim()};};

interface DialogProps {title:string;children:React.ReactNode;onClose:(outside?:boolean)=>boolean|void;busy?:boolean;wide?:boolean}
type Api=(path:string,method?:string,body?:unknown,version?:number)=>Promise<any>;
/** Lecture des mails, vérification par la personne, puis enregistrement des seules demandes cochées. */
export function MailRequests({Dialog,transport,api,refresh,close}:{Dialog:(props:DialogProps)=>React.ReactNode;transport:Transport;api:Api;refresh:()=>Promise<void>;close:()=>void}){
 const [outlook,setOutlook]=useState<Outlook|null>(null),[account,setAccount]=useState(''),[step,setStep]=useState<'start'|'connecting'|'reading'|'review'|'saving'|'done'>('start'),[days,setDays]=useState(90),[error,setError]=useState(''),[info,setInfo]=useState(''),[progress,setProgress]=useState<Progress>({phase:'search',done:0,total:0}),[found,setFound]=useState<Found|null>(null),[outcome,setOutcome]=useState<Outcome|null>(null),[saving,setSaving]=useState({done:0,total:0});
 const turn=useRef(0),stop=useRef<AbortController>(undefined),live=useRef(true),area=useRef<HTMLDivElement>(null);
 const prepareOutlook=async()=>{setError('');try{const m=await import('./certifications-outlook');const c=await m.connection(transport);if(live.current){setOutlook(m);setAccount(c?.email||'');}}catch(e){if(live.current)setError((e as Failure).status===401?(e as Failure).message:'La connexion à Outlook n’a pas pu être préparée. Vérifiez votre réseau, puis réessayez.');}};
 useEffect(()=>{live.current=true;void prepareOutlook();return()=>{live.current=false;turn.current++;stop.current?.abort();};},[]);
 // Le bouton utilisé disparaît à chaque étape : le clavier reprend au début du contenu.
 useEffect(()=>{if(step!=='start'||info||error){area.current?.scrollTo(0,0);if(document.activeElement===document.body||!document.activeElement?.isConnected)area.current?.focus({preventScroll:true});}},[step]);
 const read=async(ticket:number)=>{
  const control=stop.current=new AbortController();setProgress({phase:'search',done:0,total:0});setStep('reading');
  const {mails,...rest}=await outlook!.readPoleMails(transport,days,control.signal,p=>{if(ticket===turn.current)setProgress(p);}),dossiers=(await api('')).dossiers as StoredDossier[];if(ticket!==turn.current)return;
  const {requests}=readRequests(mails,rest.replies,dossiers),fresh=requests.filter(r=>!alreadyRecorded(r,dossiers));
  setFound({rows:fresh.map(r=>prepare(r,dossiers)),dossiers,read:mails.length,known:requests.length-fresh.length,...rest});setStep('review');
 };
 /** La fenêtre Microsoft s'ouvre dans le clic lui-même, sinon le navigateur la bloque. */
 const begin=(change=false)=>{
  if(!outlook)return;const ticket=++turn.current;setError('');setInfo('');
  const failed=(e:unknown)=>{if(ticket!==turn.current)return;setError((e as Failure).status===401&&/CDInnov/.test((e as Failure).message)?(e as Failure).message:outlook.explain(e));const expired=/renouvelée|^Reconnectez votre compte/.test((e as Failure).message);if(expired)setAccount('');else void outlook.connection(transport).then(c=>{if(live.current)setAccount(c?.email||'');},()=>{});setStep('start');};
  if(account&&!change)void read(ticket).catch(failed);
  else{setStep('connecting');outlook.connect(transport).then(c=>{if(live.current)setAccount(c.email);return ticket===turn.current?read(ticket):undefined;}).catch(failed);}
 };
 const cancel=()=>{turn.current++;stop.current?.abort();setStep('start');setInfo(step==='connecting'?'Connexion abandonnée, aucun mail n’a été lu.':'Lecture arrêtée, rien n’a été enregistré.');};
 const change=(id:string,next:Partial<Row>)=>setFound(f=>f&&{...f,rows:f.rows.map(x=>x.r.id===id?{...x,error:'',...next}:x)});
 const rows=found?.rows||[],picked=rows.filter(x=>x.on),ordered=[...picked].sort((a,b)=>a.r.recuA.localeCompare(b.r.recuA));
 const save=async()=>{
  const bad=new Map<string,string>();
  for(const x of picked)if(x.target==='new'){const f=cleanFields(x);if(!f.projet||!f.client||!reportKey(f.rapport))bad.set(x.r.id,'Indiquez le projet, le client et le rapport, par exemple P5 ou R2.');else if(found!.dossiers.some(d=>sameFields(d,f)))bad.set(x.r.id,'Ce rapport est déjà dans le suivi. Choisissez son dossier dans la liste.');}else if(!found!.dossiers.some(d=>d.id===x.target))bad.set(x.r.id,'Choisissez un dossier.');
  if(bad.size){setFound(f=>f&&{...f,rows:f.rows.map(x=>({...x,error:bad.get(x.r.id)||'',open:x.open||bad.has(x.r.id)}))});setTimeout(()=>area.current?.querySelector<HTMLElement>('.cert-mail[data-error] select')?.focus());return;}
  const groups=new Map<string,Row[]>();for(const x of ordered){const f=cleanFields(x),same=x.target==='new'?[...groups].find(([,list])=>list[0].target==='new'&&sameFields({...f,numero:''} as Dossier,cleanFields(list[0])))?.[0]:x.target,key=same||'new:'+x.r.id;groups.set(key,[...groups.get(key)||[],x]);}
  setSaving({done:0,total:groups.size});setStep('saving');
  const result:Outcome={saved:0,files:0,created:0,notes:[],failed:[],left:rows.length-picked.length};let latest:StoredDossier[]=[],halted='';
  const reload=async()=>{latest=(await api('')).dossiers;},refuse=(list:Row[],text:string)=>result.failed.push(...list.map(x=>({id:x.r.id,text:title(x.r)+'\u00a0: '+text})));
  try{await reload();}catch(e){halted=(e as Failure).message;}
  for(const list of groups.values()){
   if(halted){refuse(list,halted);continue;}
   // Un autre écran a pu enregistrer le même mail pendant la vérification.
   const left=list.filter(x=>!alreadyRecorded(x.r,latest));for(const x of list)if(!left.includes(x))result.notes.push(title(x.r)+'\u00a0: déjà enregistrée entre-temps.');
   if(left.length)try{
    const fields=cleanFields(left[0]),isNew=left[0].target==='new';
    for(let retry=false;;retry=true){
     const current=latest.find(d=>isNew?sameFields(d,fields):d.id===left[0].target);if(!current&&!isNew)throw new Error('ce dossier a été supprimé entre-temps.');
     const base=current?strip(current):newDossier(fields,left.map(x=>x.r)),{dossier,notes}=recordRequests(base,left.map(x=>({request:x.r,answered:x.answered})));validateDossier(dossier);
     // Rejouer l'enregistrement ne double rien : après une réponse perdue, un dossier déjà à jour n'est pas réécrit.
     if(!current||JSON.stringify(dossier)!==JSON.stringify(base))try{if(current)await api('/dossiers/'+current.id,'PUT',dossier,current.version);else await api('/dossiers','POST',dossier);}
      catch(e){const status=(e as Failure).status;if(retry||status!==409&&status!==0)throw e;await reload();continue;}
     result.saved+=left.length;result.files++;if(isNew)result.created++;result.notes.push(...notes.map(n=>`${dossier.projet}, ${dossier.client}\u00a0: ${n}`));break;
    }
   }catch(e){const {message,status}=e as Failure;refuse(left,status===409?'modifiée au même moment sur un autre écran. Recommencez.':message);if([401,403,503].includes(status||0))halted=message;}
   if(live.current)setSaving(s=>({...s,done:s.done+1}));
  }
  await refresh();if(!live.current)return;setOutcome(result);setStep('done');
 };
 /** Les demandes non enregistrées reviennent à l'écran, avec les choix déjà faits et le suivi à jour. */
 const again=async()=>{setError('');try{const dossiers=(await api('')).dossiers as StoredDossier[],ids=new Set(outcome!.failed.map(f=>f.id));setFound(f=>f&&{...f,dossiers,rows:f.rows.filter(x=>ids.has(x.r.id)).map(x=>({...x,target:x.target==='new'||dossiers.some(d=>d.id===x.target)?x.target:''}))});setStep('review');}catch(e){setError((e as Failure).message);}};
 const leave=(outside?:boolean)=>{if(outside&&step==='review'&&rows.length&&!confirm('Fermer\u00a0? Les demandes trouvées ne sont pas encore enregistrées.'))return false;close();};
 const sure=rows.filter(x=>x.r.sure),doubtful=rows.filter(x=>!x.r.sure);
 const list=(items:Row[])=><ul className="cert-mails">{items.map(x=><Request key={x.r.id} x={x} dossiers={found!.dossiers} change={next=>change(x.r.id,next)}/>)}</ul>;
 return <Dialog title="Relever les demandes du pôle" onClose={leave} busy={step==='saving'} wide><form className="cert-form" onSubmit={e=>{e.preventDefault();if(step==='review'&&picked.length)void save();}}><div className="cert-body cert-scroll" ref={area} tabIndex={-1}>
  {step==='start'&&<>
   {info&&<p role="status">{info}</p>}{error&&<p className="cert-error" role="alert">{error}</p>}
   <div className="cert-note"><ShieldCheck size={20} aria-hidden/><p>L’application lit dans votre boîte Outlook les mails reçus du pôle ({poleDomain}) et la date de vos réponses. Rien n’y est modifié, et seules les demandes que vous validez sont enregistrées dans le suivi.</p></div>
   <label className="cert-field"><span>Mails reçus depuis</span><select value={days} onChange={e=>setDays(Number(e.target.value))}>{[30,90,180].map(n=><option key={n} value={n}>{n} jours</option>)}</select></label>
   {account&&<p className="muted">Compte Outlook&nbsp;: <b>{account}</b></p>}</>}
  {step==='connecting'&&<div role="status"><p className="cert-wait"><Spin/>Connexion à Microsoft…</p><p className="muted">Choisissez votre compte professionnel dans la fenêtre qui vient de s’ouvrir.</p></div>}
  {step==='reading'&&<div role="status">{progress.total?<><progress max={progress.total} value={progress.done} aria-label="Avancement"/><p>{`Lecture des mails du pôle\u00a0: ${progress.done} sur ${progress.total}`}</p></>:<p className="cert-wait"><Spin/>{progress.done?`Recherche des mails du pôle\u00a0: ${plural(progress.done,'trouvé')}`:'Recherche des mails du pôle…'}</p>}</div>}
  {step==='review'&&found&&<>
   <div role="status"><p><b>{rows.length?plural(rows.length,'demande à vérifier','demandes à vérifier'):`Aucune nouvelle demande du pôle depuis ${days} jours.`}</b></p><p className="muted">{plural(found.read,'mail lu','mails lus')}{found.known?`, ${plural(found.known,'demande déjà enregistrée','demandes déjà enregistrées')}`:''}.</p></div>
   {(found.limited||!!found.unread||found.repliesUnknown)&&<div className="cert-note" data-tone="warn" role="alert"><MailSearch size={20} aria-hidden/><div>{found.limited&&<p>Limite de lecture atteinte&nbsp;: les mails les plus anciens de la période n’ont pas été lus.</p>}{!!found.unread&&<p>{plural(found.unread,'mail n’a pas pu être lu','mails n’ont pas pu être lus')}. Relancez la lecture pour {found.unread>1?'les':'le'} retrouver.</p>}{found.repliesUnknown&&<p>Toutes vos réponses n’ont pas pu être vérifiées.</p>}</div></div>}
   {!!sure.length&&list(sure)}
   {!!doubtful.length&&<section><h3>À vérifier</h3><p className="muted">Ces mails ressemblent à une demande, sans certitude. Cochez ceux qui en sont une.</p>{list(doubtful)}</section>}</>}
  {step==='saving'&&<div role="status"><progress max={saving.total} value={saving.done} aria-label="Avancement"/><p>Enregistrement…</p></div>}
  {step==='done'&&outcome&&<>
   <div role="status"><p className="cert-wait">{!!outcome.saved&&<Check size={20} aria-hidden/>}<b>{outcome.saved?`${plural(outcome.saved,'demande enregistrée','demandes enregistrées')} dans ${plural(outcome.files,'dossier')}${outcome.created?`, dont ${plural(outcome.created,'nouveau','nouveaux')}`:''}.`:'Aucune demande enregistrée.'}</b></p>{!!outcome.left&&<p className="muted">{outcome.left>1?`${outcome.left} demandes non cochées n’ont pas été enregistrées. Elles seront proposées à la prochaine lecture.`:'1 demande non cochée n’a pas été enregistrée. Elle sera proposée à la prochaine lecture.'}</p>}</div>
   {!!outcome.failed.length&&<div className="cert-error" role="alert"><p>Non enregistré&nbsp;:</p><ul className="cert-plain">{outcome.failed.map(f=><li key={f.id}>{f.text}</li>)}</ul></div>}
   {!!outcome.notes.length&&<ul className="cert-plain muted">{outcome.notes.map((n,i)=><li key={i}>{n}</li>)}</ul>}{error&&<p className="cert-error" role="alert">{error}</p>}</>}
 </div><div className="cert-bar"><footer>
  {step==='start'&&(error&&!outlook?<button type="button" className="primary" key="retry" onClick={()=>void prepareOutlook()}>Réessayer</button>:<><button type="button" className="primary" key="go" aria-disabled={!outlook} onClick={()=>begin()}>{!outlook&&<Spin/>}{!outlook?'Préparation…':account?'Lire mes mails':'Connecter Outlook et lire mes mails'}</button>{account&&<button type="button" className="quiet" onClick={()=>begin(true)}>Changer de compte</button>}</>)}
  {(step==='connecting'||step==='reading')&&<button type="button" key="cancel" onClick={cancel}>{step==='reading'?'Arrêter la lecture':'Annuler'}</button>}
  {step==='review'&&<>{!!rows.length&&<button key="save" className="primary" disabled={!picked.length}>{picked.length?'Enregistrer '+plural(picked.length,'demande'):'Cochez une demande'}</button>}<button type="button" key="period" className={rows.length?'quiet':undefined} onClick={()=>{setInfo('');setStep('start');}}>{rows.length?'Relire mes mails':'Changer la période'}</button></>}
  {step==='saving'&&<button type="button" className="primary" aria-disabled><Spin/>Enregistrement…</button>}
  {step==='done'&&<><button type="button" key="end" className="primary" onClick={close}>Terminer</button>{!!outcome?.failed.length&&<button type="button" onClick={()=>void again()}>Revoir les demandes non enregistrées</button>}</>}
 </footer></div></form></Dialog>;
}
function Request({x,dossiers,change}:{x:Row;dossiers:StoredDossier[];change:(next:Partial<Row>)=>void}){
 const {r}=x,near=dossiers.filter(d=>sameMailProject(d.projet,r.projet)),others=dossiers.filter(d=>!near.includes(d)),byName=(a:StoredDossier,b:StoredDossier)=>a.projet.localeCompare(b.projet)||a.client.localeCompare(b.client)||a.rapport.localeCompare(b.rapport,'fr',{numeric:true}),target=dossiers.find(d=>d.id===x.target),name=title(r);
 const option=(d:StoredDossier)=><option key={d.id} value={d.id}>{[d.projet,d.client,d.numero&&!/^\s*R/i.test(d.rapport)?`R.${d.numero} ${d.rapport}`:d.rapport||'sans rapport'].join(', ')}</option>;
 const missing=[!r.projet&&'projet',!r.client&&'client',r.periode===null&&r.numero===null&&'rapport'].filter(Boolean),notes=[...r.doutes,...missing.length?[`Non indiqué dans le mail\u00a0: ${missing.join(', ')}.`]:[],...r.closLe?[`Le pôle a annoncé la certification le ${day(r.closLe)}.`]:[],...target?.statut==='certifie'?[`Ce dossier est déjà au statut ${statuses.certifie}.`]:[],...target&&target.reponduLe>=r.recuLe?[`Ce dossier est déjà noté répondu le ${day(target.reponduLe)}.`]:[]];
 const field=(key:'projet'|'client'|'rapport',label:string,extra:React.InputHTMLAttributes<HTMLInputElement>)=><label className="cert-field"><span>{label}</span><input required={x.on} spellCheck={false} value={x[key]} onChange={e=>change({[key]:e.target.value})} {...extra}/></label>;
 const detail=useId(),needs=!x.target||x.target==='new'||!!notes.length;
 // À l'aperçu : projet, rapport, client et certificateur. Le mail et l'enregistrement sont dans le détail.
 return <li className="cert-mail" data-on={x.on||undefined} data-error={x.error?'':undefined}>
  <div className="cert-mail-head"><label><input type="checkbox" checked={x.on} aria-label={'Enregistrer la demande '+name} onChange={e=>change({on:e.target.checked,...e.target.checked&&needs?{open:true}:{}})}/></label>
   <button type="button" aria-expanded={x.open} aria-controls={detail} onClick={()=>change({open:!x.open})}><span className="cert-mail-what"><b>{r.projet||'Projet non indiqué'}</b>{r.numero!==null&&<span className="cert-num">R.{r.numero}</span>}{r.periode!==null&&<span>{r.numero===null?'P'+r.periode:'Période '+r.periode}</span>}{r.numero===null&&r.periode===null&&<span className="cert-client">Rapport non indiqué</span>}</span><span className="cert-client">{r.client||'Client non indiqué'}</span><span className="cert-mail-who">{r.certificateur||target?.certificateur||r.expediteur}</span><ChevronDown size={18} aria-hidden/></button></div>
  {x.open&&<div className="cert-mail-body" id={detail}><dl className="cert-mail-facts"><div><dt>Mail</dt><dd>{r.objet||'Sans objet'}</dd></div><div><dt>{r.relance?'Relance reçue le':'Reçu le'}</dt><dd>{when(r.recuLe,parisTime(r.recuA))}</dd></div><div><dt>De</dt><dd>{r.expediteur}</dd></div><div><dt>À rendre pour le</dt><dd>{r.echeance?day(r.echeance):'Non indiqué'}</dd></div></dl>
   {r.lien&&<MailLink href={r.lien}/>}
   {!!notes.length&&<ul className="cert-mail-notes">{notes.map(n=><li key={n}>{n}</li>)}</ul>}
   {!!r.points.length&&<div><p><b>{plural(r.points.length,'point demandé','points demandés')}</b></p><ol>{r.points.map((p,i)=><li key={i}>{joined(p)}</li>)}</ol></div>}
   <details open={!r.points.length}><summary>Texte du mail</summary><p className="cert-mail-text">{joined(r.texte)}</p></details>
   <label className="cert-field"><span>Dossier</span><select value={x.target} required={x.on} aria-label={'Dossier pour '+name} onChange={e=>change({target:e.target.value,...e.target.value?{on:true}:{}})}><option value="">Choisir un dossier</option><option value="new">Nouveau dossier</option>{!!near.length&&<optgroup label="Même projet">{near.sort(byName).map(option)}</optgroup>}{!!others.length&&<optgroup label={near.length?'Autres dossiers':'Dossiers'}>{others.sort(byName).map(option)}</optgroup>}</select></label>
   {x.target==='new'&&<div className="cert-mail-new">{field('projet','Projet',{maxLength:120})}{field('client','Client',{maxLength:200})}{field('rapport','Rapport (P5 ou R2)',{maxLength:80,pattern:'\\s*[PpRr][. ]?\\d{1,2}\\s*',title:'P5 pour la période 5, R2 pour le rapport 2'})}</div>}
   {r.reponseLe&&<label className="cert-mail-answer"><input type="checkbox" checked={x.answered} onChange={e=>change({answered:e.target.checked})}/><span>Vous avez répondu le {day(r.reponseLe)}. Marquer la demande comme répondue <small>(à cocher si votre réponse est complète)</small></span></label>}
   {x.error&&<p className="cert-error" role="alert">{x.error}</p>}</div>}</li>;
}
const MailLink=({href}:{href:string})=><a className="cert-mail-open" href={href} target="_blank" rel="noopener noreferrer"><Reply size={17} aria-hidden/>Ouvrir le mail pour y répondre</a>;
/** En tête d'un dossier : la demande qui attend une réponse, avec la référence de son mail. */
export function OpenRequest({dossier:d}:{dossier:Dossier}){
 const e=openRequest(d)?d.historique.filter(e=>e.date===d.demandeLe&&mailOf(e)).at(-1):undefined;if(!e)return null;
 return <div className="cert-note cert-mail-open-request"><MailSearch size={20} aria-hidden/><div><b>Demande du pôle</b><dl className="cert-mail-facts"><div><dt>Mail</dt><dd>{mailOf(e)!.objet}</dd></div><div><dt>Reçu le</dt><dd>{when(e.date,e.heure)}</dd></div><div><dt>De</dt><dd>{e.qui}</dd></div>{d.echeance&&<div><dt>À rendre pour le</dt><dd>{day(d.echeance)}</dd></div>}</dl>{e.lien&&<MailLink href={e.lien}/>}</div></div>;
}
/** Un échange du dossier. Le texte d'un mail relevé ne s'affiche qu'à la demande. */
export function ExchangeLine({e}:{e:Exchange}){const mail=mailOf(e);
 return <li><b>{when(e.date,e.heure)}</b> {e.qui}{mail?<><p>{mail.objet}{mail.partie?` (partie ${mail.partie})`:''}</p><details><summary>Texte du mail</summary><p className="cert-mail-text">{mail.texte}</p></details></>:<p>{e.texte}</p>}{e.lien&&(mail?<MailLink href={e.lien}/>:<a href={e.lien} target="_blank" rel="noopener noreferrer">Voir le mail</a>)}</li>;
}
