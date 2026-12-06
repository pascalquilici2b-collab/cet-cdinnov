import {useEffect,useRef,useState} from 'react';
import {ClientAvatar,ClientLogosContext} from './billing-client-avatar';
import type {Client} from './finance-domain';
import {dateLabel} from './finance-domain';
import {formatMinor} from '../billing-domain';

export interface CodeInvoiceCandidate {
  key:string;revision:string;number:string;title:string;date:string;
  client:{id?:string;name:string;siren?:string;siret?:string};state:string;amountMinor:string|null;
}
export interface CodeInvoicePage {items:CodeInvoiceCandidate[];total:number;limit:number;offset:number;}
export interface CodeInvoiceTransport {
  search:(query:string,offset:number,signal:AbortSignal)=>Promise<CodeInvoicePage>;
  linked:(signal:AbortSignal)=>Promise<{items:CodeInvoiceCandidate[]}>;
  logos?:(signal:AbortSignal)=>Promise<CodeInvoiceClient[]>;
}
export interface CodeInvoiceSelection {id:string;invoices:{key:string;revision:string}[];}
export interface CodeInvoiceClient extends Client {id?:string;siren?:string;siret?:string;logoData?:string;logoKey?:string;}
const MAX_SELECTED=50;
const normalized=(value:string)=>value.normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase();
function amount(value:string|null){
  if(value===null||!/^-?\d+$/.test(value))return 'Montant HT non renseigné';
  return formatMinor(value)+' HT';
}
function InvoiceDetails({invoice}:{invoice:CodeInvoiceCandidate}){
  return <><span className="finance-invoice-number">{invoice.number||'Brouillon'}</span><span className="finance-invoice-description">{invoice.title?.trim()||'Sans description'}</span><span className="finance-invoice-meta">{invoice.client?.name||'Client non renseigné'} · {dateLabel(invoice.date)} · {amount(invoice.amountMinor)}{invoice.state==='draft'?' · Brouillon':''}</span></>;
}
export function CodeInvoicePicker({transport,existing,clients=[],selected,change,disabled}:{transport:CodeInvoiceTransport;existing:boolean;clients?:CodeInvoiceClient[];selected:CodeInvoiceCandidate[];change:(invoices:CodeInvoiceCandidate[])=>void;disabled:boolean}){
  const [query,setQuery]=useState(''),[page,setPage]=useState<CodeInvoicePage|null>(null),[linked,setLinked]=useState<CodeInvoiceCandidate[]>([]);
  const [loadedLogos,setLoadedLogos]=useState<CodeInvoiceClient[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[linkedError,setLinkedError]=useState('');
  const request=useRef<AbortController|null>(null),activeQuery=useRef('');
  const load=async(text:string,offset=0)=>{
    request.current?.abort();const controller=new AbortController();request.current=controller;
    setBusy(true);setError('');
    try{
      const next=await transport.search(text,offset,controller.signal);
      if(controller.signal.aborted)return;
      activeQuery.current=text;
      setPage(previous=>offset&&previous?{...next,items:[...previous.items,...next.items.filter(item=>!previous.items.some(old=>old.key===item.key))]}:next);
    }catch(error){if(!controller.signal.aborted)setError(error instanceof Error?error.message:'La liste des factures ne peut pas être chargée.');}
    finally{if(!controller.signal.aborted)setBusy(false);}
  };
  useEffect(()=>{
    void load('');
    const controller=new AbortController();
    if(existing)transport.linked(controller.signal).then(result=>{if(!controller.signal.aborted)setLinked(result.items);}).catch(error=>{if(!controller.signal.aborted)setLinkedError(error instanceof Error?error.message:'Les rattachements existants ne peuvent pas être chargés.');});
    transport.logos?.(controller.signal).then(result=>{if(!controller.signal.aborted)setLoadedLogos(result);}).catch(()=>{/* Initials and local logos remain usable when the directory is unavailable. */});
    return ()=>{request.current?.abort();controller.abort();};
  },[transport,existing]);
  const directory=[...loadedLogos,...clients.filter(client=>!loadedLogos.some(loaded=>loaded.id&&loaded.id===client.id||normalized(loaded.name)===normalized(client.name)))];
  const logos=directory.map(client=>({id:client.id||'',name:client.name,siren:client.siren||'',siret:client.siret||'',logoKey:client.logoKey,logoData:client.logoData||client.logo}));
  const logo=(invoice:CodeInvoiceCandidate)=>{
    const matches=directory.filter(client=>invoice.client.id&&client.id===invoice.client.id||[client.name,...client.aliases||[]].some(name=>normalized(name)===normalized(invoice.client.name)));
    const found=matches.length===1?matches[0]:undefined;
    if(found?.siren&&invoice.client.siren&&found.siren!==invoice.client.siren||found?.siret&&invoice.client.siret&&found.siret!==invoice.client.siret)return undefined;
    return found?.logoData||found?.logo;
  };
  const toggle=(invoice:CodeInvoiceCandidate)=>{
    if(selected.some(item=>item.key===invoice.key)){change(selected.filter(item=>item.key!==invoice.key));return;}
    if(selected.length>=MAX_SELECTED){setError('Sélectionnez au maximum '+MAX_SELECTED+' factures par enregistrement.');return;}
    change([...selected,invoice]);
  };
  return <ClientLogosContext.Provider value={logos}><section className="finance-code-invoices" aria-labelledby="codeInvoicesTitle">
    <h4 id="codeInvoicesTitle">Factures à rattacher (facultatif)</h4>
    <p className="hint">Choisissez uniquement les factures de cette affaire. Le montant HT du code reste celui saisi ci-dessus. Un rattachement conserve le PDF d’une facture déjà émise.</p>
    {linked.length>0&&<div className="finance-invoices-linked"><h5>Factures déjà rattachées</h5><ul aria-label="Factures déjà rattachées">{linked.map(invoice=><li key={invoice.key}><InvoiceDetails invoice={invoice}/><span className="hint">Déjà rattachée</span></li>)}</ul></div>}
    {linkedError&&<p role="alert" className="finance-invoices-error">{linkedError}</p>}
    <div className="finance-invoice-search"><div><label htmlFor="codeInvoiceSearch">Rechercher une facture ancienne</label><input id="codeInvoiceSearch" className="inp" type="search" value={query} maxLength={200} placeholder="Numéro, description ou client" disabled={disabled} onChange={event=>setQuery(event.currentTarget.value)} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();void load(query.trim());}}}/></div><button type="button" className="btn btn-ghost" disabled={disabled||busy} onClick={()=>void load(query.trim())}>Rechercher</button></div>
    {selected.length>0&&<div className="finance-invoices-selection"><h5>Factures sélectionnées ({selected.length})</h5><ul aria-label="Factures sélectionnées">{selected.map(invoice=><li key={invoice.key}><span className="finance-invoice-number">{invoice.number||'Brouillon'}</span><span>{invoice.title?.trim()||'Sans description'}</span><button type="button" className="btn btn-ghost btn-sm" disabled={disabled} aria-label={'Retirer la facture '+(invoice.number||'Brouillon')} onClick={()=>toggle(invoice)}>Retirer</button></li>)}</ul></div>}
    <p className="hint" role="status" aria-live="polite">{busy?'Chargement des factures…':page?(activeQuery.current?'Résultats de recherche':'Factures récentes')+' · '+page.total+' facture(s) disponible(s)':''}</p>
    {error&&<p className="finance-invoices-error" role="alert">{error} <button type="button" className="btn btn-ghost btn-sm" disabled={disabled||busy} onClick={()=>void load(query.trim())}>Réessayer la recherche</button></p>}
    <ul className="finance-invoice-options" aria-label="Factures disponibles" aria-busy={busy}>{(page?.items||[]).map(invoice=>{
      const checked=selected.some(item=>item.key===invoice.key),already=linked.some(item=>item.key===invoice.key);
      const name=invoice.client?.name||'';
      return <li key={invoice.key}><label className={'finance-invoice-option'+(checked?' is-selected':'')}><input type="checkbox" aria-label={'Rattacher la facture '+(invoice.number||'Brouillon')} checked={checked||already} disabled={disabled||already||!checked&&selected.length>=MAX_SELECTED} onChange={()=>toggle(invoice)}/><ClientAvatar name={name} identifier={invoice.client?.siret||invoice.client?.siren} logoData={logo(invoice)}/><span className="finance-invoice-copy"><InvoiceDetails invoice={invoice}/>{already&&<span className="hint">Déjà rattachée</span>}</span></label></li>;
    })}</ul>
    {!busy&&page&&!page.items.length&&<p className="hint">Aucune facture disponible pour cette recherche. Les factures ayant déjà un code affaire ne sont pas proposées.</p>}
    {page&&page.offset+page.limit<page.total&&<button type="button" className="btn btn-ghost btn-sm" disabled={disabled||busy} onClick={()=>void load(activeQuery.current,page.offset+page.limit)}>Afficher les factures suivantes</button>}
  </section></ClientLogosContext.Provider>;
}
