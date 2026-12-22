import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {AlertTriangle,CalendarClock,Check,ChevronRight,CircleHelp,FileSearch,FileUp,History,LoaderCircle,Lock,MailCheck,MonitorCheck,Plus,Search,Trash2,Unplug,Upload,X,BadgeCheck} from 'lucide-react';
import {adoptJems,jemsGap,jemsStatuses,normal,searchable,statuses} from '../certifications-domain';
import type {Dossier,JemsReport,Status,StoredDossier} from '../certifications-domain';
import './certifications.css';

export interface CertificationsProps {baseUrl:string;isActive:()=>boolean;send?:typeof fetch}
interface Member {email:string;name:string;me:boolean;connected:boolean;lastCheckAt:string|null}
interface Data {dossiers:StoredDossier[];me:string;team:Member[]}
interface Result {projet:string;found:boolean;updated:number;missing:number;unlinked:JemsReport[];error?:string}
type Panel={kind:'edit';dossier:StoredDossier|null}|{kind:'account';then?:boolean}|{kind:'check'}|null;
class ApiError extends Error{constructor(message:string,readonly status:number,readonly code?:string){super(message);}}

const order=Object.keys(statuses) as Status[];
const steps=['transmis','demande','repondu','certifie'] as const;
const icons={demande:FileSearch,a_verifier:CircleHelp,repondu:MailCheck,transmis:FileUp,certifie:BadgeCheck};
const day=(v:string)=>v?new Date(v.slice(0,10)+'T12:00:00').toLocaleDateString('fr-FR'):'';
const left=(v:string)=>Math.round((new Date(v+'T12:00:00').getTime()-new Date(new Date().toLocaleDateString('sv-SE')+'T12:00:00').getTime())/864e5);
const plural=(n:number,one:string,many=one+'s')=>n+' '+(n>1?many:one);
const empty=():Dossier=>({projet:'',client:'',rapport:'',certificateur:'',statut:'transmis',transmisLe:'',demandeLe:'',echeance:'',reponduLe:'',certifieLe:'',pointsDemandes:[],prochaineAction:'',note:'',historique:[],jemsRef:'',jemsStatut:'',jemsEnvoyeLe:'',jemsCertifieLe:'',jemsVuLe:'',jemsVuPar:''});
const short=(email:string)=>email==='vincenti.paulmichel@cdinnov.com'?'Paul-Michel Vincenti':email.split('@')[0].split('.').filter(Boolean).reverse().map(x=>x[0].toUpperCase()+x.slice(1)).join(' ');

function Client({name,tint}:{name:string;tint:number}){return <mark className="cert-client" data-tint={tint}>{name}</mark>;}
function Due({date}:{date:string}){if(!date)return null;const n=left(date);return <span className={n<=7?'cert-due late':'cert-due'}><CalendarClock size={15} aria-hidden/>{n<0?`Échéance dépassée depuis ${-n} j (${day(date)})`:n===0?"Échéance aujourd’hui":`À rendre avant le ${day(date)}`}</span>;}
function Path({d}:{d:Dossier}){const passed={transmis:!!d.transmisLe||d.statut!=='a_verifier',demande:!!d.demandeLe||d.statut==='demande'||d.statut==='repondu',repondu:!!d.reponduLe||d.statut==='repondu',certifie:d.statut==='certifie'};
 return <span className="cert-path" aria-hidden>{steps.map(s=>{const Icon=icons[s];return <i key={s} data-step={s} data-on={passed[s]} data-now={d.statut===s}><Icon size={15}/></i>;})}</span>;}
function Dialog({title,children,onClose,busy,wide}:{title:string;children:React.ReactNode;onClose:()=>void;busy?:boolean;wide?:boolean}){
 const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{const el=ref.current!;if(!el.open)el.showModal();return()=>el.close();},[]);
 return <dialog ref={ref} className={'certifications cert-dialog'+(wide?' wide':'')} aria-labelledby="cert-dialog-title" onCancel={e=>{e.preventDefault();if(!busy)onClose();}}><header><h2 id="cert-dialog-title">{title}</h2><button type="button" className="cert-icon" aria-label="Fermer" disabled={busy} onClick={onClose}><X size={20}/></button></header>{children}</dialog>;
}
const Field=({label,wide,children}:{label:string;wide?:boolean;children:React.ReactNode})=><label className={'cert-field'+(wide?' wide':'')}><span>{label}</span>{children}</label>;

function Edit({dossier,clients,tint,save,remove,close}:{dossier:StoredDossier|null;clients:string[];tint:(c:string)=>number;save:(d:Dossier)=>Promise<void>;remove:()=>Promise<void>;close:()=>void}){
 const [d,setD]=useState<Dossier>(()=>dossier?{...dossier}:empty()),[points,setPoints]=useState(()=>(dossier?.pointsDemandes||[]).join('\n')),[error,setError]=useState(''),[busy,setBusy]=useState(false),[sure,setSure]=useState(false);
 const set=(k:keyof Dossier)=>(e:React.ChangeEvent<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>)=>setD(x=>({...x,[k]:e.target.value}));
 const run=async(action:()=>Promise<void>)=>{setBusy(true);setError('');try{await action();}catch(e){setError((e as Error).message);setBusy(false);}};
 const date=(k:'transmisLe'|'demandeLe'|'echeance'|'reponduLe'|'certifieLe',label:string)=><Field label={label}><input type="date" value={d[k]} onChange={set(k)}/></Field>;
 return <Dialog title={dossier?dossier.projet:'Nouveau dossier'} onClose={close} busy={busy}><form className="cert-body" onSubmit={e=>{e.preventDefault();void run(()=>save({...d,pointsDemandes:points.split('\n')}));}}>
  {dossier&&<p><Client name={dossier.client} tint={tint(dossier.client)}/> {dossier.rapport}</p>}
  {dossier?.jemsStatut&&<div className="cert-note" data-tone={jemsGap(d)?'warn':'plain'}><MonitorCheck size={20} aria-hidden/><div><b>Sur JEMS : {jemsStatuses[dossier.jemsStatut].toLowerCase()}{dossier.jemsCertifieLe?' le '+day(dossier.jemsCertifieLe):dossier.jemsEnvoyeLe?', envoyé le '+day(dossier.jemsEnvoyeLe):''}</b><p>Relevé le {day(dossier.jemsVuLe)}{dossier.jemsVuPar&&' par '+short(dossier.jemsVuPar)}.</p>{jemsGap(d)&&<button type="button" onClick={()=>setD(x=>adoptJems(x))}>Reprendre l’état de JEMS</button>}</div></div>}
  <div className="cert-grid"><Field label="Projet"><input required maxLength={120} value={d.projet} onChange={set('projet')}/></Field><Field label="Client"><input required maxLength={200} list="cert-clients" value={d.client} onChange={set('client')}/></Field><datalist id="cert-clients">{clients.map(c=><option key={c} value={c}/>)}</datalist>
  <Field label="Rapport (P3 ou R2)"><input maxLength={80} value={d.rapport} onChange={set('rapport')}/></Field><Field label="État"><select value={d.statut} onChange={set('statut')}>{order.map(s=><option key={s} value={s}>{statuses[s]}</option>)}</select></Field>
  {date('transmisLe','Transmis le')}{date('demandeLe','Demande reçue le')}{date('echeance','Réponse attendue avant le')}{date('reponduLe','Répondu le')}{date('certifieLe','Certifié le')}<Field label="Certificateur"><input maxLength={200} value={d.certificateur} onChange={set('certificateur')}/></Field>
  <Field label="Prochaine action" wide><textarea rows={2} maxLength={2000} value={d.prochaineAction} onChange={set('prochaineAction')}/></Field><Field label="Points demandés, un par ligne" wide><textarea rows={4} value={points} onChange={e=>setPoints(e.target.value)}/></Field><Field label="Note" wide><textarea rows={3} maxLength={5000} value={d.note} onChange={set('note')}/></Field></div>
  {!!d.historique.length&&<section><h3><History size={17} aria-hidden/>Échanges</h3><ul className="cert-log">{[...d.historique].sort((a,b)=>b.date.localeCompare(a.date)).map((e,i)=><li key={i}><b>{day(e.date)}</b> {e.qui}<p>{e.texte}</p>{e.lien&&<a href={e.lien} target="_blank" rel="noopener noreferrer">Voir le mail</a>}</li>)}</ul></section>}
  {error&&<p className="cert-error" role="alert">{error}</p>}
  <footer><button className="primary" disabled={busy}>{busy?'Enregistrement…':'Enregistrer'}</button>{dossier&&(sure?<button type="button" className="danger" disabled={busy} onClick={()=>void run(remove)}>Confirmer la suppression</button>:<button type="button" className="quiet" onClick={()=>setSure(true)}><Trash2 size={17} aria-hidden/>Supprimer</button>)}</footer></form></Dialog>;
}

function JemsAccount({connected,connect,disconnect,close}:{connected:boolean;connect:(username:string,password:string)=>Promise<void>;disconnect:()=>Promise<void>;close:()=>void}){
 const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const run=async(action:()=>Promise<void>)=>{setBusy(true);setError('');try{await action();}catch(e){setError((e as Error).message);setPassword('');setBusy(false);}};
 return <Dialog title="Votre compte JEMS" onClose={close} busy={busy}><form className="cert-body" autoComplete="off" onSubmit={e=>{e.preventDefault();void run(()=>connect(username,password));}}>
  <p>{connected?'Votre compte est connecté. Saisissez de nouveau vos accès seulement s’ils ont changé.':'Connectez-vous une fois avec vos accès JEMS habituels. Le contrôle se lancera ensuite d’un clic.'}</p>
  <div className="cert-grid"><Field label="E-mail JEMS" wide><input required autoComplete="off" maxLength={254} value={username} onChange={e=>setUsername(e.target.value)}/></Field><Field label="Mot de passe JEMS" wide><input required type="password" autoComplete="new-password" maxLength={500} value={password} onChange={e=>setPassword(e.target.value)}/></Field></div>
  <div className="cert-note"><Lock size={20} aria-hidden/><p>Vos accès sont chiffrés sur le serveur CDInnov. Votre binôme ne peut ni les voir ni s’en servir. L’application lit seulement l’état de vos rapports.</p></div>
  {error&&<p className="cert-error" role="alert">{error}</p>}
  <footer><button className="primary" disabled={busy}>{busy?'Connexion à JEMS…':'Connecter mon compte'}</button>{connected&&<button type="button" className="quiet" disabled={busy} onClick={()=>void run(disconnect)}><Unplug size={17} aria-hidden/>Déconnecter</button>}</footer></form></Dialog>;
}

function JemsCheck({data,tint,run,link,close,active}:{data:Data;tint:(c:string)=>number;run:(projet:string)=>Promise<Result>;link:(r:JemsReport,id:string)=>Promise<void>;close:()=>void;active:()=>boolean}){
 const projects=useMemo(()=>[...new Map(data.dossiers.map(d=>[normal(d.projet),d.projet])).values()].sort((a,b)=>a.localeCompare(b)),[]);
 const [chosen,setChosen]=useState(()=>new Set(projects)),[results,setResults]=useState<Result[]|null>(null),[current,setCurrent]=useState(''),[error,setError]=useState(''),stop=useRef(false);
 const todo=projects.filter(p=>chosen.has(p));
 const start=async()=>{stop.current=false;setError('');const done:Result[]=[];setResults([]);
  for(const p of todo){if(stop.current||!active())break;setCurrent(p);try{done.push(await run(p));}catch(e){const failure=e as ApiError;done.push({projet:p,found:false,updated:0,missing:0,unlinked:[],error:failure.message});if([401,403,409,422,503].includes(failure.status)){setResults([...done]);setError('Contrôle interrompu. '+failure.message);break;}}setResults([...done]);}
  setCurrent('');};
 const loose=(results||[]).flatMap(r=>r.unlinked),updated=(results||[]).reduce((n,r)=>n+r.updated,0);
 const remove=(ref:string)=>setResults(r=>r&&r.map(x=>({...x,unlinked:x.unlinked.filter(u=>u.ref!==ref)})));
 return <Dialog title="Faire le check sur JEMS" onClose={close} busy={!!current} wide><div className="cert-body">
  {!results?<><label className="cert-all"><input type="checkbox" checked={todo.length===projects.length} ref={el=>{if(el)el.indeterminate=todo.length>0&&todo.length<projects.length;}} onChange={e=>setChosen(new Set(e.target.checked?projects:[]))}/>Tous les projets</label>
   <ul className="cert-projects">{projects.map(p=><li key={p}><label><input type="checkbox" checked={chosen.has(p)} onChange={e=>setChosen(s=>{const n=new Set(s);e.target.checked?n.add(p):n.delete(p);return n;})}/><b>{p}</b><span>{[...new Set(data.dossiers.filter(d=>normal(d.projet)===normal(p)).map(d=>d.client))].map(c=><Client key={c} name={c} tint={tint(c)}/>)}</span></label></li>)}</ul>
   <footer><button className="primary" disabled={!todo.length} onClick={()=>void start()}><MonitorCheck size={18} aria-hidden/>Contrôler {plural(todo.length,'projet')}</button></footer></>
  :<><div role="status"><progress max={todo.length} value={results.length} aria-label="Avancement"/><p>{current?`Lecture de ${current} : ${results.length+1} sur ${todo.length}`:`${plural(results.length,'projet contrôlé','projets contrôlés')}, ${plural(updated,'dossier mis à jour','dossiers mis à jour')}.`}</p></div>
   {error&&<p className="cert-error" role="alert">{error}</p>}
   {!!loose.length&&<section><h3>Rapports JEMS à rattacher</h3><p className="muted">Ils ne correspondent avec certitude à aucun dossier.</p>{loose.map(r=><Loose key={r.ref} report={r} tint={tint} dossiers={data.dossiers.filter(d=>normal(d.projet).replace(/ /g,'')===normal(r.projet).replace(/ /g,''))} link={async id=>{await link(r,id);remove(r.ref);}}/>)}</section>}
   {results.some(r=>!r.found)&&<section><h3>Projets non lus</h3><ul className="cert-plain">{results.filter(r=>!r.found).map(r=><li key={r.projet}><b>{r.projet}</b> : {r.error||'introuvable avec votre compte JEMS.'}</li>)}</ul></section>}
   {!current&&results.some(r=>r.found&&r.missing>0)&&<p className="muted">Certains dossiers n’ont pas de rapport correspondant sur JEMS : {results.filter(r=>r.found&&r.missing>0).map(r=>`${r.projet} (${r.missing})`).join(', ')}.</p>}
   <footer>{current?<button onClick={()=>{stop.current=true;}}>Arrêter après ce projet</button>:<button className="primary" onClick={close}>Terminer</button>}</footer></>}
 </div></Dialog>;
}
function Loose({report:r,dossiers,tint,link}:{report:JemsReport;dossiers:StoredDossier[];tint:(c:string)=>number;link:(id:string)=>Promise<void>}){const [id,setId]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 return <div className="cert-loose"><p><b>{r.projet}</b> <Client name={r.client} tint={tint(r.client)}/> rapport R{r.numero}{r.periode?`, période ${r.periode}`:''} : {jemsStatuses[r.statut].toLowerCase()}</p><div><select aria-label={'Rattacher le rapport R'+r.numero+' de '+r.projet} value={id} onChange={e=>setId(e.target.value)}><option value="">Créer un nouveau dossier</option>{dossiers.map(d=><option key={d.id} value={d.id}>{d.client}, {d.rapport||'sans rapport'}</option>)}</select><button disabled={busy} onClick={async()=>{setBusy(true);setError('');try{await link(id);}catch(e){setError((e as Error).message);setBusy(false);}}}>{id?'Rattacher':'Créer'}</button></div>{error&&<p className="cert-error" role="alert">{error}</p>}</div>;}

function Certifications({baseUrl,isActive,send=fetch}:CertificationsProps){
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[panel,setPanel]=useState<Panel>(null),[q,setQ]=useState(''),[client,setClient]=useState(''),[status,setStatus]=useState<Status|''>(''),[message,setMessage]=useState(''),file=useRef<HTMLInputElement>(null);
 const api=useCallback(async(path:string,method='GET',body?:unknown,version?:number)=>{
  let response:Response;try{response=await send(baseUrl+'/api/v1/certifications'+path,{method,credentials:'same-origin',cache:'no-store',headers:{'X-CDInnov-Request':'1',...(body===undefined?{}:{'Content-Type':'application/json'}),...(version===undefined?{}:{'If-Match':String(version)})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(60000)});}catch{throw new ApiError('Connexion impossible. Vérifiez votre réseau, puis réessayez.',0);}
  const value=await response.json().catch(()=>({}));if(!response.ok)throw new ApiError(value.error||'Une erreur est survenue. Réessayez.',response.status,value.code);return value;},[baseUrl,send]);
 const load=useCallback(async()=>{try{const next=await api('');if(isActive()){setData(next);setError('');}}catch(e){if(isActive())setError((e as Error).message);}},[api,isActive]);
 useEffect(()=>{void load();const seen=()=>{if(document.visibilityState==='visible')void load();};document.addEventListener('visibilitychange',seen);return()=>document.removeEventListener('visibilitychange',seen);},[load]);
 useEffect(()=>{if(!message)return;const t=setTimeout(()=>setMessage(''),6000);return()=>clearTimeout(t);},[message]);
 const clients=useMemo(()=>[...new Set((data?.dossiers||[]).map(d=>d.client))].sort((a,b)=>a.localeCompare(b)),[data]);
 const tint=useCallback((c:string)=>{const i=clients.indexOf(c);return i<0?14:i%14;},[clients]);
 const base=useMemo(()=>(data?.dossiers||[]).filter(d=>(!client||d.client===client)&&(!q||searchable(d).includes(normal(q)))),[data,client,q]);
 const rows=base.filter(d=>!status||d.statut===status).sort((a,b)=>order.indexOf(a.statut)-order.indexOf(b.statut)||(a.echeance||'9').localeCompare(b.echeance||'9')||a.projet.localeCompare(b.projet));
 if(!data)return <div className="certifications">{error?<div className="cert-empty" role="alert"><p>{error}</p><button onClick={()=>void load()}>Réessayer</button></div>:<p className="cert-empty" role="status"><LoaderCircle className="cert-spin" size={22} aria-hidden/>Chargement du suivi…</p>}</div>;
 const mine=data.team.find(m=>m.me)!;
 const done=async(text:string)=>{setPanel(null);setMessage(text);await load();};
 const importFile=async(f:File)=>{try{const r=await api('/import','POST',JSON.parse(await f.text()));await done(`${plural(r.added,'dossier ajouté','dossiers ajoutés')}${r.skipped?`, ${r.skipped} déjà présents`:''}.`);}catch(e){setMessage(e instanceof SyntaxError?'Ce fichier n’est pas un export du suivi.':(e as Error).message);}};
 return <div className="certifications">
  <div className="cert-top"><ul className="cert-team">{data.team.map(m=><li key={m.email}><b>{m.me?'Vous':short(m.email)}</b> {m.connected?m.lastCheckAt?'JEMS contrôlé le '+new Date(m.lastCheckAt).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):'JEMS connecté':'JEMS non connecté'}{m.me&&<button className="link" onClick={()=>setPanel({kind:'account'})}>{m.connected?'Gérer':'Connecter'}</button>}</li>)}</ul>
   <div className="cert-actions"><button className="primary" onClick={()=>setPanel(mine.connected?{kind:'check'}:{kind:'account',then:true})} disabled={!data.dossiers.length}><MonitorCheck size={19} aria-hidden/>Faire le check sur JEMS</button><button onClick={()=>setPanel({kind:'edit',dossier:null})}><Plus size={18} aria-hidden/>Ajouter</button></div></div>
  {!data.dossiers.length?<div className="cert-empty"><p>Aucun dossier pour le moment. Importez le fichier de votre suivi actuel ou ajoutez un premier dossier.</p><button onClick={()=>file.current?.click()}><Upload size={18} aria-hidden/>Importer un fichier</button><input ref={file} type="file" accept="application/json,.json" hidden onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void importFile(f);}}/></div>:<>
  <div className="cert-filters"><label className="cert-search"><Search size={18} aria-hidden/><input type="search" aria-label="Rechercher" placeholder="Projet, client, note…" value={q} onChange={e=>setQ(e.target.value)}/></label><div role="group" aria-label="État" className="cert-chips"><button aria-pressed={!status} onClick={()=>setStatus('')}>Tous {base.length}</button>{order.map(s=>{const Icon=icons[s];return <button key={s} data-status={s} aria-pressed={status===s} onClick={()=>setStatus(status===s?'':s)}><Icon size={16} aria-hidden/>{statuses[s]} {base.filter(d=>d.statut===s).length}</button>;})}</div></div>
  <div role="group" aria-label="Client" className="cert-legend">{clients.map(c=><button key={c} aria-pressed={client===c} onClick={()=>setClient(client===c?'':c)}><Client name={c} tint={tint(c)}/></button>)}{client&&<button className="link" onClick={()=>setClient('')}>Tous les clients</button>}</div>
  <ul className="cert-list">{rows.map(d=><li key={d.id} data-status={d.statut}><div><h3><button onClick={()=>setPanel({kind:'edit',dossier:d})}>{d.projet}{d.rapport&&<span> {d.rapport}</span>}</button></h3><Client name={d.client} tint={tint(d.client)}/></div><div><Path d={d}/><span className="cert-status">{statuses[d.statut]}</span></div><div className="cert-jems">{d.jemsStatut?<><span>JEMS : {jemsStatuses[d.jemsStatut].toLowerCase()}</span><small>vu le {day(d.jemsVuLe)}</small>{jemsGap(d)&&<span className="cert-gap"><AlertTriangle size={15} aria-hidden/>Écart à trancher</span>}</>:<small>JEMS pas encore contrôlé</small>}</div><div className="cert-next">{d.statut==='demande'&&<Due date={d.echeance}/>}<p>{d.prochaineAction}</p></div><ChevronRight size={18} aria-hidden/></li>)}</ul>
  {!rows.length&&<p className="cert-empty">Aucun dossier ne correspond à ces filtres.</p>}</>}
  <div className="cert-toast" role="status" hidden={!message}><Check size={18} aria-hidden/>{message}</div>
  {error&&<p className="cert-error" role="alert">{error}</p>}
  {panel?.kind==='edit'&&<Edit dossier={panel.dossier} clients={clients} tint={tint} close={()=>setPanel(null)} save={async d=>{const {id:_i,version:_v,updatedAt:_a,updatedBy:_b,...body}=d as StoredDossier;panel.dossier?await api('/dossiers/'+panel.dossier.id,'PUT',body,panel.dossier.version):await api('/dossiers','POST',body);await done('Dossier enregistré.');}} remove={async()=>{await api('/dossiers/'+panel.dossier!.id,'DELETE',undefined,panel.dossier!.version);await done('Dossier supprimé.');}}/>}
  {panel?.kind==='account'&&<JemsAccount connected={mine.connected} close={()=>setPanel(null)} connect={async(username,password)=>{await api('/jems/account','PUT',{username,password});await load();setMessage('Compte JEMS connecté.');setPanel(panel.then?{kind:'check'}:null);}} disconnect={async()=>{await api('/jems/account','DELETE');await done('Compte JEMS déconnecté.');}}/>}
  {panel?.kind==='check'&&<JemsCheck data={data} tint={tint} active={isActive} close={()=>{setPanel(null);void load();}} run={async projet=>({projet,...await api('/jems/check','POST',{projet})})} link={async(report,dossierId)=>{await api('/jems/link','POST',{report,dossierId});await load();}}/>}
 </div>;
}
export function mountCertifications(element:HTMLElement,props:CertificationsProps){const root=createRoot(element);root.render(<Certifications {...props}/>);return {dispose:()=>root.unmount()};}
