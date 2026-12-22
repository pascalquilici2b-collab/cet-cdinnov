import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CalendarClock,Check,ChevronDown,ChevronRight,History,LoaderCircle,Lock,MonitorCheck,Plus,Search,Trash2,Unplug,Upload,UserRound,UsersRound,X} from 'lucide-react';
import {normal,openRequest,sameProject,searchable,statuses} from '../certifications-domain';
import type {Dossier,JemsReport,Status,StoredDossier} from '../certifications-domain';
import {jemsIcons,jemsLogo} from './jems-brand';
import './certifications.css';

export interface CertificationsProps {baseUrl:string;isActive:()=>boolean;send?:typeof fetch}
interface Member {email:string;name:string;me:boolean;connected:boolean;lastCheckAt:string|null}
interface Data {dossiers:StoredDossier[];me:string;team:Member[]}
interface Result {projet:string;found:boolean;updated:number;partners:{client:string;reports:number}[];unlinked:JemsReport[];account:string;error?:string}
/** Autre compte JEMS : jeton chiffré, gardé en mémoire le temps du contrôle. */
interface Other {token:string;username:string}
type Panel={kind:'edit';dossier:StoredDossier|null}|{kind:'login';other:boolean}|{kind:'check';other?:Other}|null;
class ApiError extends Error{constructor(message:string,readonly status:number,readonly code?:string){super(message);}}

const order:Status[]=['rouvert','brouillon','envoye','controle','certifie'];
const day=(v:string)=>v?new Date(v.slice(0,10)+'T12:00:00').toLocaleDateString('fr-FR'):'';
const left=(v:string)=>Math.round((new Date(v+'T12:00:00').getTime()-new Date(new Date().toLocaleDateString('sv-SE')+'T12:00:00').getTime())/864e5);
const plural=(n:number,one:string,many=one+'s')=>n+' '+(n>1?many:one);
const empty=():Dossier=>({projet:'',client:'',rapport:'',certificateur:'',statut:'envoye',transmisLe:'',demandeLe:'',echeance:'',reponduLe:'',certifieLe:'',pointsDemandes:[],prochaineAction:'',note:'',historique:[],jemsRef:'',jemsVuLe:'',jemsVuPar:'',jemsCompte:''});
const short=(email:string)=>email==='vincenti.paulmichel@cdinnov.com'?'Paul-Michel Vincenti':email.split('@')[0].split('.').filter(Boolean).reverse().map(x=>x[0].toUpperCase()+x.slice(1)).join(' ');

function Client({name,tint}:{name:string;tint:number}){return <mark className="cert-client" data-tint={tint}>{name}</mark>;}
function Due({date}:{date:string}){if(!date)return null;const n=left(date);return <span className={n<=7?'cert-due late':'cert-due'}><CalendarClock size={15} aria-hidden/>{n<0?`Échéance dépassée depuis ${-n} j (${day(date)})`:n===0?"Échéance aujourd’hui":`À rendre avant le ${day(date)}`}</span>;}
function Icon({status}:{status:Status}){return <svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor" aria-hidden><path d={jemsIcons[status]}/></svg>;}
function Chip({status}:{status:Status}){return <span className="cert-chip" data-status={status}><Icon status={status}/>{statuses[status]}</span>;}
const Logo=()=><img className="cert-logo" src={jemsLogo} width="82" height="18" alt="Jems"/>;
/** Bouton de contrôle et ses deux choix de compte. */
function CheckButton({me,disabled,choose}:{me:string;disabled:boolean;choose:(other:boolean)=>void}){
 const [open,setOpen]=useState(false),box=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(!open)return;const out=(e:Event)=>{if(!box.current?.contains(e.target as Node))setOpen(false);},key=(e:KeyboardEvent)=>{if(e.key==='Escape'){setOpen(false);box.current?.querySelector('button')?.focus();}};document.addEventListener('pointerdown',out);document.addEventListener('focusin',out);document.addEventListener('keydown',key);return()=>{document.removeEventListener('pointerdown',out);document.removeEventListener('focusin',out);document.removeEventListener('keydown',key);};},[open]);
 const pick=(other:boolean)=>{setOpen(false);choose(other);};
 return <div className="cert-check" ref={box}><button className="jems" aria-label="Faire le check sur JEMS" aria-expanded={open} disabled={disabled} onClick={()=>setOpen(o=>!o)}>Faire le check sur <Logo/><ChevronDown size={17} aria-hidden/></button>
  {open&&<div className="cert-menu"><button onClick={()=>pick(false)}><UserRound size={20} aria-hidden/><span>Compte principal<small>{me}</small></span></button><button onClick={()=>pick(true)}><UsersRound size={20} aria-hidden/><span>Un autre compte<small>Saisir ses identifiants</small></span></button></div>}</div>;
}
function Dialog({title,children,onClose,busy,wide}:{title:string;children:React.ReactNode;onClose:()=>void;busy?:boolean;wide?:boolean}){
 const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{const el=ref.current!;if(!el.open)el.showModal();return()=>el.close();},[]);
 return <dialog ref={ref} className={'certifications cert-dialog'+(wide?' wide':'')} aria-labelledby="cert-dialog-title" onCancel={e=>{e.preventDefault();if(!busy)onClose();}} onClose={()=>{if(!ref.current)return;if(busy)ref.current.showModal();else onClose();}}><header><h2 id="cert-dialog-title">{title}</h2><button type="button" className="cert-icon" aria-label="Fermer" disabled={busy} onClick={onClose}><X size={20}/></button></header>{children}</dialog>;
}
const Field=({label,wide,children}:{label:string;wide?:boolean;children:React.ReactNode})=><label className={'cert-field'+(wide?' wide':'')}><span>{label}</span>{children}</label>;

function Edit({dossier,clients,tint,save,remove,close}:{dossier:StoredDossier|null;clients:string[];tint:(c:string)=>number;save:(d:Dossier)=>Promise<void>;remove:()=>Promise<void>;close:()=>void}){
 const [d,setD]=useState<Dossier>(()=>dossier?{...dossier}:empty()),[points,setPoints]=useState(()=>(dossier?.pointsDemandes||[]).join('\n')),[error,setError]=useState(''),[busy,setBusy]=useState(false),[sure,setSure]=useState(false);
 const set=(k:keyof Dossier)=>(e:React.ChangeEvent<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>)=>setD(x=>({...x,[k]:e.target.value}));
 const run=async(action:()=>Promise<void>)=>{setBusy(true);setError('');try{await action();}catch(e){setError((e as Error).message);setBusy(false);}};
 const date=(k:'transmisLe'|'demandeLe'|'echeance'|'reponduLe'|'certifieLe',label:string)=><Field label={label}><input type="date" value={d[k]} onChange={set(k)}/></Field>;
 return <Dialog title={dossier?dossier.projet:'Nouveau dossier'} onClose={close} busy={busy}><form className="cert-body" onSubmit={e=>{e.preventDefault();void run(()=>save({...d,pointsDemandes:points.split('\n')}));}}>
  {dossier&&<p><Client name={dossier.client} tint={tint(dossier.client)}/> {dossier.rapport}</p>}
  {dossier&&<div className="cert-note"><MonitorCheck size={20} aria-hidden/><div><Chip status={dossier.statut}/><p>{dossier.jemsVuLe?`Relevé sur JEMS le ${day(dossier.jemsVuLe)}${dossier.jemsVuPar?' par '+short(dossier.jemsVuPar):''}${dossier.jemsCompte?', avec le compte '+dossier.jemsCompte:''}.`:'Pas encore relevé sur JEMS.'}</p></div></div>}
  <div className="cert-grid"><Field label="Projet"><input required maxLength={120} value={d.projet} onChange={set('projet')}/></Field><Field label="Client"><input required maxLength={200} list="cert-clients" value={d.client} onChange={set('client')}/></Field><datalist id="cert-clients">{clients.map(c=><option key={c} value={c}/>)}</datalist>
  <Field label="Rapport (P3 ou R2)"><input maxLength={80} value={d.rapport} onChange={set('rapport')}/></Field><Field label="Statut JEMS"><select value={d.statut} onChange={set('statut')}>{order.map(s=><option key={s} value={s}>{statuses[s]}</option>)}</select></Field>
  {date('transmisLe','Envoyé le')}{date('demandeLe','Demande du pôle reçue le')}{date('echeance','Réponse attendue avant le')}{date('reponduLe','Répondu le')}{date('certifieLe','Certifié le')}<Field label="Certificateur"><input maxLength={200} value={d.certificateur} onChange={set('certificateur')}/></Field>
  <Field label="Prochaine action" wide><textarea rows={2} maxLength={2000} value={d.prochaineAction} onChange={set('prochaineAction')}/></Field><Field label="Points demandés, un par ligne" wide><textarea rows={4} value={points} onChange={e=>setPoints(e.target.value)}/></Field><Field label="Note" wide><textarea rows={3} maxLength={5000} value={d.note} onChange={set('note')}/></Field></div>
  {!!d.historique.length&&<section><h3><History size={17} aria-hidden/>Échanges</h3><ul className="cert-log">{[...d.historique].sort((a,b)=>b.date.localeCompare(a.date)).map((e,i)=><li key={i}><b>{day(e.date)}</b> {e.qui}<p>{e.texte}</p>{e.lien&&<a href={e.lien} target="_blank" rel="noopener noreferrer">Voir le mail</a>}</li>)}</ul></section>}
  {error&&<p className="cert-error" role="alert">{error}</p>}
  <footer><button className="primary" disabled={busy}>{busy?'Enregistrement…':'Enregistrer'}</button>{dossier&&(sure?<button type="button" className="danger" disabled={busy} onClick={()=>void run(remove)}>Confirmer la suppression</button>:<button type="button" className="quiet" onClick={()=>setSure(true)}><Trash2 size={17} aria-hidden/>Supprimer</button>)}</footer></form></Dialog>;
}

function Login({other,me,known,connected,connect,disconnect,close}:{other:boolean;me:string;known:string[];connected:boolean;connect:(username:string,password:string)=>Promise<void>;disconnect:()=>Promise<void>;close:()=>void}){
 const [username,setUsername]=useState(other?'':me),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const run=async(action:()=>Promise<void>)=>{setBusy(true);setError('');try{await action();}catch(e){setError((e as Error).message);setPassword('');setBusy(false);}};
 return <Dialog title={other?'Connexion à un autre compte':'Connexion au compte principal'} onClose={close} busy={busy}><form className="cert-body" autoComplete="off" onSubmit={e=>{e.preventDefault();void run(()=>connect(username,password));}}>
  <span className="cert-brand"><img src={jemsLogo} width="164" height="36" alt="Jems"/></span>
  <div className="cert-grid"><Field label="Adresse e-mail" wide><input required type="email" autoComplete="off" maxLength={254} list="cert-accounts" readOnly={!other} value={username} onChange={e=>setUsername(e.target.value)}/></Field>{other&&<datalist id="cert-accounts">{known.map(k=><option key={k} value={k}/>)}</datalist>}<Field label="Mot de passe JEMS" wide><input required type="password" autoComplete="new-password" maxLength={500} value={password} onChange={e=>setPassword(e.target.value)}/></Field></div>
  <div className="cert-note"><Lock size={20} aria-hidden/><p>{other?'Ces identifiants servent à ce contrôle seulement. Le mot de passe n’est pas enregistré.':'À faire une seule fois. Vos accès sont chiffrés sur le serveur CDInnov et votre binôme ne peut pas s’en servir.'} L’application lit les rapports, elle ne modifie rien sur JEMS.</p></div>
  {error&&<p className="cert-error" role="alert">{error}</p>}
  <footer><button className="primary" disabled={busy}>{busy?'Connexion à JEMS…':'Connexion'}</button>{!other&&connected&&<button type="button" className="quiet" disabled={busy} onClick={()=>void run(disconnect)}><Unplug size={17} aria-hidden/>Déconnecter</button>}</footer></form></Dialog>;
}

function JemsCheck({data,account,tint,projects,run,link,close,active}:{data:Data;account:string;tint:(c:string)=>number;projects:()=>Promise<{projet:string;code:string}[]>;run:(projet:string)=>Promise<Result>;link:(r:JemsReport,id:string,account:string)=>Promise<void>;close:()=>void;active:()=>boolean}){
 const [available,setAvailable]=useState<{projet:string;code:string;followed:boolean}[]|null>(null),[chosen,setChosen]=useState(new Set<string>()),[results,setResults]=useState<Result[]|null>(null),[current,setCurrent]=useState(''),[error,setError]=useState(''),[adding,setAdding]=useState(false),[picked,setPicked]=useState<Record<string,string>>({}),stop=useRef(false);
 const load=async()=>{setError('');try{const list=(await projects()).filter((p,i,l)=>l.findIndex(x=>sameProject(x.projet,p.projet))===i).map(p=>({...p,followed:data.dossiers.some(d=>sameProject(d.projet,p.projet))})).sort((a,b)=>Number(b.followed)-Number(a.followed)||a.projet.localeCompare(b.projet));setAvailable(list);setChosen(new Set(list.filter(p=>p.followed).map(p=>p.projet)));}catch(e){setError((e as Error).message);}};
 useEffect(()=>{void load();},[]);
 const all=available||[],todo=all.filter(p=>chosen.has(p.projet)).map(p=>p.projet),absent=[...new Set(data.dossiers.map(d=>d.projet))].filter(p=>!all.some(a=>sameProject(a.projet,p))).sort();
 const start=async()=>{stop.current=false;setError('');const done:Result[]=[];setResults([]);
  for(const p of todo){if(stop.current||!active())break;setCurrent(p);try{done.push(await run(p));}catch(e){const failure=e as ApiError;done.push({projet:p,found:false,updated:0,partners:[],unlinked:[],account:'',error:failure.message});if([401,403,409,422,503].includes(failure.status)){setResults([...done]);setError('Contrôle interrompu. '+failure.message);break;}}setResults([...done]);}
  setCurrent('');};
 const loose=(results||[]).flatMap(r=>r.unlinked.map(report=>({report,account:r.account}))),updated=(results||[]).reduce((n,r)=>n+r.updated,0);
 const remove=(ref:string)=>setResults(r=>r&&r.map(x=>({...x,unlinked:x.unlinked.filter(u=>u.ref!==ref)})));
 // Un dossier déjà rattaché entre-temps, ou choisi pour deux rapports, ne doit pas être écrasé : le serveur refuse aussi.
 const options=(r:JemsReport)=>data.dossiers.filter(d=>!d.jemsRef&&sameProject(d.projet,r.projet)),target=(r:JemsReport)=>options(r).some(d=>d.id===picked[r.ref])?picked[r.ref]:'';
 const addAll=async()=>{setAdding(true);setError('');try{for(const l of loose){await link(l.report,target(l.report),l.account);remove(l.report.ref);}}catch(e){setError((e as Error).message);}setAdding(false);};
 return <Dialog title="Faire le check sur JEMS" onClose={close} busy={!!current||adding} wide><div className="cert-body"><p className="muted">Compte utilisé : <b>{account}</b></p>
  {!results?(!available?(error?<><p className="cert-error" role="alert">{error}</p><footer><button onClick={()=>void load()}>Réessayer</button></footer></>:<p role="status" className="cert-wait"><LoaderCircle className="cert-spin" size={20} aria-hidden/>Lecture des projets de ce compte…</p>)
  :!all.length?<p>Ce compte JEMS n’a accès à aucun projet.</p>
  :<><label className="cert-all"><input type="checkbox" checked={todo.length===all.length} ref={el=>{if(el)el.indeterminate=todo.length>0&&todo.length<all.length;}} onChange={e=>setChosen(new Set(e.target.checked?all.map(p=>p.projet):[]))}/>Tous les projets de ce compte</label>
   <ul className="cert-projects">{all.map(({projet:p,followed})=><li key={p}><label><input type="checkbox" checked={chosen.has(p)} onChange={e=>setChosen(s=>{const n=new Set(s);e.target.checked?n.add(p):n.delete(p);return n;})}/><b>{p}</b><span>{followed?[...new Set(data.dossiers.filter(d=>sameProject(d.projet,p)).map(d=>d.client))].map(c=><Client key={c} name={c} tint={tint(c)}/>):<small>Pas encore suivi</small>}</span></label></li>)}</ul>
   {!!absent.length&&<p className="muted">Pas sur ce compte : {absent.join(', ')}.</p>}
   <footer><button className="primary" disabled={!todo.length} onClick={()=>void start()}><MonitorCheck size={18} aria-hidden/>Contrôler {plural(todo.length,'projet')}</button></footer></>)
  :<><div role="status"><progress max={todo.length} value={results.length} aria-label="Avancement"/><p>{current?`Lecture de ${current} : ${results.length+1} sur ${todo.length}`:`${plural(results.length,'projet contrôlé','projets contrôlés')}, ${plural(updated,'dossier mis à jour','dossiers mis à jour')}.`}</p></div>
   {error&&<p className="cert-error" role="alert">{error}</p>}
   {!!loose.length&&!current&&<section><div className="cert-loose-head"><h3>{plural(loose.length,'rapport')} à ajouter ou à rattacher</h3>{loose.length>1&&<button disabled={adding} onClick={()=>void addAll()}>{adding?'Ajout…':'Tout valider'}</button>}</div>{loose.map(l=><Loose key={l.report.ref} report={l.report} tint={tint} dossiers={options(l.report)} id={target(l.report)} setId={id=>setPicked(p=>({...p,[l.report.ref]:id}))} link={async id=>{await link(l.report,id,l.account);remove(l.report.ref);}}/>)}</section>}
   <section><h3>Partenaires lus</h3><ul className="cert-plain">{results.map(r=><li key={r.projet}><b>{r.projet}</b> {r.found?r.partners.length?r.partners.map(x=><React.Fragment key={x.client}><Client name={x.client} tint={tint(x.client)}/> <small>{plural(x.reports,'rapport')}</small> </React.Fragment>):'aucun rapport partenaire ouvert à ce compte':r.error||'introuvable avec ce compte'}</li>)}</ul></section>
   <footer>{current?<button onClick={()=>{stop.current=true;}}>Arrêter après ce projet</button>:<button className="primary" disabled={adding} onClick={close}>Terminer</button>}</footer></>}
 </div></Dialog>;
}
function Loose({report:r,dossiers,tint,link,id,setId}:{id:string;setId:(id:string)=>void;report:JemsReport;dossiers:StoredDossier[];tint:(c:string)=>number;link:(id:string)=>Promise<void>}){const [busy,setBusy]=useState(false),[error,setError]=useState('');
 return <div className="cert-loose"><p><b>{r.projet}</b> R.{r.numero}{r.periode?`, période ${r.periode}`:''} <Client name={r.client} tint={tint(r.client)}/> <Chip status={r.statut}/></p><div><select aria-label={'Rattacher le rapport R.'+r.numero+' de '+r.projet} value={id} onChange={e=>setId(e.target.value)}><option value="">Nouveau dossier</option>{dossiers.map(d=><option key={d.id} value={d.id}>{d.client}, {d.rapport||'sans rapport'}</option>)}</select><button disabled={busy} onClick={async()=>{setBusy(true);setError('');try{await link(id);}catch(e){setError((e as Error).message);setBusy(false);}}}>{id?'Rattacher':'Ajouter'}</button></div>{error&&<p className="cert-error" role="alert">{error}</p>}</div>;}

function Certifications({baseUrl,isActive,send=fetch}:CertificationsProps){
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[panel,setPanel]=useState<Panel>(null),[q,setQ]=useState(''),[client,setClient]=useState(''),[status,setStatus]=useState<Status|''>(''),[asked,setAsked]=useState(false),[message,setMessage]=useState(''),file=useRef<HTMLInputElement>(null);
 const api=useCallback(async(path:string,method='GET',body?:unknown,version?:number)=>{
  let response:Response;try{response=await send(baseUrl+'/api/v1/certifications'+path,{method,credentials:'same-origin',cache:'no-store',headers:{'X-CDInnov-Request':'1',...(body===undefined?{}:{'Content-Type':'application/json'}),...(version===undefined?{}:{'If-Match':String(version)})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(60000)});}catch{throw new ApiError('Connexion impossible. Vérifiez votre réseau, puis réessayez.',0);}
  const value=await response.json().catch(()=>({}));if(!response.ok)throw new ApiError(value.error||'Une erreur est survenue. Réessayez.',response.status,value.code);return value;},[baseUrl,send]);
 const load=useCallback(async()=>{try{const next=await api('');if(isActive()){setData(next);setError('');}}catch(e){if(isActive())setError((e as Error).message);}},[api,isActive]);
 useEffect(()=>{void load();const seen=()=>{if(document.visibilityState==='visible')void load();};document.addEventListener('visibilitychange',seen);return()=>document.removeEventListener('visibilitychange',seen);},[load]);
 useEffect(()=>{if(!message)return;const t=setTimeout(()=>setMessage(''),6000);return()=>clearTimeout(t);},[message]);
 const clients=useMemo(()=>[...new Set((data?.dossiers||[]).map(d=>d.client))].sort((a,b)=>a.localeCompare(b)),[data]);
 const tint=useCallback((c:string)=>{const i=clients.indexOf(c);return i<0?14:i%14;},[clients]);
 const base=useMemo(()=>(data?.dossiers||[]).filter(d=>(!asked||openRequest(d))&&(!client||d.client===client)&&(!q||searchable(d).includes(normal(q)))),[data,client,q,asked]);
 const rows=base.filter(d=>!status||d.statut===status).sort((a,b)=>Number(openRequest(b))-Number(openRequest(a))||order.indexOf(a.statut)-order.indexOf(b.statut)||(a.echeance||'9').localeCompare(b.echeance||'9')||a.projet.localeCompare(b.projet));
 if(!data)return <div className="certifications">{error?<div className="cert-empty" role="alert"><p>{error}</p><button onClick={()=>void load()}>Réessayer</button></div>:<p className="cert-empty" role="status"><LoaderCircle className="cert-spin" size={22} aria-hidden/>Chargement du suivi…</p>}</div>;
 const mine=data.team.find(m=>m.me)!;
 const done=async(text:string)=>{setPanel(null);setMessage(text);await load();};
 const importFile=async(f:File)=>{try{const r=await api('/import','POST',JSON.parse(await f.text()));await done(`${plural(r.added,'dossier ajouté','dossiers ajoutés')}${r.skipped?`, ${r.skipped} déjà présents`:''}.`);}catch(e){setMessage(e instanceof SyntaxError?'Ce fichier n’est pas un export du suivi.':(e as Error).message);}};
 return <div className="certifications">
  <div className="cert-top"><ul className="cert-team">{data.team.map(m=><li key={m.email}><b>{m.me?'Vous':short(m.email)}</b> {m.connected?m.lastCheckAt?'JEMS contrôlé le '+new Date(m.lastCheckAt).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):'JEMS connecté':'JEMS non connecté'}{m.me&&<button className="link" onClick={()=>setPanel({kind:'login',other:false})}>{m.connected?'Gérer':'Connecter'}</button>}</li>)}</ul>
   <div className="cert-actions"><CheckButton me={data.me} disabled={false} choose={other=>setPanel(other||!mine.connected?{kind:'login',other}:{kind:'check'})}/><button onClick={()=>setPanel({kind:'edit',dossier:null})}><Plus size={18} aria-hidden/>Ajouter</button></div></div>
  {!data.dossiers.length?<div className="cert-empty"><p>Aucun dossier pour le moment. Importez votre suivi actuel, ou faites un check sur JEMS pour récupérer vos rapports.</p><button onClick={()=>file.current?.click()}><Upload size={18} aria-hidden/>Importer un fichier</button><input ref={file} type="file" accept="application/json,.json" hidden onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void importFile(f);}}/></div>:<>
  <div className="cert-filters"><label className="cert-search"><Search size={18} aria-hidden/><input type="search" aria-label="Rechercher" placeholder="Projet, client, note…" value={q} onChange={e=>setQ(e.target.value)}/></label><div role="group" aria-label="État" className="cert-chips"><button aria-pressed={!status} onClick={()=>setStatus('')}>Tous {base.length}</button>{order.map(s=><button key={s} data-status={s} aria-pressed={status===s} onClick={()=>setStatus(status===s?'':s)}><Icon status={s}/>{statuses[s]} {base.filter(d=>d.statut===s).length}</button>)}<button aria-pressed={asked} onClick={()=>setAsked(a=>!a)}><CalendarClock size={17} aria-hidden/>Demandes du pôle {data.dossiers.filter(openRequest).length}</button></div></div>
  <div role="group" aria-label="Client" className="cert-legend">{clients.map(c=><button key={c} aria-pressed={client===c} onClick={()=>setClient(client===c?'':c)}><Client name={c} tint={tint(c)}/></button>)}{client&&<button className="link" onClick={()=>setClient('')}>Tous les clients</button>}</div>
  <ul className="cert-list">{rows.map(d=><li key={d.id} data-status={d.statut}><div><h3><button onClick={()=>setPanel({kind:'edit',dossier:d})}>{d.projet}{d.rapport&&<span> {d.rapport}</span>}</button></h3><Client name={d.client} tint={tint(d.client)}/></div><div className="cert-jems"><Chip status={d.statut}/><small>{d.jemsVuLe?'Relevé sur JEMS le '+day(d.jemsVuLe):'Pas encore relevé sur JEMS'}</small></div><div className="cert-next">{openRequest(d)&&(d.echeance?<Due date={d.echeance}/>:<span className="cert-due">Demande du pôle reçue le {day(d.demandeLe)}</span>)}<p>{d.prochaineAction}</p></div><ChevronRight size={18} aria-hidden/></li>)}</ul>
  {!rows.length&&<p className="cert-empty">Aucun dossier ne correspond à ces filtres.</p>}</>}
  <div className="cert-toast" role="status" hidden={!message}><Check size={18} aria-hidden/>{message}</div>
  {error&&<p className="cert-error" role="alert">{error}</p>}
  {panel?.kind==='edit'&&<Edit dossier={panel.dossier} clients={clients} tint={tint} close={()=>{setPanel(null);void load();}} save={async d=>{const {id:_i,version:_v,updatedAt:_a,updatedBy:_b,...body}=d as StoredDossier;panel.dossier?await api('/dossiers/'+panel.dossier.id,'PUT',body,panel.dossier.version):await api('/dossiers','POST',body);await done('Dossier enregistré.');}} remove={async()=>{await api('/dossiers/'+panel.dossier!.id,'DELETE',undefined,panel.dossier!.version);await done('Dossier supprimé.');}}/>}
  {panel?.kind==='login'&&<Login key={String(panel.other)} other={panel.other} me={data.me} known={[...new Set(data.dossiers.map(d=>d.jemsCompte).filter(c=>c&&c!==data.me))]} connected={mine.connected} close={()=>setPanel(null)} connect={async(username,password)=>{if(panel.other){const session=await api('/jems/session','POST',{username,password});setPanel({kind:'check',other:session});}else{await api('/jems/account','PUT',{password});await load();setPanel({kind:'check'});}}} disconnect={async()=>{await api('/jems/account','DELETE');await done('Compte JEMS déconnecté.');}}/>}
  {panel?.kind==='check'&&<JemsCheck data={data} account={panel.other?.username||data.me} tint={tint} active={isActive} close={()=>{setPanel(null);void load();}} projects={async()=>(await api('/jems/projects','POST',{token:panel.other?.token})).projects} run={async projet=>({projet,...await api('/jems/check','POST',{projet,token:panel.other?.token})})} link={async(report,dossierId,account)=>{await api('/jems/link','POST',{report,dossierId,account});await load();}}/>}
 </div>;
}
export function mountCertifications(element:HTMLElement,props:CertificationsProps){const root=createRoot(element);root.render(<Certifications {...props}/>);return {dispose:()=>root.unmount()};}
