import {ChevronLeft,ChevronRight,RefreshCw} from 'lucide-react';
import {LoadingScreen} from './loading';
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import type {DashboardAction, DashboardData, DocumentSummary, Leave, Member} from '../dashboard-contracts';
import './dashboard.css';
import {DashboardGlyph} from './dashboard-glyph';
import {expenseStatus} from './finance-domain';

interface Props {load:(week:string,signal:AbortSignal)=>Promise<DashboardData>; open:(action:DashboardAction)=>Promise<void>|void; portrait?:(member:Member)=>string;}
const add=(day:string,n:number)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const parisDay=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const monday=(day:string)=>add(day,-((new Date(day+'T12:00:00Z').getUTCDay()+6)%7));
const date=(day:string,options:Intl.DateTimeFormatOptions={day:'numeric',month:'short'})=>day&&Number.isFinite(Date.parse(day))?new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',...options}).format(new Date(day.length===10?day+'T12:00:00Z':day)):'Date non renseignée';
const range=(start:string,end:string)=>start===end?date(start):`${date(start)} – ${date(end)}`;
const euro=(amount:number)=>new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR',maximumFractionDigits:2}).format(amount);
const initials=(name:string)=>name.split(/\s+/).filter(Boolean).slice(0,2).map(n=>n[0]).join('');

function LiveDate(){
 const [now,setNow]=useState(()=>new Date());
 useEffect(()=>{const tick=()=>setNow(new Date()),timer=setInterval(tick,1000);document.addEventListener('visibilitychange',tick);return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',tick);};},[]);
 const part=(options:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',...options}).format(now);
 const clock=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'}).formatToParts(now);
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 return <time className="db-live-date" dateTime={now.toISOString()} aria-label={part({dateStyle:'full',timeStyle:'short'})}>
  <span className="db-calendar-tile" aria-hidden="true"><strong key={day}>{part({day:'numeric'})}</strong></span>
  <span className="db-date-copy" aria-hidden="true"><strong>{part({weekday:'long'})}</strong><span>{part({month:'long',year:'numeric'})}</span><span className="db-live-clock">{clock.find(p=>p.type==='hour')?.value}:{clock.find(p=>p.type==='minute')?.value}</span></span>
 </time>;
}
function Avatar({member,portrait}:{member:Member;portrait?:Props['portrait']}){
  const source=portrait?.(member)||'';
  const [failed,setFailed]=useState('');
  const safe=/^(https?:\/\/|data:image\/(png|jpeg|webp);base64,)/i.test(source);
  return <span className="db-avatar" aria-hidden="true"><span>{initials(member.name)}</span>{safe&&failed!==source&&<img src={source} alt="" loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(source)}/>}</span>;
}
const covers=(d:DashboardData)=>d.today>=d.weekStart&&d.today<=add(d.weekStart,6);
const nbsp=(value:string)=>value.replaceAll(' ','\u00a0');
const until=(end:string,today:string)=>end>today?nbsp(`jusqu’au ${date(end)}`):'aujourd’hui';
const halfDay=(l:Leave)=>l.start===l.end&&l.startHalf===l.endHalf?(l.startHalf==='AM'?'matin':'après-midi'):'';
/** When someone is away today, half-day limits included. */
const leaveMoment=(l:Leave,today:string)=>{
  if(halfDay(l))return halfDay(l);
  if(l.end===today)return l.endHalf==='AM'?'matin':'aujourd’hui';
  return (l.start===today&&l.startHalf==='PM'?'dès l’après-midi, ':'')+until(l.end,today)+(l.endHalf==='AM'?nbsp(' au matin'):'');
};
interface Absence {memberId:string;detail:string}
/** One line per person, keeping every absence of the day. */
const perMember=(items:Absence[])=>[...new Set(items.map(item=>item.memberId))].map(memberId=>({memberId,details:items.filter(item=>item.memberId===memberId).map(item=>item.detail)}));
const weekLabel=(start:string,end:string)=>start.slice(0,4)===end.slice(0,4)?`${range(start,end)} ${end.slice(0,4)}`:`${date(start)} ${start.slice(0,4)} – ${date(end)} ${end.slice(0,4)}`;

/** A long day must not push the planning away: the first entries, then the rest on demand. */
function ShortList({children}:{children:ReactNode[]}){
  const [all,setAll]=useState(false),hidden=children.length>6?children.length-5:0;
  return <><ul>{hidden&&!all?children.slice(0,5):children}</ul>{hidden>0&&<button className="db-link db-more" aria-expanded={all} onClick={()=>setAll(!all)}>{all?'Réduire la liste':`Afficher les ${hidden} autres`}</button>}</>;
}

function Dashboard({load,open,portrait}:Props){
  const [planningFilter,setPlanningFilter]=useState<'all'|'leave'|'trip'>('all');
  const [week,setWeek]=useState(()=>monday(parisDay()));
  const [data,setData]=useState<DashboardData|null>(null);
  // Another week's response only carries counts for today: the current week is then read alongside it for the names.
  const [current,setCurrent]=useState<DashboardData|null>(null);
  const [revision,refresh]=useState(0),[busy,setBusy]=useState(true),[error,setError]=useState('');
  const [day,setDay]=useState(parisDay);
  useEffect(()=>{const check=()=>setDay(parisDay()),timer=setInterval(check,15000);document.addEventListener('visibilitychange',check);return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',check);};},[]);
  const refreshButton=useRef<HTMLButtonElement>(null);
  // The retry button disappears on success: keep the keyboard on the page.
  const retry=()=>{refreshButton.current?.focus();refresh(r=>r+1);};
  const [opening,setOpening]=useState(false),[actionError,setActionError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();setBusy(true);setError('');
    const thisWeek=monday(day);
    Promise.all([load(week,controller.signal),week===thisWeek?null:load(thisWeek,controller.signal).catch(()=>null)])
      .then(([result,names])=>{if(controller.signal.aborted)return;setData(result);setCurrent(names);})
      .catch(err=>{if(!controller.signal.aborted)setError(err.message||'Impossible de charger le tableau de bord.');})
      .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return()=>controller.abort();
  },[week,revision,day,load]);
  async function navigate(action:DashboardAction){
    if(opening)return;setOpening(true);setActionError('');
    try{await open(action);}catch(err){setActionError(err instanceof Error?err.message:'Impossible d’ouvrir cette fiche.');}finally{setOpening(false);}
  }
  const days=Array.from({length:7},(_,i)=>add(data?.weekStart||week,i));
  const bars=(memberId:string)=>data?[
    ...data.leaves.filter(l=>l.memberId===memberId).map(l=>({id:l.id,start:l.start,end:l.end,title:l.type+(l.status==='En attente'?' · en attente':''),kind:l.status==='En attente'?'pending':'leave',action:{kind:'agenda',date:l.start,memberId} as DashboardAction})),
    ...data.trips.filter(t=>t.memberIds.includes(memberId)).map(t=>({id:t.id,start:t.start,end:t.end,title:[t.title,t.location].filter(Boolean).join(' · '),kind:'trip',action:{kind:'agenda',date:t.start,memberId} as DashboardAction}))
  ].filter(event=>planningFilter==='all'||(planningFilter==='trip'?event.kind==='trip':event.kind!=='trip')).sort((a,b)=>a.start.localeCompare(b.start)):[];

  const idle=data?data.members.filter(person=>!bars(person.id).length):[];
  const idleNote=planningFilter==='all'?`Rien de prévu cette semaine : ${idle.map(person=>person.name).join(', ')}.`
    :idle.length===data?.members.length?(planningFilter==='trip'?'Aucun déplacement cette semaine.':'Aucun congé cette semaine.'):'';
  const today=data?.today||'',source=[data,current].find(d=>d&&d.today===today&&covers(d));
  const onLeave=perMember((source?.leaves||[]).filter(l=>l.status==='Validé'&&l.start<=today&&l.end>=today)
    .sort((a,b)=>a.start.localeCompare(b.start)||a.startHalf.localeCompare(b.startHalf)).map(l=>({memberId:l.memberId,detail:l.type+', '+leaveMoment(l,today)})));
  const travelling=perMember((source?.trips||[]).filter(t=>t.start<=today&&t.end>=today)
    .flatMap(t=>t.memberIds.map(memberId=>({memberId,detail:[[t.title,t.location].filter(Boolean).join(', '),until(t.end,today)].join(', ')}))));
  const member=(id:string,name='Collaborateur'):Member=>data?.members.find(m=>m.id===id)||source?.members.find(m=>m.id===id)||{id,name,email:''};

  function away(kind:'leave'|'trip',title:string,count:number,people:{memberId:string;details:string[]}[]){return <section className={'db-today-group is-'+kind} aria-labelledby={'db-'+kind+'-title'}>
    <h2 id={'db-'+kind+'-title'}><DashboardGlyph name={kind}/>{title}<b>{count}</b></h2>
    {!count?<p className="db-quiet">Personne aujourd’hui</p>
      // Never list names that disagree with the server count.
      :people.length!==count?<button className="db-link" disabled={opening} onClick={()=>navigate({kind:'agenda',date:today})}>Voir dans l’agenda</button>
      :<ShortList>{people.map(({memberId,details})=>{const person=member(memberId);return <li key={memberId}><button className="db-away" disabled={opening} onClick={()=>navigate({kind:'agenda',date:today,memberId})}><Avatar member={person} portrait={portrait}/><span><strong>{person.name}</strong>{details.map((detail,i)=><small key={i}>{detail}</small>)}</span></button></li>;})}</ShortList>}
  </section>;}

  function documents(kind:'invoice'|'expense',items:DocumentSummary[]){return <section className={'db-documents db-'+kind} aria-labelledby={'db-'+kind+'-title'}>
    <header className="db-documents-head"><h2 id={'db-'+kind+'-title'}>{kind==='invoice'?'Dernières factures':'Dernières notes de frais'}</h2>
      <button className="db-link" disabled={opening} onClick={()=>navigate({kind:kind==='invoice'?'invoices':'expenses'})}>{kind==='invoice'?'Toutes les factures':'Toutes les notes'}</button></header>
    {items.length?<div className="db-document-list">{items.map(item=>{const status=kind==='expense'?expenseStatus(item.status):item.status;return <button key={item.id} className="db-document" disabled={opening} onClick={()=>navigate({kind,id:item.id})}>
      <span className="db-document-main"><strong>{item.label||'Sans libellé'}</strong><small>{item.number?(kind==='expense'?'N° ':'')+item.number:'Sans numéro'}, {!item.date?'sans date':(item.dateSource==='created'?'créée le ':'datée du ')+date(item.date)}</small></span>
      <span className={'db-status'+(status==='Payée'?' is-paid':'')}>{status}</span>
      <span className="db-amount">{euro(item.amount)}{kind==='invoice'&&<small> HT</small>}</span>
    </button>;})}</div>:<p className="db-quiet">{kind==='invoice'?'Aucune facture enregistrée.':'Aucune note de frais enregistrée.'}</p>}
  </section>;}

  if(!data&&!error)return <LoadingScreen label="Chargement de l’activité…"/>;
  return <div className="cdi-dashboard" aria-busy={busy}>
    {error&&<div className="db-error" role="alert"><strong>Actualisation indisponible.</strong> {error} {data&&'Les informations ci-dessous proviennent de la dernière lecture.'}<button onClick={retry}>Réessayer</button></div>}
    {actionError&&<div className="db-error" role="alert">{actionError}</div>}
    <div className="db-day">
      <aside className="db-today" aria-label="Aujourd’hui">
        <LiveDate/>
        {data&&<>
          {away('leave','En congé',data.counts.leaveToday,onLeave)}
          {away('trip','En déplacement',data.counts.travelToday,travelling)}
          <section className="db-today-group is-pending" aria-labelledby="db-pending-title">
            <h2 id="db-pending-title"><DashboardGlyph name="pending"/>{data.admin?'Congés à examiner':'Congés en attente'}<b>{data.counts.pending}</b></h2>
            {data.pending.length?<ShortList>{data.pending.map((item,index)=>{const person=member(item.memberId,item.name),name=person.name;return <li className="db-request" key={item.id}><Avatar member={person} portrait={portrait}/><span><strong>{name}</strong><small>{range(item.start,item.end)}{halfDay(item)&&' '+halfDay(item)}</small><small>{item.type}, {item.days.toLocaleString('fr-FR')}{'\u00a0'}j</small></span><button className="db-button" aria-describedby={'db-request-'+index} disabled={opening} onClick={()=>navigate({kind:'pending',id:item.id,date:item.start,memberId:item.memberId})}>{data.admin?'Examiner':'Consulter'}</button><span id={'db-request-'+index} hidden>{name}, {item.type}, {range(item.start,item.end)}</span></li>;})}</ShortList>
              :<p className="db-quiet">Aucune demande en attente</p>}
          </section>
        </>}
        <p className="db-update">{data&&<span>Mis à jour à {date(data.generatedAt,{hour:'2-digit',minute:'2-digit'})}</span>}<button ref={refreshButton} className="db-link" aria-disabled={busy} onClick={()=>{if(!busy)refresh(r=>r+1);}}><RefreshCw size={14} aria-hidden="true" className={busy?'db-is-refreshing':''}/>{busy?'Actualisation…':'Actualiser'}</button></p>
      </aside>
      {data&&<section className="db-panel db-team" aria-labelledby="db-team-title">
        <header className="db-panel-head"><div><h2 id="db-team-title">Planning de l’équipe</h2><p>{weekLabel(data.weekStart,add(data.weekStart,6))}</p></div>
          <div className="db-week-controls"><button className="db-icon-button" aria-label="Semaine précédente" disabled={week<='2000-01-08'} onClick={()=>setWeek(add(week,-7))}><ChevronLeft size={18} aria-hidden="true"/></button><button className="db-button" onClick={()=>setWeek(monday(parisDay()))}>Aujourd’hui</button><button className="db-icon-button" aria-label="Semaine suivante" disabled={week>='2100-12-18'} onClick={()=>setWeek(add(week,7))}><ChevronRight size={18} aria-hidden="true"/></button></div></header>
        <div className="db-planning-toolbar"><div className="db-segmented" role="group" aria-label="Événements du planning">{([['all','Tout'],['leave','Congés'],['trip','Déplacements']] as const).map(([value,label])=><button key={value} aria-pressed={planningFilter===value} onClick={()=>setPlanningFilter(value)}>{value!=='all'&&<i className={'db-key is-'+value} aria-hidden="true"/>}{label}</button>)}</div>
          <span className="db-key-note"><i className="db-key is-pending" aria-hidden="true"/>Congé en attente</span>
          <button className="db-link" disabled={opening} onClick={()=>navigate({kind:'agenda',date:data.weekStart})}>Ouvrir l’agenda</button></div>
        <div className="db-timeline-scroll" tabIndex={0} role="region" aria-label="Planning hebdomadaire, défilement horizontal disponible"><div className="db-timeline">
          <div className="db-timeline-header"><span/><div>{days.map(day=><span key={day} className={day===data.today?'is-today':''}>{date(day,{weekday:'short'}).replace('.','')}<b>{Number(day.slice(8))}</b></span>)}</div></div>
          {data.members.map(person=>{const events=bars(person.id);return <div className="db-person-row" key={person.id}><div className="db-person"><Avatar member={person} portrait={portrait}/><strong>{person.name}</strong></div><div className="db-lanes">
            <div className="db-day-lines" aria-hidden="true">{days.map(day=><i key={day} className={day===data.today?'is-today':''}/>)}</div>
            {events.length?events.map(event=>{const first=Math.max(0,Math.round((Date.parse(event.start)-Date.parse(data.weekStart))/86400000));const last=Math.min(6,Math.round((Date.parse(event.end)-Date.parse(data.weekStart))/86400000));return <div className="db-lane" key={event.id}><button className={'db-event is-'+event.kind+(event.start<days[0]?' starts-before':'')+(event.end>days[6]?' ends-after':'')} style={{gridColumn:`${first+1} / ${last+2}`}} title={`${person.name} · ${event.title} · ${range(event.start,event.end)}`} aria-label={`${person.name}, ${event.title}, ${range(event.start,event.end)}`} onClick={()=>navigate(event.action)}>{event.title}</button></div>;}):<span className="db-sr">{planningFilter==='all'?'Aucun congé ou déplacement':planningFilter==='trip'?'Aucun déplacement':'Aucun congé'}</span>}
          </div></div>;})}
          {!data.members.length&&<p className="db-quiet">Aucun collaborateur enregistré.</p>}
        </div></div>
        <div className="db-mobile-planning" role="group" aria-label="Planning de la semaine par collaborateur">
          {data.members.map(person=>({person,events:bars(person.id)})).filter(({events})=>events.length).map(({person,events})=><section key={person.id} className="db-mobile-person"><div className="db-person"><Avatar member={person} portrait={portrait}/><strong>{person.name}</strong></div>{events.map(event=><button className={'db-mobile-event is-'+event.kind} key={event.id} onClick={()=>navigate(event.action)}><strong>{event.title}</strong><span>{range(event.start,event.end)}</span></button>)}</section>)}
          {!data.members.length&&<p className="db-quiet">Aucun collaborateur enregistré.</p>}
          {idle.length>0&&idleNote&&<p className="db-quiet">{idleNote}</p>}
        </div>
      </section>}
    </div>
    {data&&<div className={'db-panel db-finance-grid'+(data.invoices===null?' is-single':'')}>{data.invoices!==null&&documents('invoice',data.invoices)}{documents('expense',data.expenses)}</div>}
  </div>;
}

export function mountDashboard(element:HTMLElement,props:Props){const root=createRoot(element);root.render(<Dashboard {...props}/>);return ()=>root.unmount();}

