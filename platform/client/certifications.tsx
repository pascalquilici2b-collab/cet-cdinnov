import React,{useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CalendarClock,Check,ChevronDown,ChevronRight,Ellipsis,Eye,EyeOff,History,LoaderCircle,Lock,MonitorCheck,Plus,RotateCcw,Search,Trash2,Unplug,Upload,UserRound,UsersRound,X} from 'lucide-react';
import {abandoned,candidates,daysTo,matchesSearch,openRequest,ownerOf,reportKey,sameProject,siteOf,sites,statuses,toWrite,typedIn,upcoming,urgency} from '../certifications-domain';
import type {Dossier,JemsReport,Site,Status,StoredDossier} from '../certifications-domain';
import type {Partner} from '../certifications-clients';
import {jemsIcons,jemsLogo,warningIcon} from './jems-brand';
import {ExchangeLine,MailButton,MailRequests,OpenRequest,mailTransport} from './certifications-mails';
import './certifications.css';

export interface CertificationsProps {baseUrl:string;/** Personne connectée : ses filtres sont gardés le temps de l'onglet. */user?:string;isActive:()=>boolean;/** Session CDInnov en cours ; refuse et ouvre la reconnexion si elle a expiré. */getSession?:()=>Promise<string>;/** Photo d'une personne de l'équipe, vide si inconnue. */portrait?:(email:string)=>string;send?:typeof fetch}
interface SiteState {site:Site;connected:boolean;lastCheckAt:string|null}
interface Member {email:string;name:string;me:boolean;sites:SiteState[]}
interface Reset {id:string;at:string;by:string;label:string;dossiers:number}
interface Data {dossiers:StoredDossier[];me:string;team:Member[];/** Dernières réinitialisations, encore restaurables. */resets?:Reset[];/** Partenaires JEMS du suivi : client, à vérifier, ou masqué. */partenaires?:Partner[]}
interface Result {site:Site;projet:string;found:boolean;updated:number;created:number;calendar:boolean;partners:{client:string;reports:number}[];unlinked:JemsReport[];/** Lus, mais ce ne sont pas des clients. */aside?:{owner:string;client:string}[];account:string;notices:string[];busy:string[];error?:string;/** Réponse non reçue : le résultat n'est pas connu. */lost?:boolean}
type Panel={kind:'edit';dossier:StoredDossier|null}|{kind:'accounts'}|{kind:'remove'}|{kind:'restore'}|{kind:'partners'}|{kind:'check';other:boolean;/** Site à connecter : tous ses rapports sont importés ensuite. */only?:Site}|null;
class ApiError extends Error{constructor(message:string,readonly status:number,readonly code?:string){super(message);}}

const order:Status[]=['a_creer','rouvert','brouillon','envoye','controle','certifie'];
/** Une heure complète est ramenée au jour de Paris. */
const day=(v:string)=>!v?'':v.length>10?new Date(v).toLocaleDateString('fr-FR',{timeZone:'Europe/Paris'}):new Date(v+'T12:00:00').toLocaleDateString('fr-FR');
const stamp=(v:string)=>new Date(v).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'});
/** Le programme d'un dossier rattaché, en toutes lettres : jamais une couleur, réservées aux statuts. */
const jemsOf=(d:Dossier)=>{const site=siteOf(d.jemsRef);return site?'JEMS '+sites[site].name:'JEMS';};
/** Dernier relevé JEMS d'un dossier, ligne par ligne. */
function reading(d:StoredDossier,me:string):string[]{if(!d.jemsVuLe)return ['Pas encore relevé sur '+jemsOf(d)];const at=d.jemsVuLe.length>10?' à '+new Date(d.jemsVuLe).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Paris'}):'';
 return [jemsOf(d),...(d.importePar?['Importé par '+(d.importePar===me?'vous':short(d.importePar))]:[]),`Relevé le ${day(d.jemsVuLe)}${at}`,...(d.jemsVuPar?['Par '+(d.jemsVuPar===me?'vous':short(d.jemsVuPar))]:[]),...(d.jemsCompte&&d.jemsCompte!==d.jemsVuPar?['Compte\u00a0: '+d.jemsCompte]:[])];}
const now=()=>new Date().toLocaleDateString('sv-SE');
const left=(v:string)=>Math.round((new Date(v+'T12:00:00').getTime()-new Date(new Date().toLocaleDateString('sv-SE')+'T12:00:00').getTime())/864e5);
const after=(v:string)=>new Date(Date.parse(v+'T12:00:00Z')+864e5).toISOString().slice(0,10);
const plural=(n:number,one:string,many=one+'s')=>n+'\u00a0'+(n>1?many:one);
/** « 27 dossiers complétés, 5 ajoutés, 2 ignorés » : « dossiers » n'est écrit qu'une fois, les zéros sont omis. */
const importTitle=(r:{completed:number;added:number;skipped:number})=>(([[r.completed,'complété'],[r.added,'ajouté'],[r.skipped,'ignoré']] as const).filter(([n])=>n).map(([n,word],i)=>i?plural(n,word):plural(n,'dossier '+word,`dossiers ${word}s`)).join(', ')||'Aucun dossier dans ce fichier')+'.';
const empty=():Dossier=>({projet:'',client:'',rapport:'',certificateur:'',statut:'envoye',transmisLe:'',demandeLe:'',echeance:'',reponduLe:'',certifieLe:'',pointsDemandes:[],prochaineAction:'',note:'',historique:[],numero:'',finPeriode:'',dateLimite:'',jemsRef:'',jemsVuLe:'',jemsVuPar:'',jemsCompte:''});
const short=(email:string)=>email==='vincenti.paulmichel@cdinnov.com'?'Paul-Michel Vincenti':email.split('@')[0].split('.').filter(Boolean).reverse().map(x=>x[0].toUpperCase()+x.slice(1)).join(' ');

/** Tête du consultant qui a fait entrer le dossier dans le suivi ; ses initiales sans photo. */
function Face({email,photo}:{email:string;photo:string}){const [failed,setFailed]=useState(false),name=short(email);return <span className="cert-face" role="img" aria-label={'Importé par '+name}>{photo&&!failed?<img src={photo} alt="" width="34" height="34" loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(true)}/>:name.split(/[\s-]+/).slice(0,2).map(w=>w[0]).join('').toUpperCase()}</span>;}
function Client({name}:{name:string}){return <span className="cert-client">{name}</span>;}
function Due({date}:{date:string}){if(!date)return null;const n=left(date);return <span className={n<=7?'cert-due late':'cert-due'}><CalendarClock size={15} aria-hidden/>{n<0?`Échéance dépassée depuis ${-n}\u00a0j (${day(date)})`:n===0?"Échéance aujourd’hui":`À rendre avant le ${day(date)}`}</span>;}
function Icon({status}:{status:Status}){return <svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor" aria-hidden><path d={jemsIcons[status]}/></svg>;}
function Chip({status}:{status:Status}){return <span className="cert-chip" data-status={status}><Icon status={status}/>{statuses[status]}</span>;}
/** Numéro du rapport partenaire, puis sa période. */
function ReportNumber({d}:{d:Dossier}){const key=reportKey(d.rapport),numero=d.numero||(key?.kind==='R'?String(key.number):''),rest=d.numero&&key?.kind==='R'?'':key?.kind==='R'?d.rapport.replace(/^\s*R[.\s]?\d+\s*/i,''):key?.kind==='P'&&numero?d.rapport.replace(/^\s*P[.\s]?/i,'Période '):d.rapport;return <>{numero&&<span className="cert-num">R.{numero}</span>}{rest&&<span> {rest}</span>}</>;}
const Todo=()=><span className="cert-todo" role="img" tabIndex={0} aria-label="Rapport à compléter" data-tip="Rapport à compléter"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden><path d={warningIcon}/></svg></span>;
/** « + » à côté du statut : la bulle s'ouvre au survol, au clavier ou au doigt, sans ouvrir la fiche. Affichée au-dessus de la page, elle n'est jamais coupée. */
function JemsInfo({d,me}:{d:StoredDossier;me:string}){
 const [open,setOpen]=useState(false),box=useRef<HTMLSpanElement>(null),button=useRef<HTMLButtonElement>(null),bubble=useRef<HTMLSpanElement>(null),timer=useRef<ReturnType<typeof setTimeout>>(undefined),touch=useRef(false),id=useId(),lines=reading(d,me);
 const hover=(on:boolean)=>(e:React.PointerEvent)=>{if(e.pointerType!=='mouse')return;clearTimeout(timer.current);/* Le temps de passer du bouton à la bulle. */if(on)setOpen(true);else timer.current=setTimeout(()=>{if(!button.current?.matches(':focus-visible'))setOpen(false);},140);};
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 useLayoutEffect(()=>{const el=bubble.current;if(!open||!el)return;el.showPopover?.();
  const place=()=>{const r=button.current!.getBoundingClientRect(),{offsetWidth:w,offsetHeight:h}=el,page=document.documentElement,y=r.bottom+8;el.style.left=Math.max(12,Math.min(r.left+r.width/2-w/2,page.clientWidth-w-12))+'px';el.style.top=(y+h>page.clientHeight-12&&r.top-8-h>=12?r.top-8-h:y)+'px';};
  // Au doigt, toucher ailleurs ferme la bulle sans ouvrir la fiche touchée.
  const out=(e:PointerEvent)=>{if(box.current?.contains(e.target as Node))return;setOpen(false);if(e.pointerType==='mouse')return;const swallow=(c:MouseEvent)=>{if((c.target as Element).closest?.('.cert-list')){c.preventDefault();c.stopPropagation();}};document.addEventListener('click',swallow,{capture:true,once:true});setTimeout(()=>document.removeEventListener('click',swallow,true),600);},key=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false);};
  place();window.addEventListener('scroll',place,true);window.addEventListener('resize',place);document.addEventListener('pointerdown',out);document.addEventListener('keydown',key);
  return()=>{window.removeEventListener('scroll',place,true);window.removeEventListener('resize',place);document.removeEventListener('pointerdown',out);document.removeEventListener('keydown',key);};},[open]);
 return <span className="cert-info" ref={box} onPointerEnter={hover(true)} onPointerLeave={hover(false)}><button type="button" ref={button} aria-label={'Relevé JEMS, '+d.projet} aria-describedby={id} aria-expanded={open} onPointerDown={e=>{touch.current=e.pointerType!=='mouse';}} onFocus={e=>{if(e.currentTarget.matches(':focus-visible'))setOpen(true);}} onBlur={()=>setOpen(false)} onClick={e=>{/* La souris a déjà ouvert la bulle en survolant ; le doigt et Entrée l'ouvrent ou la ferment. */const toggle=touch.current||!e.detail;touch.current=false;setOpen(o=>toggle?!o:true);}}><Plus size={13} strokeWidth={2.25} aria-hidden/></button><span id={id} hidden>{lines.join('. ')}</span>
  {open&&<span className="cert-bubble" ref={bubble} popover="manual" role="tooltip">{lines.map((x,i)=>i||lines.length===1?<span key={i}>{x}</span>:<b key={i}>{x}</b>)}</span>}</span>;
}
/** Temps restant avant l'envoi du rapport projet par le chef de file. */
function Limit({d}:{d:Dossier}){const today=now(),level=urgency(d,today);if(!level)return null;const n=daysTo(d.dateLimite,today),what=d.statut==='a_creer'?'À créer':d.statut==='brouillon'?'À compléter':'Certificat attendu';
 return <span className="cert-limit" data-level={level}><CalendarClock size={15} aria-hidden/>{what}, {n<0?`rapport projet dû depuis ${-n}\u00a0j`:n===0?'rapport projet dû aujourd’hui':`rapport projet dans ${n}\u00a0j`} ({day(d.dateLimite)})</span>;}
const Spin=()=><LoaderCircle className="cert-spin" size={18} aria-hidden/>;
/** Après la disparition de l'élément actif, le clavier reprend à l'endroit donné. */
const regain=(to:()=>HTMLElement|null|undefined)=>setTimeout(()=>{if(document.activeElement===document.body)to()?.focus({preventScroll:true});});
const Logo=()=><img className="cert-logo" src={jemsLogo} width="82" height="18" alt="Jems"/>;
/** Bouton de contrôle et ses deux choix de compte. */
/** Menu ouvert sous un bouton : il se ferme au clic à l'extérieur, au clavier ou après un choix, et le clavier revient au bouton. */
function useMenu(){
 const [open,setOpen]=useState(false),box=useRef<HTMLDivElement>(null),back=()=>{setOpen(false);box.current?.querySelector('button')?.focus();};
 useEffect(()=>{if(!open)return;const out=(e:Event)=>{if(!box.current?.contains(e.target as Node))setOpen(false);},key=(e:KeyboardEvent)=>{if(e.key==='Escape')back();};document.addEventListener('pointerdown',out);document.addEventListener('focusin',out);document.addEventListener('keydown',key);return()=>{document.removeEventListener('pointerdown',out);document.removeEventListener('focusin',out);document.removeEventListener('keydown',key);};},[open]);
 return {open,box,toggle:()=>setOpen(o=>!o),pick:(action:()=>void)=>{back();action();}};
}
function CheckButton({me,disabled,choose}:{me:string;disabled:boolean;choose:(other:boolean)=>void}){
 const {open,box,toggle,pick}=useMenu();
 return <div className="cert-check" ref={box}><button className="jems" aria-label="Faire le check sur JEMS" aria-expanded={open} disabled={disabled} onClick={toggle}>Faire le check sur <Logo/><ChevronDown size={17} aria-hidden/></button>
  {open&&<div className="cert-menu"><button onClick={()=>pick(()=>choose(false))}><UserRound size={20} aria-hidden/><span>Compte principal<small>{me}</small></span></button><button onClick={()=>pick(()=>choose(true))}><UsersRound size={20} aria-hidden/><span>Un autre compte<small>Saisir ses identifiants</small></span></button></div>}</div>;
}
function MoreButton({remove,restore}:{/** Absents quand il n'y a rien à supprimer ou à restaurer. */remove?:()=>void;restore?:()=>void}){
 const {open,box,toggle,pick}=useMenu();
 return <div className="cert-more" ref={box}><button className="cert-icon" aria-label="Autres actions" title="Autres actions" aria-expanded={open} onClick={toggle}><Ellipsis size={20} aria-hidden/></button>
  {open&&<div className="cert-menu">{remove&&<button onClick={()=>pick(remove)}><Trash2 size={20} aria-hidden/><span>Supprimer le suivi<small>Tout, ou par projet</small></span></button>}{restore&&<button onClick={()=>pick(restore)}><RotateCcw size={20} aria-hidden/><span>Restaurer<small>Un suivi supprimé</small></span></button>}</div>}</div>;
}
function Dialog({title,children,onClose,busy,wide}:{title:string;children:React.ReactNode;onClose:(outside?:boolean)=>boolean|void;busy?:boolean;wide?:boolean}){
 const ref=useRef<HTMLDialogElement>(null),opened=useRef(0),down=useRef(false);
 // À la fermeture, le clavier revient sur l'élément qui a ouvert le panneau.
 useEffect(()=>{const el=ref.current!,opener=document.activeElement as HTMLElement|null;opened.current=performance.now();if(!el.open)el.showModal();return()=>{el.close();if(opener?.isConnected)opener.focus({preventScroll:true});};},[]);
 // Clavier du téléphone : il recouvre la page sans la réduire, le panneau s'arrête donc au-dessus de lui.
 useEffect(()=>{const view=window.visualViewport,el=ref.current!;if(!view)return;const fit=(e:Event)=>{const covered=view.scale<1.01&&document.documentElement.clientHeight-view.height>120;el.style.height=covered?view.height+'px':'';el.style.marginTop=covered?view.offsetTop+'px':'';el.toggleAttribute('data-keyboard',covered);if(covered&&e.type==='resize'&&el.contains(document.activeElement))document.activeElement!.scrollIntoView({block:'nearest'});};view.addEventListener('resize',fit);view.addEventListener('scroll',fit);return()=>{view.removeEventListener('resize',fit);view.removeEventListener('scroll',fit);};},[]);
 // Le clic doit commencer et finir à l'extérieur : une sélection de texte qui déborde, ou la fin d'un double-clic d'ouverture, ne ferme rien.
 const outside=(e:React.MouseEvent)=>{if(e.target!==ref.current)return false;const r=ref.current.getBoundingClientRect();return e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom;};
 return <dialog ref={ref} onPointerDown={e=>{down.current=outside(e)&&performance.now()-opened.current>400;}} onClick={e=>{const close=down.current&&outside(e);down.current=false;if(close&&!busy)onClose(true);}} className={'certifications cert-dialog'+(wide?' wide':'')} aria-labelledby="cert-dialog-title" onCancel={e=>{/* Le navigateur peut imposer la fermeture : onClose rouvre alors si besoin. */if(!e.nativeEvent.cancelable)return;e.preventDefault();if(!busy)onClose();}} onClose={()=>{if(!ref.current)return;if(busy||onClose()===false){ref.current.dataset.follows='';ref.current.showModal();}}}><header><h2 id="cert-dialog-title">{title}</h2><button type="button" className="cert-icon" aria-label="Fermer" disabled={busy} onClick={()=>onClose()}><X size={20}/></button></header>{children}</dialog>;
}
const Field=({label,wide,children}:{label:string;wide?:boolean;children:React.ReactNode})=><label className={'cert-field'+(wide?' wide':'')}><span>{label}</span>{children}</label>;

const labels={projet:'Projet',client:'Client',rapport:'Rapport (P3 ou R2)',numero:'Numéro du rapport (R.)',statut:'Statut JEMS',finPeriode:'Fin de la période',dateLimite:'Envoi du rapport projet',transmisLe:'Envoyé le',demandeLe:'Demande du pôle reçue le',echeance:'Réponse attendue avant le',reponduLe:'Répondu le',certifieLe:'Certifié le',certificateur:'Certificateur',prochaineAction:'Prochaine action',pointsDemandes:'Points demandés, un par ligne',note:'Note'};
type Form=Record<keyof typeof labels,string>;
const fields=Object.keys(labels) as (keyof Form)[];
const toForm=(d:Dossier):Form=>({...Object.fromEntries(fields.map(k=>[k,d[k]])),pointsDemandes:d.pointsDemandes.join('\n')} as Form);
const readable=(k:keyof Form,v:string)=>!v?'vide':k==='statut'?statuses[v as Status]:/^\d{4}-\d\d-\d\d$/.test(v)?day(v):v;
/** `latest` relit le dossier après la modification d'un collègue ; null s'il a été supprimé. */
function Edit({dossier,clients,save,remove,latest,close}:{dossier:StoredDossier|null;clients:string[];save:(d:Dossier,from:StoredDossier|null)=>Promise<void>;remove:(from:StoredDossier)=>Promise<void>;latest:(id:string)=>Promise<StoredDossier|null>;close:()=>void}){
 const [from,setFrom]=useState(dossier),[d,setD]=useState<Form>(()=>toForm(dossier||empty())),[error,setError]=useState(''),[conflict,setConflict]=useState(false),[merged,setMerged]=useState<{text:string;theirs:string[]}|null>(null),[busy,setBusy]=useState(false),[sure,setSure]=useState<boolean>(),submit=useRef<HTMLButtonElement>(null);
 const saved=toForm(from||empty()),dirty=fields.some(k=>d[k]!==saved[k]),pending=useRef(dirty);pending.current=dirty;
 useEffect(()=>{const warn=(e:BeforeUnloadEvent)=>{if(pending.current){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[]);
 const set=(k:keyof Form)=>(e:React.ChangeEvent<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>)=>setD(x=>({...x,[k]:e.target.value})),bind=(k:keyof Form)=>({name:k,value:d[k],onChange:set(k)});
 const run=async(action:()=>Promise<void>)=>{if(busy)return;setBusy(true);setError('');setConflict(false);try{await action();}catch(e){setError((e as Error).message);setConflict((e as ApiError).code==='conflict');setBusy(false);}};
 const quit=()=>{if(dirty&&!confirm('Fermer sans enregistrer\u00a0? Votre saisie sera perdue.'))return false;close();};
 // Seuls les champs saisis ici remplacent la dernière version ; ce qu'un collègue y avait mis reste affiché.
 const merge=()=>run(async()=>{const next=await latest(from!.id);
  if(!next){setFrom(null);setMerged({text:'Ce dossier a été supprimé par un collègue. L’enregistrer le recrée avec votre saisie.',theirs:[]});setSure(undefined);setBusy(false);return;}
  const theirs=toForm(next),mine=fields.filter(k=>d[k]!==saved[k]);
  setD({...theirs,...Object.fromEntries(mine.map(k=>[k,d[k]]))});setFrom(next);setSure(undefined);setMerged({text:'Dernière version chargée. Votre saisie est gardée, enregistrez-la après vérification.',theirs:mine.filter(k=>theirs[k]!==saved[k]&&theirs[k]!==d[k]).map(k=>`${labels[k]}\u00a0: ${readable(k,theirs[k])}`)});setBusy(false);});
 const date=(k:'transmisLe'|'demandeLe'|'echeance'|'reponduLe'|'certifieLe'|'finPeriode'|'dateLimite')=><Field label={labels[k]}><input type="date" {...bind(k)}/></Field>;
 return <Dialog title={dossier?dossier.projet:'Nouveau dossier'} onClose={quit} busy={busy}><form className="cert-form" autoComplete="off" onSubmit={e=>{e.preventDefault();if(!conflict)void run(()=>save({...(from||dossier||empty()),...d,statut:d.statut as Status,pointsDemandes:d.pointsDemandes.split('\n')},from));}}>
  <div className="cert-body cert-scroll">{from&&<p><Client name={from.client}/> <ReportNumber d={from}/></p>}{from&&<OpenRequest dossier={from}/>}
  {from&&<div className="cert-note"><MonitorCheck size={20} aria-hidden/><div><Chip status={from.statut}/><p>{from.jemsVuLe?`Relevé sur ${jemsOf(from)} le ${day(from.jemsVuLe)}${from.jemsVuPar?' par '+short(from.jemsVuPar):''}${from.jemsCompte?', avec le compte '+from.jemsCompte:''}.`:`Pas encore relevé sur ${jemsOf(from)}.`}</p></div></div>}
  <div className="cert-grid"><Field label={labels.projet}><input required spellCheck={false} maxLength={120} {...bind('projet')}/></Field><Field label={labels.client}><input required maxLength={200} list="cert-clients" {...bind('client')}/></Field><datalist id="cert-clients">{clients.map(c=><option key={c} value={c}/>)}</datalist>
  <Field label={labels.rapport}><input spellCheck={false} maxLength={80} {...bind('rapport')}/></Field><Field label={labels.numero}><input inputMode="numeric" pattern="[0-9]*" title="Le numéro seul, par exemple 3" maxLength={3} {...bind('numero')}/></Field><Field label={labels.statut}><select {...bind('statut')}>{order.map(s=><option key={s} value={s}>{statuses[s]}</option>)}</select></Field>
  {date('finPeriode')}{date('dateLimite')}{date('transmisLe')}{date('demandeLe')}{date('echeance')}{date('reponduLe')}{date('certifieLe')}<Field label={labels.certificateur}><input maxLength={200} {...bind('certificateur')}/></Field>
  <Field label={labels.prochaineAction} wide><textarea rows={2} maxLength={2000} {...bind('prochaineAction')}/></Field><Field label={labels.pointsDemandes} wide><textarea rows={4} {...bind('pointsDemandes')}/></Field><Field label={labels.note} wide><textarea rows={3} maxLength={5000} {...bind('note')}/></Field></div>
  {from&&!!from.historique.length&&<section><h3><History size={17} aria-hidden/>Échanges</h3><ul className="cert-log">{[...from.historique].sort((a,b)=>(b.date+(b.heure||'')).localeCompare(a.date+(a.heure||''))).map((e,i)=><ExchangeLine key={i} e={e}/>)}</ul></section>}</div>
  <div className="cert-bar"><div className="cert-bar-notes">
  {merged&&<div className="cert-note" role="status"><Check size={20} aria-hidden/><div><p>{merged.text}</p>{!!merged.theirs.length&&<><p>Votre collègue avait mis&nbsp;:</p><ul className="cert-plain cert-theirs">{merged.theirs.map(x=><li key={x}>{x}</li>)}</ul></>}</div></div>}
  {error&&<p className="cert-error" role="alert">{conflict?'Ce dossier vient d’être modifié par un collègue. Votre saisie n’est pas perdue.':error}</p>}
  {conflict&&<button type="button" aria-disabled={busy} onClick={()=>void merge().then(()=>regain(()=>submit.current))}>Charger la dernière version et garder ma saisie</button>}</div>
  <footer><button className="primary" ref={submit} aria-disabled={busy||conflict}>{busy&&<Spin/>}{busy?'Enregistrement…':'Enregistrer'}</button>{from&&(/* Deux boutons distincts, et le second clic d'un double-clic ignoré : la suppression demande toujours deux gestes. */sure?<span className="cert-sure" key="sure"><button type="button" className="danger" aria-disabled={busy||conflict} onClick={e=>{if(e.detail<2&&!conflict)void run(()=>remove(from));}}>Confirmer la suppression</button><button type="button" className="quiet" autoFocus disabled={busy} onClick={e=>{if(e.detail<2)setSure(false);}}>Annuler</button></span>:<button key="ask" type="button" className="quiet" autoFocus={sure===false} disabled={busy} onClick={()=>setSure(true)}><Trash2 size={17} aria-hidden/>Supprimer</button>)}</footer></div></form></Dialog>;
}

const siteNames=Object.keys(sites) as Site[],siteName=(site:Site)=>'JEMS '+sites[site].name,choiceKey='cdi-certifications-sites';
/** Derniers sites cochés ; les deux au premier usage. */
const lastChoice=():Site[]=>{try{const v=JSON.parse(localStorage.getItem(choiceKey)||'null');if(Array.isArray(v)){const known=siteNames.filter(s=>v.includes(s));if(known.length)return known;}}catch{/* illisible */}return siteNames;};
/** Le serveur ne nomme pas toujours le site : l'écran le fait, sauf pour la session CDInnov et le réseau. */
const sited=(e:unknown,site:Site)=>{const {message,status}=e as ApiError;return !status||status===401||message.includes(siteName(site))?message:/JEMS/.test(message)?message.replace('JEMS',siteName(site)):`${siteName(site)}\u00a0: ${message}`;};

function SitePick({picked,change,disabled}:{picked:Site[];change:(next:Site[])=>void;disabled?:boolean}){
 return <fieldset className="cert-sites" disabled={disabled}><legend>Sites JEMS</legend>{siteNames.map(s=><label key={s}><input type="checkbox" checked={picked.includes(s)} onChange={e=>change(siteNames.filter(x=>x===s?e.target.checked:picked.includes(x)))}/>{siteName(s)}</label>)}</fieldset>;
}
/** Mot de passe envoyé exactement comme saisi, avec un bouton pour le relire : une faute de frappe est une cause fréquente de refus. */
function Secret({name,label,busy,invalid}:{name:string;label:string;busy:boolean;invalid:boolean}){
 const [shown,setShown]=useState(false),id='cert-'+name;
 // Remasqué dès l'envoi.
 useEffect(()=>{if(busy)setShown(false);},[busy]);
 // JEMS et CDInnov partagent le même site et souvent la même adresse. Vérifié dans Chromium : « new-password » propose de remplacer le mot de passe CDInnov,
 // et un identifiant « JEMS … » distinct préremplit ensuite la connexion CDInnov avec le mot de passe JEMS. « one-time-code » n'enregistre et ne remplace rien.
 return <div className="cert-field wide"><label htmlFor={id}>{label}</label><div className="cert-secret"><input id={id} name={name} data-secret="" required type={shown?'text':'password'} autoComplete="one-time-code" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-describedby={invalid?'cert-login-error':undefined} maxLength={500}/><button type="button" className="cert-icon" aria-label={shown?'Masquer le mot de passe':'Afficher le mot de passe'} onMouseDown={e=>e.preventDefault()} onClick={()=>setShown(v=>!v)}>{shown?<EyeOff size={19} aria-hidden/>:<Eye size={19} aria-hidden/>}</button></div></div>;
}
interface Credentials {username:string;password:string}
/** Identifiants des sites à connecter. Un seul essai par site et par envoi : JEMS bloque un compte après plusieurs échecs. */
function Connect({need,errors,email,known,once,busy,primary,submit}:{need:Site[];errors:string[];/** Adresse proposée pour chaque site. */email:(site:Site)=>string;known?:string[];/** Identifiants non enregistrés. */once?:boolean;busy:boolean;primary:boolean;submit:(credentials:Record<Site,Credentials>)=>Promise<void>}){
 const [same,setSame]=useState(true),[emails,setEmails]=useState(()=>Object.fromEntries(siteNames.map(s=>[s,email(s)])) as Record<Site,string>),form=useRef<HTMLFormElement>(null),one=need.length>1&&same,sent=useRef(false);
 // Refus : seuls les sites restants sont redemandés, avec l'adresse déjà saisie.
 useEffect(()=>{if(sent.current&&!busy){const left=form.current!.querySelectorAll<HTMLInputElement>('[data-secret]');left.forEach(i=>{i.value='';});left[0]?.focus();}sent.current=busy;},[busy]);
 const fields=(of:Site[],name:string,suffix:string)=><React.Fragment key={suffix}><Field label={'Adresse e-mail '+name} wide><input name={'jems-compte'+suffix} required type="email" autoComplete="off" spellCheck={false} maxLength={254} list={known&&'cert-accounts'} aria-describedby={errors.length?'cert-login-error':undefined} value={emails[of[0]]} onChange={e=>setEmails(x=>({...x,...Object.fromEntries(of.map(s=>[s,e.target.value]))}))}/></Field><Secret name={'jems-mot-de-passe'+suffix} label={'Mot de passe '+name} busy={busy} invalid={!!errors.length}/></React.Fragment>;
 return <form className="cert-connect" ref={form} onSubmit={e=>{e.preventDefault();if(busy)return;const data=new FormData(e.currentTarget),all=Object.fromEntries(need.map(s=>[s,{username:emails[one?need[0]:s].trim(),password:String(data.get('jems-mot-de-passe'+(one?'':'-'+s))||'')}])) as Record<Site,Credentials>;
   setEmails(x=>({...x,...Object.fromEntries(need.map(s=>[s,all[s].username]))}));void submit(all);}}>
  <span className="cert-brand"><img src={jemsLogo} width="164" height="36" alt="Jems"/></span>
  <div className="cert-grid">{known&&<datalist id="cert-accounts">{known.map(k=><option key={k} value={k}/>)}</datalist>}
   {one?fields(need,'JEMS',''):need.map(s=>fields([s],siteName(s),'-'+s))}
   {need.length>1&&<label className="cert-same"><input type="checkbox" checked={same} onChange={e=>setSame(e.target.checked)}/>Mêmes identifiants pour les deux</label>}</div>
  {!!errors.length&&<div className="cert-error" id="cert-login-error" role="alert">{[...new Set(errors)].map(x=><p key={x}>{x}</p>)}</div>}
  <div className="cert-note"><Lock size={20} aria-hidden/><p>{once?'Ces identifiants servent à ce contrôle seulement. Le mot de passe n’est pas enregistré.':'À faire une seule fois par site. Tous vos rapports sont ensuite importés et visibles par toute l’équipe. Vos accès sont chiffrés sur le serveur CDInnov et personne d’autre ne peut s’en servir.'} L’application lit les rapports, elle ne modifie rien sur JEMS.</p></div>
  <div><button className={primary?'primary':undefined} aria-disabled={busy}>{busy&&<Spin/>}{busy?'Connexion à JEMS…':'Connexion'}</button></div></form>;
}
/** Premier champ vide. Au doigt, le clavier de l'écran ne s'ouvre pas tout seul. */
const readyToType=(area:HTMLElement|null)=>{if(matchMedia('(pointer:fine)').matches)[...area?.querySelectorAll<HTMLInputElement>('.cert-connect input:not([type=checkbox])')||[]].find(i=>!i.value)?.focus();};

/** Comptes JEMS de la personne connectée, site par site. */
function Accounts({state,connect,disconnect,refresh,close}:{refresh:()=>Promise<void>;state:SiteState[];connect:(site:Site)=>void;disconnect:(site:Site)=>Promise<void>;close:()=>void}){
 const [error,setError]=useState(''),[busy,setBusy]=useState<Site|''>(''),area=useRef<HTMLDivElement>(null);
 const leave=async(site:Site)=>{if(busy)return;setBusy(site);setError('');let failed='';try{await disconnect(site);}catch(e){failed=sited(e,site);}await refresh();setError(failed);setBusy('');};
 useEffect(()=>{if(!busy)regain(()=>area.current);},[busy]);
 return <Dialog title="Mes comptes JEMS" onClose={close} busy={!!busy}><div className="cert-body" ref={area} tabIndex={-1}>
  <ul className="cert-accounts" aria-live="polite">{state.map(s=><li key={s.site}><div><b>{siteName(s.site)}</b><small>{!s.connected?'Non connecté':s.lastCheckAt?'Connecté, contrôlé le '+stamp(s.lastCheckAt):'Connecté, pas encore contrôlé'}</small></div>{s.connected?<button className="quiet" aria-label={'Déconnecter '+siteName(s.site)} aria-disabled={!!busy} onClick={()=>void leave(s.site)}>{busy===s.site?<Spin/>:<Unplug size={17} aria-hidden/>}Déconnecter</button>:<button aria-label={'Connecter '+siteName(s.site)} aria-disabled={!!busy} onClick={()=>{if(!busy)connect(s.site);}}>Connecter</button>}</li>)}</ul>
  <p className="muted">Ces connexions ne sont visibles que de vous. Déconnecter un compte ne retire aucun rapport du suivi.</p>
  {error&&<p className="cert-error" role="alert">{error}</p>}
 </div></Dialog>;
}

interface Project {projet:string;followed:boolean}
/** needs : mot de passe à saisir ; down : lecture impossible, à relancer à la main. */
interface Access {state:'needs'|'loading'|'ready'|'down';token?:string;projects?:Project[];error?:string;/** Première lecture : tout cocher, aussi après un nouvel essai. */everything?:boolean}
interface Target {site:Site;projet:string}
const at=(t:Target)=>`${t.projet} (${sites[t.site].name})`,keyOf=(t:Target)=>t.site+'/'+t.projet;
function JemsCheck({data,choose,other,only,known,connect,refresh,projects,run,link,close,active}:{refresh:()=>Promise<void>;choose:(choix:{owner:string;suivi:boolean}[])=>Promise<void>;data:Data;other:boolean;only?:Site;known:string[];/** Renvoie le jeton d'un autre compte. */connect:(site:Site,credentials:Credentials)=>Promise<string|undefined>;projects:(site:Site,token?:string)=>Promise<{projects:{projet:string}[];account:string}>;run:(t:Target,token:string|undefined,step:(text:string)=>void)=>Promise<Result>;link:(r:JemsReport,id:string,account:string)=>Promise<void>;close:()=>void;active:()=>boolean}){
 const connected=(s:Site)=>!other&&!!data.team.find(m=>m.me)!.sites.find(x=>x.site===s)?.connected;
 const [picked,setPicked]=useState<Site[]>(()=>only?[only]:lastChoice()),[access,setAccess]=useState<Partial<Record<Site,Access>>>({}),[accounts,setAccounts]=useState<Partial<Record<Site,string>>>({}),[connecting,setConnecting]=useState(false),[chosen,setChosen]=useState(new Set<string>()),[results,setResults]=useState<Result[]|null>(null),[plan,setPlan]=useState<Target[]>([]),[current,setCurrent]=useState<Target|null>(null),[step,setStep]=useState(''),[error,setError]=useState(''),[blocked,setBlocked]=useState<{site:Site;text:string;login:boolean}[]>([]),[adding,setAdding]=useState(false),[ignored,setIgnored]=useState(new Set<string>()),[linked,setLinked]=useState<Record<string,string>>({}),stop=useRef(false),[stopping,setStopping]=useState(false),area=useRef<HTMLDivElement>(null),body=useRef<HTMLDivElement>(null),alive=useRef(true),running=useRef(false),wantedSites=useRef(picked),/** Projets des sites connectés à l'instant. */lists=useRef<Partial<Record<Site,Project[]>>>({});
 wantedSites.current=picked;useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const of=(s:Site):Access=>access[s]||{state:connected(s)?'loading':'needs'},put=(s:Site,a:Access)=>setAccess(x=>({...x,[s]:a}));
 const read=async(site:Site,token?:string,everything=false)=>{put(site,{state:'loading',token,everything});try{
   const answer=await projects(site,token),list=answer.projects.filter((p,i,l)=>l.findIndex(x=>sameProject(x.projet,p.projet))===i).map(({projet})=>({projet,followed:data.dossiers.some(d=>sameProject(d.projet,projet)&&(siteOf(d.jemsRef)||site)===site)})).sort((a,b)=>Number(b.followed)-Number(a.followed)||a.projet.localeCompare(b.projet));
   setAccounts(x=>({...x,[site]:answer.account}));put(site,{state:'ready',token,projects:list});if(everything)lists.current[site]=list;setChosen(c=>new Set([...c,...list.filter(p=>p.followed||everything).map(p=>keyOf({site,projet:p.projet}))]));
  }catch(e){const login=(e as ApiError).code==='jems_login';delete lists.current[site];put(site,{state:login?'needs':'down',token:login?undefined:token,everything,error:sited(e,site)});}};
 // Un site coché et déjà connecté est lu une seule fois ; un échec n'est jamais relancé tout seul.
 useEffect(()=>{for(const s of picked)if(!access[s]&&connected(s))void read(s);},[picked]);
 useEffect(()=>readyToType(body.current),[]);
 useEffect(()=>{if(!connecting)regain(()=>body.current);},[connecting]);
 // Le bouton utilisé disparaît au début et à la fin du contrôle : le clavier passe sur l'avancement.
 useEffect(()=>{if(results)regain(()=>area.current);},[!!results,!!current]);
 const pick=(next:Site[])=>{setPicked(next);if(next.length&&!only)try{localStorage.setItem(choiceKey,JSON.stringify(next));}catch{/* choix non gardé */}};
 const need=picked.filter(s=>of(s).state==='needs'),open=picked.filter(s=>of(s).state==='ready'),list=(s:Site)=>of(s).projects||[],has=(s:Site,projet:string)=>list(s).some(p=>sameProject(p.projet,projet));
 const signIn=async(all:Record<Site,Credentials>)=>{setConnecting(true);
  const answers=await Promise.all(need.map(site=>connect(site,all[site]).then(token=>({site,token,error:''}),e=>({site,token:undefined,error:sited(e,site)}))));
  // Première lecture de cette personne sur un site : tous ses projets sont cochés. Connexion demandée depuis la pastille : ils sont importés sans autre étape.
  const reads:Promise<void>[]=[],first=(site:Site)=>!other&&!plan.length&&(!!only||!data.dossiers.some(d=>d.jemsVuPar===data.me&&siteOf(d.jemsRef)===site));
  for(const a of answers)if(a.error)put(a.site,{state:'needs',error:a.error});else{setAccounts(x=>({...x,[a.site]:all[a.site].username}));reads.push(read(a.site,a.token,first(a.site)));}
  setConnecting(false);void refresh();if(!only||plan.length)return;await Promise.all(reads);
  const sitesNow=wantedSites.current;if(!alive.current||!sitesNow.length||!sitesNow.every(s=>lists.current[s]))return;
  const targets=sitesNow.flatMap(site=>lists.current[site]!.map(p=>({site,projet:p.projet})));if(targets.length)void start(targets);};
 // Une seule adresse le plus souvent ; sinon, celle de chaque site.
 const shownFor=results?siteNames.filter(s=>plan.some(t=>t.site===s)):open,distinct=new Set(shownFor.map(s=>accounts[s])),who=distinct.size>1?shownFor.map(s=>`${accounts[s]} (${sites[s].name})`):[...distinct].filter(Boolean);
 const next=()=>regain(()=>area.current?.closest('dialog')?.querySelector<HTMLElement>('.cert-loose button,footer .primary'));
 /** Projets cochés, puis liste figée pendant le contrôle : un site qui se déconnecte n'en retire pas. */
 const todo:Target[]=results?plan:open.flatMap(site=>list(site).map(p=>({site,projet:p.projet}))).filter(t=>chosen.has(keyOf(t)));
 // Un dossier lié à un site non lu n'est pas annoncé absent.
 const absent=open.length?[...new Set(data.dossiers.filter(d=>{const s=siteOf(d.jemsRef);return s?open.includes(s)&&!has(s,d.projet):!open.some(x=>has(x,d.projet));}).map(d=>d.projet))].sort():[];
 const start=async(todo:Target[])=>{if(running.current)return;running.current=true;stop.current=false;setStopping(false);setError('');setBlocked([]);const done:Result[]=[],closed=new Set<Site>(),streak:Partial<Record<Site,number>>={};setPlan(todo);setResults([]);
  for(const t of todo){if(stop.current||!alive.current||!active())break;if(closed.has(t.site))continue;setCurrent(t);setStep('');
   try{done.push(await run(t,of(t.site).token,setStep));streak[t.site]=0;}
   catch(e){const failure=e as ApiError,text=sited(e,t.site),login=failure.code==='jems_login';done.push({...t,found:false,updated:0,created:0,calendar:true,partners:[],unlinked:[],account:'',notices:[],busy:[],error:text,lost:!failure.status});
    if([401,403,503].includes(failure.status)){setResults([...done]);setError('Contrôle interrompu. '+text);break;}
    // Connexion refusée, ou deux échecs de suite : la suite de ce site attend, l'autre site continue.
    streak[t.site]=(streak[t.site]||0)+1;if(login||streak[t.site]!>1){closed.add(t.site);setBlocked(b=>[...b,{site:t.site,text,login}]);if(login)put(t.site,{state:'needs',error:text});}}
   setResults([...done]);}
  running.current=false;setCurrent(null);};
 const all=results||[],used=siteNames.filter(s=>plan.some(t=>t.site===s)),loose=all.flatMap(r=>r.unlinked.map(report=>({report,account:r.account}))),blind=all.filter(r=>r.found&&!r.calendar).map(at),notices=all.flatMap(r=>r.notices.map(n=>at(r)+'\u00a0: '+n)),busy=all.flatMap(r=>r.busy),failed=all.filter(r=>r.error&&!r.lost).map(at),lost=all.filter(r=>r.lost).map(at),waiting=results?todo.filter(t=>!all.some(r=>keyOf(r)===keyOf(t))).map(at):[];
 // Choix manuel : ces partenaires entreront dans le suivi au prochain contrôle du projet.
 const follow=async(r:Result)=>{setError('');try{await choose(r.aside!.map(p=>({owner:p.owner,suivi:true})));setIgnored(s=>new Set(s).add(keyOf(r)));}catch(e){setError((e as Error).message);}};
 const remove=(ref:string)=>setResults(r=>r&&r.map(x=>({...x,unlinked:x.unlinked.filter(u=>u.ref!==ref)})));
 // Un dossier déjà rattaché entre-temps, ou choisi pour deux rapports, ne doit pas être écrasé : le serveur refuse aussi.
 const options=(r:JemsReport)=>candidates(r,data.dossiers),target=(r:JemsReport)=>options(r).some(d=>d.id===linked[r.ref])?linked[r.ref]:'';
 const addAll=async()=>{if(adding)return;setAdding(true);setError('');try{for(const l of loose){await link(l.report,target(l.report),l.account);remove(l.report.ref);}}catch(e){setError((e as Error).message);}setAdding(false);next();};
 const total=(s:Site)=>{const mine=all.filter(r=>r.site===s),updated=mine.reduce((n,r)=>n+r.updated,0),created=mine.reduce((n,r)=>n+r.created,0);return `${siteName(s)}\u00a0: ${plural(mine.filter(r=>!r.error).length,'projet contrôlé','projets contrôlés')}, ${plural(updated,'dossier mis à jour','dossiers mis à jour')}${created?`, ${plural(created,'rapport ajouté','rapports ajoutés')}`:''}.`;};
 const section=(site:Site)=>{const a=of(site),rows=list(site),mine=todo.filter(t=>t.site===site).length,tick=(names:string[],on:boolean)=>setChosen(c=>{const n=new Set(c);for(const projet of names)n[on?'add':'delete'](keyOf({site,projet}));return n;});
  return <section key={site} aria-label={siteName(site)}><h3>{siteName(site)}</h3>{a.state==='down'?<><p className="cert-error" role="alert">{a.error}</p><p><button onClick={()=>void read(site,a.token,a.everything).then(()=>regain(()=>body.current))}>Réessayer</button></p></>
   :a.state==='loading'?<p role="status" className="cert-wait"><LoaderCircle className="cert-spin" size={20} aria-hidden/>Lecture des projets de {siteName(site)}…</p>
   :!rows.length?<p>Ce compte n’a accès à aucun projet sur {siteName(site)}.</p>
   :<><label className="cert-all"><input type="checkbox" checked={mine===rows.length} ref={el=>{if(el)el.indeterminate=mine>0&&mine<rows.length;}} onChange={e=>tick(rows.map(p=>p.projet),e.target.checked)}/><span>Tout sélectionner<span className="cert-sr"> sur {siteName(site)}</span></span></label>
    <ul className="cert-projects">{rows.map(({projet,followed})=><li key={projet}><label><input type="checkbox" checked={chosen.has(keyOf({site,projet}))} onChange={e=>tick([projet],e.target.checked)}/><b>{projet}</b><span>{followed?[...new Set(data.dossiers.filter(d=>sameProject(d.projet,projet)&&(siteOf(d.jemsRef)||site)===site).map(d=>d.client))].map(c=><Client key={c} name={c}/>):<small>Pas encore suivi</small>}</span></label></li>)}</ul></>}</section>;};
 return <Dialog title={only?'Importer mes rapports JEMS':'Faire le check sur JEMS'} onClose={outside=>{if(outside&&loose.length&&!confirm(`Fermer\u00a0? ${plural(loose.length,'rapport')} ${loose.length>1?'restent':'reste'} à ajouter ou à rattacher.`))return false;close();}} busy={!!current||adding||connecting} wide><div className="cert-form"><div className="cert-body cert-scroll" ref={body} tabIndex={-1}>{!!who.length&&<p className="muted">{who.length>1?'Comptes utilisés':'Compte utilisé'}&nbsp;: <b>{who.join(', ')}</b></p>}
  {!results?<><SitePick picked={picked} change={pick} disabled={connecting}/>
   {!picked.length&&<p>Cochez au moins un site.</p>}
   {!!need.length&&<Connect need={need} errors={need.flatMap(s=>of(s).error||[])} email={s=>accounts[s]||(other?'':data.me)} known={other?known:undefined} once={other} busy={connecting} primary={!open.length} submit={signIn}/>}
   {picked.filter(s=>!need.includes(s)).map(section)}
   {!!absent.length&&<p className="muted">Pas sur ce compte&nbsp;: {absent.join(', ')}.</p>}</>
  :<><div role="status" ref={area} tabIndex={-1}><progress max={todo.length} value={all.length} aria-label="Avancement"/>{current?<p>{`Lecture de ${current.projet} sur ${siteName(current.site)}\u00a0: ${all.length+1} sur ${todo.length}${step?', '+step:''}`}</p>:used.map(s=><p key={s}>{total(s)}</p>)}</div>
   {!current&&blocked.map(b=><div key={b.site} className="cert-stopped"><p className="cert-error" role="alert">Contrôle interrompu sur {siteName(b.site)}. {b.text}</p>{b.login&&<button onClick={()=>{setResults(null);setTimeout(()=>readyToType(body.current));}}>Se reconnecter à {siteName(b.site)}</button>}</div>)}
   {!!failed.length&&!current&&<p className="cert-error" role="alert">Non contrôlé, aucun de ses dossiers n’a changé&nbsp;: {failed.join(', ')}.</p>}
   {!!lost.length&&!current&&<p className="cert-error" role="alert">Réponse non reçue pour {lost.join(', ')}. Relancez le contrôle de ces projets.</p>}
   {!!waiting.length&&!current&&<p className="muted">Pas encore contrôlé&nbsp;: {waiting.join(', ')}.</p>}
   {!!busy.length&&!current&&<p className="muted">Modifié par un collègue pendant le contrôle et laissé tel quel&nbsp;: {busy.join('\u00a0; ')}. Relancez le contrôle.</p>}
   {!!notices.length&&!current&&<ul className="cert-plain muted">{notices.map(n=><li key={n}>{n}</li>)}</ul>}
   {!!blind.length&&!current&&<p className="muted">Calendrier des rapports vide ou non accessible avec ce compte&nbsp;: {blind.join(', ')}.</p>}
   {error&&<p className="cert-error" role="alert">{error}</p>}
   {!!loose.length&&!current&&<section><div className="cert-loose-head"><h3>{plural(loose.length,'rapport')} à ajouter ou à rattacher</h3>{loose.length>1&&<button aria-disabled={adding} onClick={()=>void addAll()}>{adding&&<Spin/>}{adding?'Ajout…':'Tout valider'}</button>}</div>{loose.map(l=><Loose key={l.report.ref} locked={adding} report={l.report} dossiers={options(l.report)} id={target(l.report)} setId={id=>setLinked(p=>({...p,[l.report.ref]:id}))} link={async id=>{await link(l.report,id,l.account);remove(l.report.ref);next();}}/>)}</section>}
   {all.filter(r=>r.aside?.length).map(r=><p key={'aside'+keyOf(r)} className="muted">{at(r)}&nbsp;: {plural(r.aside!.length,'partenaire laissé','partenaires laissés')} de côté, absent{r.aside!.length>1?'s':''} de vos clients et de vos affaires ({listed(r.aside!.map(p=>p.client))}). {ignored.has(keyOf(r))?'Ils entreront dans le suivi au prochain check de ce projet.':<button className="link" onClick={()=>void follow(r)}>Les suivre quand même</button>}</p>)}
   <section><h3>Partenaires lus</h3><ul className="cert-plain">{all.map(r=><li key={keyOf(r)}><b>{r.projet}</b> <small className="muted">{sites[r.site].name}</small> {r.error?<span className="cert-error">non contrôlé{blocked.some(b=>b.site===r.site)?'':'. '+r.error}</span>:r.found?r.partners.length?r.partners.map(x=><React.Fragment key={x.client}><Client name={x.client}/> <small>{plural(x.reports,'rapport')}</small> </React.Fragment>):'aucun rapport partenaire ouvert à ce compte':'introuvable avec ce compte'}</li>)}</ul></section></>}
 </div>{(results||open.length>0)&&<div className="cert-bar"><footer>{!results?<button className="primary" disabled={!todo.length||connecting} onClick={()=>void start(todo)}><MonitorCheck size={18} aria-hidden/>Contrôler {plural(todo.length,'projet')}</button>:current?<button key="stop" aria-disabled={stopping} onClick={()=>{stop.current=true;setStopping(true);}}>{stopping&&<Spin/>}{stopping?'Arrêt après ce projet…':'Arrêter après ce projet'}</button>:<button key="end" className="primary" disabled={adding} onClick={close}>Terminer</button>}</footer></div>}</div></Dialog>;
}
function Loose({report:r,dossiers,link,id,setId,locked}:{locked:boolean;id:string;setId:(id:string)=>void;report:JemsReport;dossiers:StoredDossier[];link:(id:string)=>Promise<void>}){const [busy,setBusy]=useState(false),[error,setError]=useState('');
 return <div className="cert-loose"><p><b>{r.projet}</b> <span className="cert-num">R.{r.numero}</span>{r.periode?`, période ${r.periode}`:''} <Client name={r.client}/> <small className="muted">{sites[siteOf(r.ref)!].name}</small> <Chip status={r.statut}/></p><div><select aria-label={'Rattacher le rapport R.'+r.numero+' de '+r.projet} value={id} disabled={busy||locked} onChange={e=>setId(e.target.value)}><option value="">Nouveau dossier</option>{dossiers.map(d=><option key={d.id} value={d.id}>{d.client}, {d.rapport||'sans rapport'}</option>)}</select><button aria-disabled={busy||locked} onClick={async()=>{if(busy||locked)return;setBusy(true);setError('');try{await link(id);}catch(e){setError((e as Error).message);setBusy(false);}}}>{busy&&<Spin/>}{id?'Rattacher':'Ajouter'}</button></div>{error&&<p className="cert-error" role="alert">{error}</p>}</div>;}

const maskedIn=(data:Data|null)=>new Set((data?.partenaires||[]).filter(p=>p.etat==='masque').map(p=>p.owner));
const listed=(names:string[])=>names.length<4?names.join(', '):names.slice(0,3).join(', ')+` et ${names.length-3} autres`;
/** Qui suit-on ? Les partenaires des projets dont l'équipe est chef de file ne sont pas tous des clients. */
function PartnersDialog({data,close,choose}:{data:Data;close:()=>void;choose:(owner:string,suivi:boolean)=>Promise<void>}){
 const [busy,setBusy]=useState(''),[error,setError]=useState(''),all=data.partenaires||[],body=useRef<HTMLDivElement>(null);
 const pick=async(p:Partner,suivi:boolean)=>{if(busy)return;setBusy(p.owner+suivi);setError('');try{await choose(p.owner,suivi);}catch(e){setError((e as Error).message);}setBusy('');regain(()=>body.current);};
 const button=(p:Partner,suivi:boolean,text:string)=><button type="button" aria-label={`${text} ${p.client}, ${p.projet}`} aria-disabled={!!busy} onClick={()=>void pick(p,suivi)}>{busy===p.owner+suivi&&<Spin/>}{text}</button>;
 const rows=(list:Partner[],actions:(p:Partner)=>React.ReactNode)=>[...new Set(list.map(p=>p.projet))].sort((a,b)=>a.localeCompare(b)).map(projet=><section key={projet} className="cert-partners"><h4>{projet}</h4><ul className="cert-plain">{list.filter(p=>p.projet===projet).sort((a,b)=>a.client.localeCompare(b.client)).map(p=><li key={p.owner}><span><Client name={p.client}/> <small className="muted">{plural(data.dossiers.filter(d=>d.jemsRef.startsWith(p.owner)).length,'rapport')}</small></span><span>{actions(p)}</span></li>)}</ul></section>);
 const ask=all.filter(p=>p.etat==='verifier'),masked=all.filter(p=>p.etat==='masque'),kept=all.filter(p=>p.etat==='suivi');
 return <Dialog title="Partenaires suivis" busy={!!busy} onClose={close}><div className="cert-body" ref={body} tabIndex={-1}>
  <p className="muted">Chef de file, vous voyez sur JEMS les rapports de tous les partenaires. Seuls vos clients sont gardés ici, d’après votre base clients, vos codes d’affaires et vos factures. Vos choix valent pour toute l’équipe.</p>
  {error&&<p className="cert-error" role="alert">{error}</p>}
  {!!ask.length&&<section><h3>À vérifier</h3><p className="muted">Présents dans votre base clients ou dans vos notes, mais aucune affaire à leur nom ne cite ce projet.</p>{rows(ask,p=><>{button(p,true,'Suivre')}{button(p,false,'Masquer')}</>)}</section>}
  {!!masked.length&&<section><h3>Masqués</h3>{rows(masked,p=>button(p,true,'Suivre'))}</section>}
  {!!kept.length&&<details><summary>{plural(kept.length,'partenaire suivi','partenaires suivis')}</summary>{rows(kept,p=>button(p,false,'Masquer'))}</details>}
 </div></Dialog>;
}
/** Vider un projet ou tout le suivi, et restaurer. Le bouton rouge dit exactement ce qui sera retiré. */
function RemoveDialog({data,close,remove}:{data:Data;close:()=>void;remove:(projet:string|undefined,count:number)=>Promise<void>}){
 const projects=useMemo(()=>{const list:string[]=[];for(const d of data.dossiers)if(!list.some(p=>sameProject(p,d.projet)))list.push(d.projet);return list.sort((a,b)=>a.localeCompare(b));},[data]);
 const [scope,setScope]=useState<''|'projet'|'tout'>(''),[projet,setProjet]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const chosen=scope==='tout'?data.dossiers:scope==='projet'&&projet?data.dossiers.filter(d=>sameProject(d.projet,projet)):[],typed=chosen.filter(typedIn).length,masked=maskedIn(data),unseen=chosen.filter(d=>d.jemsRef&&masked.has(ownerOf(d.jemsRef))).length;
 const run=async()=>{if(busy||!chosen.length)return;setBusy(true);setError('');try{await remove(scope==='projet'?projet:undefined,chosen.length);}catch(e){setError((e as Error).message);setBusy(false);}};
 return <Dialog title="Supprimer le suivi" busy={busy} onClose={close}><div className="cert-body">
  <fieldset className="cert-reset" disabled={busy}><legend>Que voulez-vous supprimer ?</legend>
   <label><input type="radio" name="supprimer" checked={scope==='tout'} onChange={()=>setScope('tout')}/><span>Tout</span></label>
   <label><input type="radio" name="supprimer" checked={scope==='projet'} onChange={()=>setScope('projet')}/><span>Par projet</span></label>
   {scope==='projet'&&<select aria-label="Projet à supprimer" value={projet} onChange={e=>setProjet(e.target.value)}><option value="">Choisir un projet</option>{projects.map(p=><option key={p} value={p}>{p}</option>)}</select>}</fieldset>
  <p className="muted">Le suivi est commun à toute l’équipe. Rien ne change sur JEMS, et vos connexions JEMS sont conservées. Un nouveau check JEMS relira ensuite les rapports.</p>
  {!!chosen.length&&<p role="status"><b>{plural(chosen.length,'dossier')}</b> {chosen.length>1?'seront supprimés':'sera supprimé'}{typed?`, dont ${typed} avec des notes ou des échanges`:', sans note ni échange'}{unseen?`, y compris ${plural(unseen,'dossier masqué','dossiers masqués')} de partenaires qui ne sont pas vos clients`:''}. Vous pourrez les restaurer depuis le menu «&nbsp;⋯&nbsp;».</p>}
  {error&&<p className="cert-error" role="alert">{error}</p>}
  <footer><button type="button" className="danger" aria-disabled={busy||!chosen.length} onClick={()=>void run()}>{busy?<Spin/>:<Trash2 size={17} aria-hidden/>}{busy?'Suppression…':chosen.length?`Supprimer ${plural(chosen.length,'dossier')}`:'Supprimer'}</button><button type="button" className="quiet" disabled={busy} onClick={close}>Annuler</button></footer>
 </div></Dialog>;
}
function RestoreDialog({data,close,undo}:{data:Data;close:()=>void;undo:(r:Reset)=>Promise<void>}){
 const [busy,setBusy]=useState(''),[error,setError]=useState(''),resets=data.resets||[];
 const run=async(r:Reset)=>{if(busy)return;setBusy(r.id);setError('');try{await undo(r);}catch(e){setError((e as Error).message);setBusy('');}};
 return <Dialog title="Restaurer un suivi supprimé" busy={!!busy} onClose={close}><div className="cert-body">
  {error&&<p className="cert-error" role="alert">{error}</p>}
  {resets.length?<><p className="muted">Les dossiers reviennent avec leurs notes et leurs échanges.</p><ul className="cert-plain cert-resets">{resets.map(r=><li key={r.id}><span><b>{r.label}</b> <small className="muted">{plural(r.dossiers,'dossier')}, le {stamp(r.at)} par {r.by===data.me?'vous':short(r.by)}</small></span><button type="button" aria-label={'Restaurer '+r.label} aria-disabled={!!busy} onClick={()=>void run(r)}>{busy===r.id&&<Spin/>}Restaurer</button></li>)}</ul></>:<p>Il n’y a plus rien à restaurer.</p>}
 </div></Dialog>;
}
/** Filtres gardés dans l'onglet, un jeu par personne ; la coque les efface à la déconnexion. Rien n'est écrit dans l'adresse de la page. */
interface Filters {q:string;client:string;site:Site|'';status:Status|'';asked:boolean;later:boolean}
const filtersKey=(user:string)=>'cdi-certifications-filtres:'+user;
function recall(user?:string):Filters{let v:Partial<Record<keyof Filters,unknown>>={};try{v=user&&JSON.parse(sessionStorage.getItem(filtersKey(user))||'{}')||{};}catch{/* illisible : aucun filtre */}
 return {q:typeof v.q==='string'?v.q:'',client:typeof v.client==='string'?v.client:'',site:siteNames.includes(v.site as Site)?v.site as Site:'',status:order.includes(v.status as Status)?v.status as Status:'',asked:v.asked===true,later:v.later===true};}
function Certifications({baseUrl,user,isActive,getSession,portrait,send=fetch}:CertificationsProps){
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[panel,setPanel]=useState<Panel>(null),[kept]=useState(()=>recall(user)),[q,setQ]=useState(kept.q),[wanted,setClient]=useState(kept.client),[programme,setProgramme]=useState(kept.site),[status,setStatus]=useState(kept.status),[asked,setAsked]=useState(kept.asked),[message,setMessage]=useState(''),[masked,setMasked]=useState(false),[imported,setImported]=useState<{failed:boolean;title:string;lines:string[]}|null>(null),[importing,setImporting]=useState(false),[allAlerts,setAllAlerts]=useState(false),[later,setLater]=useState(kept.later),[past,setPast]=useState(false),[retrying,setRetrying]=useState(false),file=useRef<HTMLInputElement>(null),root=useRef<HTMLDivElement>(null);
 const api=useCallback(async(path:string,method='GET',body?:unknown,version?:number)=>{
  // Session CDInnov expirée : la même fenêtre de reconnexion que les autres rubriques s'ouvre, la saisie reste en place.
  const closed=()=>new ApiError('Votre session CDInnov a expiré. Reconnectez-vous, puis recommencez.',401);
  let sessionId:string|undefined;try{sessionId=await getSession?.();}catch{throw closed();}
  let response:Response;try{response=await send(baseUrl+'/api/v1/certifications'+path,{method,credentials:'same-origin',cache:'no-store',headers:{'X-CDInnov-Request':'1',...(body===undefined?{}:{'Content-Type':'application/json'}),...(version===undefined?{}:{'If-Match':String(version)})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(60000)});}catch{throw new ApiError('Connexion impossible. Vérifiez votre réseau, puis réessayez.',0);}
  if(response.status===401){window.dispatchEvent(new CustomEvent('cdinnov-session-expired',{detail:{sessionId}}));throw closed();}
  const value=await response.json().catch(()=>({}));if(!response.ok)throw new ApiError(value.error||'Une erreur est survenue. Réessayez.',response.status,value.code);return value;},[baseUrl,send,getSession]);
 // La connexion Outlook reste en mémoire tant que la rubrique est ouverte.
 const [mailing,setMailing]=useState(false),mailbox=useMemo(()=>mailTransport({baseUrl,getSession,send}),[baseUrl,getSession,send]);
 const load=useCallback(async()=>{try{const next=await api('');if(isActive()){setData(next);setError('');}}catch(e){if(isActive())setError((e as Error).message);}},[api,isActive]);
 useEffect(()=>{void load();const seen=()=>{if(document.visibilityState==='visible')void load();};document.addEventListener('visibilitychange',seen);window.addEventListener('cdinnov-session-restored',seen);return()=>{document.removeEventListener('visibilitychange',seen);window.removeEventListener('cdinnov-session-restored',seen);};},[load]);
 // Le message ne s'efface pas pendant que l'onglet est caché.
 useEffect(()=>{if(!message)return;let t:ReturnType<typeof setTimeout>;const run=()=>{clearTimeout(t);if(document.visibilityState==='visible')t=setTimeout(()=>setMessage(''),message.length>60?12000:6000);};run();document.addEventListener('visibilitychange',run);return()=>{clearTimeout(t);document.removeEventListener('visibilitychange',run);};},[message]);
 // Les partenaires qui ne sont pas clients restent enregistrés, mais ni listés ni comptés.
 const own=useMemo(()=>{const masked=maskedIn(data);return (data?.dossiers||[]).filter(d=>!d.jemsRef||!masked.has(ownerOf(d.jemsRef)));},[data]),clients=useMemo(()=>[...new Set(own.map(d=>d.client))].sort((a,b)=>a.localeCompare(b)),[own]);
 // Un client qui n'a plus de dossier ne filtre plus rien ; le programme ne se filtre que si les deux sont présents.
 const client=clients.includes(wanted)?wanted:'',both=useMemo(()=>siteNames.every(s=>own.some(d=>siteOf(d.jemsRef)===s)),[own]),site=both?programme:'';
 useEffect(()=>{if(!data||!user)return;try{if(q||client||site||status||asked||later)sessionStorage.setItem(filtersKey(user),JSON.stringify({q,client,site,status,asked,later} satisfies Filters));else sessionStorage.removeItem(filtersKey(user));}catch{/* stockage refusé : filtres non gardés */}},[data,user,q,client,site,status,asked,later]);
 const today=now(),gone=useMemo(()=>abandoned(data?.dossiers||[]),[data]),shown=useMemo(()=>own.filter(d=>!upcoming(d,today)&&!gone.has(d.id)),[own,today,gone]),alerts=shown.filter(d=>toWrite(d,today)).sort((a,b)=>(a.dateLimite||'9').localeCompare(b.dateLimite||'9'));
 // Chaque filtre affiche le nombre de dossiers que la liste montrera une fois ce filtre choisi.
 const found=(d:Dossier)=>(!client||d.client===client)&&(!site||siteOf(d.jemsRef)===site)&&matchesSearch(d,q),scope=shown.filter(found),base=scope.filter(d=>!asked||openRequest(d)),requests=scope.filter(d=>openRequest(d)&&(!status||d.statut===status)).length;
 const coming=own.filter(d=>upcoming(d,today)&&found(d)&&!asked&&(!status||d.statut===status)).sort((a,b)=>a.finPeriode.localeCompare(b.finPeriode)||a.projet.localeCompare(b.projet));
 const left=own.filter(d=>gone.has(d.id)&&found(d)&&!asked&&(!status||d.statut===status)).sort((a,b)=>a.projet.localeCompare(b.projet)||Number(a.numero)-Number(b.numero));
 const rank=(d:Dossier)=>({critical:0,warn:1,calm:2})[urgency(d,today)||'calm'];
 const rows=base.filter(d=>!status||d.statut===status).sort((a,b)=>rank(a)-rank(b)||Number(openRequest(b))-Number(openRequest(a))||order.indexOf(a.statut)-order.indexOf(b.statut)||(a.echeance||'9').localeCompare(b.echeance||'9')||a.projet.localeCompare(b.projet));
 const home=()=>regain(()=>root.current),retry=async()=>{if(retrying)return;setRetrying(true);await load();setRetrying(false);home();};
 const retryButton=<button aria-disabled={retrying} onClick={()=>void retry()}>{retrying&&<Spin/>}{retrying?'Nouvel essai…':'Réessayer'}</button>;
 if(!data)return <div className="certifications" ref={root} tabIndex={-1}>{error?<div className="cert-empty" role="alert"><p>{error}</p>{retryButton}</div>:<p className="cert-empty" role="status"><LoaderCircle className="cert-spin" size={22} aria-hidden/>Chargement du suivi…</p>}</div>;
 const mine=data.team.find(m=>m.me)!,partners=data.partenaires||[],asking=partners.filter(p=>p.etat==='verifier'),aside=partners.filter(p=>p.etat==='masque');
 const choose=async(choix:{owner:string;suivi:boolean}[])=>{await api('/partners','POST',{choix});await load();};
 // La ligne d'origine a pu disparaître (dossier supprimé ou masqué) : le clavier reste alors dans la rubrique.
 const say=(text:string,hidden=false)=>{setMessage(hidden?text+' Les filtres en cours le masquent.':text);setMasked(hidden);},clear=()=>{setQ('');setClient('');setProgramme('');setStatus('');setAsked(false);setMessage('');home();};
 const hides=(d:StoredDossier)=>{const by=[...own.filter(x=>x.id!==d.id),d].some(x=>x.client===wanted)?wanted:'';return !!by&&d.client!==by||!!site&&siteOf(d.jemsRef)!==site||!matchesSearch(d,q)||!!status&&d.statut!==status||asked&&!openRequest(d);};
 const done=async(text:string,saved?:StoredDossier)=>{setPanel(null);say(text,!!saved&&hides(saved));await load();home();};
 const importFile=async(f:File)=>{setImporting(true);setImported(null);setMessage('');try{
   const r=await api('/import','POST',JSON.parse(await f.text())) as {added:number;completed:number;skipped:number;refused:{dossier:string;raison:string}[];check:string[]},title=importTitle(r),lines=[...r.refused.map(x=>`${x.dossier}\u00a0: ignoré, ${x.raison}.`),...r.check.map(x=>`${x}\u00a0: enregistré, mais une date ou un lien d’échange illisible a été retiré.`)];
   if(lines.length)setImported({failed:false,title,lines});else say(title);await load();
  }catch(e){setImported({failed:true,title:'Import non effectué.',lines:[e instanceof SyntaxError?'Ce fichier n’est pas un export du suivi.':(e as ApiError).status===0?'Réponse non reçue. Relancez l’import\u00a0: un dossier déjà présent n’est jamais ajouté deux fois.':(e as Error).message]});}setImporting(false);};
 const filtered=!!(q||client||site||status||asked);
 const importButton=(label:string)=><button aria-disabled={importing} onClick={()=>{if(!importing)file.current?.click();}}>{importing?<Spin/>:<Upload size={18} aria-hidden/>}{importing?'Import…':label}</button>;
 const line=(d:StoredDossier)=><li key={d.id} data-status={d.statut}><div className="cert-who">{d.importePar&&<Face key={d.importePar} email={d.importePar} photo={portrait?.(d.importePar)||''}/>}<div><h3><button onClick={()=>setPanel({kind:'edit',dossier:d})}>{d.projet}</button> <ReportNumber d={d}/></h3><Client name={d.client}/></div></div><div className="cert-jems"><div className="cert-state"><Chip status={d.statut}/><JemsInfo d={d} me={data.me}/>{d.statut==='brouillon'&&!gone.has(d.id)&&<Todo/>}</div></div><div className="cert-next">{gone.has(d.id)?<span className="cert-due">Un rapport plus récent a été déposé</span>:<Limit d={d}/>}{upcoming(d,today)&&<span className="cert-due"><CalendarClock size={15} aria-hidden/>Fin de la période le {day(d.finPeriode)}</span>}{openRequest(d)&&(d.echeance?<Due date={d.echeance}/>:<span className="cert-due">Demande du pôle reçue le {day(d.demandeLe)}</span>)}{openRequest(d)&&d.certificateur&&<span className="cert-due"><UserRound size={15} aria-hidden/>{d.certificateur}</span>}<p>{d.prochaineAction}</p></div><ChevronRight size={18} aria-hidden/></li>;
 return <div className="certifications" ref={root} tabIndex={-1}>
  <input ref={file} type="file" accept="application/json,.json" hidden onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void importFile(f);}}/>
  <div className="cert-top"><ul className="cert-links" aria-label="Mes connexions JEMS">{mine.sites.map(s=><li key={s.site}><button aria-label={`${siteName(s.site)}\u00a0: ${s.connected?'connecté':'non connecté'}`} title={s.connected?'Gérer mes comptes JEMS':'Se connecter et importer mes rapports'} onClick={()=>setPanel(s.connected?{kind:'accounts'}:{kind:'check',other:false,only:s.site})}><Logo/><b>{sites[s.site].name}</b><span className="cert-on" data-on={s.connected||undefined}>{s.connected?'Connecté':'Non connecté'}</span></button></li>)}</ul>
   <div className="cert-actions"><CheckButton me={data.me} disabled={false} choose={other=>setPanel({kind:'check',other})}/><button onClick={()=>setPanel({kind:'edit',dossier:null})}><Plus size={18} aria-hidden/>Ajouter</button><MailButton open={()=>setMailing(true)}/>{!!data.dossiers.length&&importButton('Importer')}{!!(data.dossiers.length||data.resets?.length)&&<MoreButton remove={data.dossiers.length?()=>setPanel({kind:'remove'}):undefined} restore={data.resets?.length?()=>setPanel({kind:'restore'}):undefined}/>}</div></div>
  {error&&<div className="cert-note" data-tone="warn" role="alert"><Unplug size={20} aria-hidden/><div><b>La liste n’a pas pu être actualisée.</b><p>{error}</p>{retryButton}</div></div>}
  {imported&&<div className="cert-note" data-tone={imported.failed?'warn':undefined} role={imported.failed?'alert':'status'}><Upload size={20} aria-hidden/><div><b>{imported.title}</b><ul className="cert-plain">{imported.lines.map((x,i)=><li key={i}>{x}</li>)}</ul><button onClick={()=>setImported(null)}>Fermer</button></div></div>}
  {!data.dossiers.length?<div className="cert-empty"><p>Aucun dossier pour le moment. Importez votre suivi actuel, ou faites un check sur JEMS pour récupérer vos rapports.</p>{importButton('Importer un fichier')}</div>:<>
  {!!alerts.length&&<section className="cert-alert" data-level={alerts.some(d=>urgency(d,today)==='critical')?'critical':alerts.some(d=>urgency(d,today)==='warn')?'warn':'calm'}><h2><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden><path d={warningIcon}/></svg>{[alerts.filter(d=>d.statut==='a_creer').length&&plural(alerts.filter(d=>d.statut==='a_creer').length,'rapport')+' à créer',alerts.filter(d=>d.statut==='brouillon').length&&plural(alerts.filter(d=>d.statut==='brouillon').length,'rapport')+' à compléter'].filter(Boolean).join(', ')}</h2><ul>{(allAlerts?alerts:alerts.slice(0,6)).map(d=><li key={d.id}><button data-level={urgency(d,today)||'calm'} onClick={()=>setPanel({kind:'edit',dossier:d})}><b>{d.projet}</b><ReportNumber d={d}/>{d.dateLimite&&<em>{daysTo(d.dateLimite,today)<0?`dépassé de ${-daysTo(d.dateLimite,today)}\u00a0j`:`${daysTo(d.dateLimite,today)}\u00a0j`}</em>}</button></li>)}</ul>{alerts.length>6&&<button className="link" aria-expanded={allAlerts} onClick={()=>setAllAlerts(v=>!v)}>{allAlerts?'Réduire la liste':`Voir les ${alerts.length} rapports`}</button>}</section>}
  {!!asking.length&&<p className="cert-ask"><UsersRound size={18} aria-hidden/><span>{plural(asking.length,'partenaire')} à vérifier&nbsp;: {listed(asking.map(p=>`${p.client} (${p.projet})`))}.</span><button className="link" onClick={()=>setPanel({kind:'partners'})}>Suivre ou masquer</button></p>}
  <div className="cert-filters"><div role="group" aria-label="État" className="cert-chips"><button aria-pressed={!status} onClick={()=>setStatus('')}>Tous {base.length}</button>{order.map(s=><button key={s} data-status={s} aria-pressed={status===s} onClick={()=>setStatus(status===s?'':s)}><Icon status={s}/>{statuses[s]} {base.filter(d=>d.statut===s).length}</button>)}<button aria-pressed={asked} onClick={()=>setAsked(a=>!a)}><CalendarClock size={17} aria-hidden/>Demandes du pôle {requests}</button></div><div className="cert-find"><label className="cert-search"><Search size={18} aria-hidden/><input type="search" name="recherche" autoComplete="off" spellCheck={false} enterKeyHint="search" aria-label="Rechercher" placeholder="Projet, client, note…" value={q} onChange={e=>setQ(e.target.value)}/></label><p className="cert-count" role="status">{filtered?plural(rows.length,'dossier affiché','dossiers affichés'):''}</p>{filtered&&<button className="link" onClick={clear}>Effacer les filtres</button>}</div></div>
  <div className="cert-legend"><div role="group" aria-label="Client">{clients.map(c=><button key={c} aria-pressed={client===c} onClick={()=>setClient(client===c?'':c)}><Client name={c}/></button>)}</div>{both&&<div role="group" aria-label="Programme">{siteNames.map(s=><button key={s} aria-pressed={site===s} onClick={()=>setProgramme(site===s?'':s)}><Client name={sites[s].name}/></button>)}</div>}</div>
  <h2 className="cert-sr">Dossiers</h2>
  <ul className="cert-list">{rows.map(line)}</ul>
  {!!own.length&&!rows.length&&asked&&!shown.some(openRequest)?<div className="cert-empty"><p className="cert-mail-empty">Aucune demande du pôle en attente. Cette liste réunit les dossiers pour lesquels le pôle de certification a demandé des pièces et n’a pas encore reçu de réponse. Les demandes arrivent par mail&nbsp;: relevez-les pour les voir ici.</p><MailButton open={()=>setMailing(true)}/></div>:!rows.length&&<div className="cert-empty"><p>{!own.length?'Aucun de ces rapports ne concerne vos clients.':coming.length||left.length?`Aucun rapport à suivre pour le moment${filtered?' avec ces filtres':''}.`:'Aucun dossier ne correspond à ces filtres.'}</p></div>}
  {!!coming.length&&<section className="cert-later"><button className="link" aria-expanded={later} onClick={()=>setLater(v=>!v)}>{later?'Masquer':'Voir'} {plural(coming.length,'rapport')} à venir</button>{later&&<ul className="cert-list">{coming.map(line)}</ul>}</section>}
  {!!left.length&&<section className="cert-later"><button className="link" aria-expanded={past} onClick={()=>setPast(v=>!v)}>{past?'Masquer':'Voir'} {plural(left.length,'brouillon remplacé','brouillons remplacés')} par un rapport plus récent</button>{past&&<ul className="cert-list">{left.map(line)}</ul>}</section>}
  {!!partners.length&&<p className="cert-aside">{!!aside.length&&<>{plural(aside.length,'partenaire masqué, il n’est pas votre client','partenaires masqués, ils ne sont pas vos clients')}. </>}<button className="link" onClick={()=>setPanel({kind:'partners'})}>Gérer les partenaires suivis</button></p>}</>}
  <div className="cert-toast" role="status">{message&&<span key={message}><Check size={18} aria-hidden/>{message}{masked&&<button onClick={clear}>Tout afficher</button>}</span>}</div>
  {mailing&&<MailRequests Dialog={Dialog} transport={mailbox} api={api} refresh={load} close={()=>{setMailing(false);home();}}/>}
  {panel?.kind==='edit'&&<Edit dossier={panel.dossier} clients={clients} close={()=>{setPanel(null);const d=panel.dossier;if(d&&hides(d))say(`${d.projet} est toujours dans le suivi.`,true);void load();}} latest={async id=>{const next=await api('') as Data;setData(next);return next.dossiers.find(x=>x.id===id)||null;}} save={async(d,from)=>{const {id:_i,version:_v,updatedAt:_a,updatedBy:_b,...body}=d as StoredDossier;const saved=(from?await api('/dossiers/'+from.id,'PUT',body,from.version):await api('/dossiers','POST',body)).dossier as StoredDossier;await done(upcoming(body,now())?`Dossier enregistré dans les rapports à venir. Il rejoindra la liste principale le ${day(after(body.finPeriode))}, une fois sa période terminée.`:abandoned([...data.dossiers.filter(x=>x.id!==saved.id),saved]).has(saved.id)?'Dossier enregistré. Un rapport plus récent a été déposé\u00a0: ce brouillon est rangé en bas de la liste.':'Dossier enregistré.',saved);}} remove={async from=>{await api('/dossiers/'+from.id,'DELETE',undefined,from.version);await done('Dossier supprimé.');}}/>}
  {panel?.kind==='remove'&&<RemoveDialog data={data} close={()=>{setPanel(null);home();}} remove={async(projet,count)=>{try{const x=await api('/reset','POST',{...(projet===undefined?{}:{projet}),dossiers:count}) as {label:string;removed:number};await done(`${projet===undefined?'Suivi supprimé':'Suivi de '+x.label+' supprimé'}\u00a0: ${plural(x.removed,'dossier')}. Restaurable depuis le menu «\u00a0⋯\u00a0».`);}catch(e){if([404,409].includes((e as ApiError).status))await load();throw e;}}}/>}
  {panel?.kind==='restore'&&<RestoreDialog data={data} close={()=>{setPanel(null);home();}} undo={async x=>{try{const y=await api('/reset/undo','POST',{id:x.id}) as {restored:number;completed:number};await done([y.restored&&plural(y.restored,'dossier restauré','dossiers restaurés'),y.completed&&plural(y.completed,'dossier complété','dossiers complétés')+' avec les notes d’avant'].filter(Boolean).join(', ')+'.');}catch(e){if([404,409].includes((e as ApiError).status))await load();throw e;}}}/>}
  {panel?.kind==='partners'&&<PartnersDialog data={data} close={()=>{setPanel(null);home();}} choose={(owner,suivi)=>choose([{owner,suivi}])}/>}
  {panel?.kind==='accounts'&&<Accounts state={mine.sites} close={()=>setPanel(null)} connect={site=>setPanel({kind:'check',other:false,only:site})} disconnect={async site=>{await api('/jems/account?site='+site,'DELETE');}} refresh={load}/>}
  {panel?.kind==='check'&&<JemsCheck key={panel.only||String(panel.other)} choose={choose} data={data} other={panel.other} only={panel.only} known={[...new Set(data.dossiers.map(d=>d.jemsCompte).filter(c=>c&&c!==data.me))]} active={isActive} close={()=>{setPanel(null);void load();}} connect={async(site,credentials)=>{if(panel.other)return (await api('/jems/session','POST',{...credentials,site})).token;await api('/jems/account','PUT',{...credentials,site});}} refresh={load} projects={(site,token)=>api('/jems/projects','POST',token?{token}:{site})} run={async({site,projet},token,step)=>{const who=token?{token}:{site};let r=await api('/jems/check','POST',{projet,...who});while(r.suite){if(!isActive())throw new ApiError('Contrôle interrompu.',0);step(`${plural(r.read,'partenaire lu','partenaires lus')} sur ${r.total}`);r=await api('/jems/check','POST',{projet,...who,suite:r.suite});}return {...r,projet,site};}} link={async(report,dossierId,account)=>{await api('/jems/link','POST',{report,dossierId,account});await load();}}/>}
 </div>;
}
export function mountCertifications(element:HTMLElement,props:CertificationsProps){const root=createRoot(element);root.render(<Certifications {...props}/>);return {dispose:()=>root.unmount()};}
