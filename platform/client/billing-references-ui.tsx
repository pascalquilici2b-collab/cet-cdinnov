import {useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {referencesForProject} from '../billing-reference-selection';
import {MarketMeter} from './billing-market-meter';
import {ProjectAvatar} from './project-logo';
import {ActivitySelect} from './activity-select';
import {projectActivity} from '../project-activity';
import type {BillingReferences,BillingContext,BillingContextOrder,BillingTransport} from '../billing-contracts';
import {OrderPreview} from './billing-order-preview';
import {OrderCreate} from './billing-order-create';
import type {OrderTarget} from './billing-order-create';
import {Field} from './billing-fields';
import {Help} from './billing-help';
import {RefreshCw,ExternalLink,Plus} from 'lucide-react';

const addOrderOption=':add-order:';

export function ReferenceFields({kind,value:r,context,transport,onChange,onRefresh,onMarkets,amount=0,documentId='',quoteLinked=false,quoteRegularized=false}:{quoteRegularized?:boolean;quoteLinked?:boolean;amount?:number;documentId?:string;kind:'quote'|'invoice';value:BillingReferences;context:BillingContext|null;transport:BillingTransport;onChange:(r:BillingReferences)=>void;onRefresh:()=>void;onMarkets:()=>void}){
 const market=context?.markets.find(m=>m.id===r.marketId),project=market?.projects?.find(p=>p.id===r.projectId),orders=project?.orders||market?.orders||[];
 const fields=useRef<HTMLDivElement>(null);
 const [creation,setCreation]=useState<{target:OrderTarget;container:Element}|null>(null);
 const canCreate=!!market&&(!r.projectId||!!project&&!project.archived);

 function selectOrder(order?:BillingContextOrder,orderId=order?.id||''){
  onChange({...r,orderId,orderReference:order?.reference||'',serviceCode:order?.serviceCode||'',engagement:order?.engagement||'',otherReference:order?.otherReference||''});
 }

 return <>
  <div className="bill-reference-tools"><button className="bill-button bill-button-quiet" type="button" onClick={onMarkets}><ExternalLink size={15}/> Marchés et contrats</button><button type="button" className="bill-icon-button" aria-label="Actualiser les projets et commandes" onClick={onRefresh}><RefreshCw size={16}/></button></div>
  <div className="bill-fields" ref={fields}>
   {kind==='invoice'&&<Field path="references.quoteNumber" label="Référence du devis" wide><input value={r.quoteNumber||''} maxLength={300} readOnly={quoteLinked||quoteRegularized} placeholder="Facultatif · devis lié ou référence externe" onChange={e=>onChange({...r,quoteNumber:e.target.value})}/><small>{quoteRegularized?'Référence confirmée lors de la régularisation.':quoteLinked?'Référence conservée depuis le devis lié.':'La saisie seule ne modifie pas le numéro de facture.'}</small></Field>}
   <Field label="Marché ou contrat" wide><ActivitySelect label="Marché ou contrat" value={r.marketId} onChange={value=>{const m=context?.markets.find(v=>v.id===value),p=m?.projects?.find(p=>p.id===r.projectId);onChange({...r,marketId:value,marketReference:m?.reference||'',projectId:p?.id||'',project:p?.name||'',orderId:'',orderReference:'',serviceCode:'',engagement:'',otherReference:''});}} placeholder="Sans marché lié" options={[...(r.marketId&&!market?[{value:r.marketId,label:r.marketReference||'Marché enregistré'}]:[]),...(context?.markets||[]).map(m=>({value:m.id,label:m.clientName||'Client à renseigner',detail:[m.reference,m.title].filter(Boolean).join(' · '),activity:m.activity}))]}/></Field>
   {market&&<MarketMeter market={market} amount={amount} documentId={documentId} warn={kind==='quote'}/>}
   {market&&<Field label="Projet" wide><ActivitySelect label="Projet du marché" value={r.projectId||''} onChange={value=>{const p=market.projects?.find(v=>v.id===value);onChange(referencesForProject(r,p||{id:'',name:'',orders:market.orders||[]}));}} placeholder="Sans projet lié" options={[...(r.projectId&&!project?[{value:r.projectId,label:r.project||'Projet enregistré'}]:[]),...(market?.projects||[]).filter(p=>!p.archived||p.id===r.projectId).map(p=>({value:p.id,label:p.name,activity:projectActivity(p),visual:<ProjectAvatar logo={p.logoData}/>}))]}/></Field>}
   {kind==='invoice'&&market&&<Field label="Bon de commande" wide action={r.orderId&&<OrderPreview key={r.marketId+':'+r.orderId} marketId={r.marketId} projectId={r.projectId||''} orderId={r.orderId} reference={r.orderReference} transport={transport}/>}>
    <ActivitySelect label="Bon de commande du projet" value={r.orderId||''} placeholder="Sans bon de commande lié" onChange={selected=>{
     if(selected===addOrderOption&&canCreate){
      setCreation({target:{marketId:market.id,marketLabel:market.reference||market.title||market.clientName,projectId:project?.id||'',projectName:project?.name||'',sharedProject:!!project?.marketIds?.length&&project.marketIds[0]!==market.id},container:fields.current?.closest('.bill-app')||document.body});
     }else selectOrder(orders.find(o=>o.id===selected),selected);
    }} options={[
     ...(r.orderId&&!orders.some(o=>o.id===r.orderId)?[{value:r.orderId,label:r.orderReference||'Commande enregistrée'}]:[]),
     ...orders.filter(o=>!o.archived||o.id===r.orderId).map(o=>({value:o.id,label:o.reference+(o.archived?' · archivé':'')})),
     ...(canCreate?[{value:addOrderOption,label:'Ajouter un bon de commande',action:true,visual:<span className="cdi-select-action-icon"><Plus size={16} aria-hidden="true"/></span>}]:[])
    ]}/>
   </Field>}
   <Field label="Code affaire"><input list="bill-business-codes" value={r.businessCode} maxLength={300} onChange={e=>onChange({...r,businessCode:e.target.value})}/><datalist id="bill-business-codes">{context?.businessCodes.map(c=><option key={c.id} value={c.code}>{c.label}</option>)}</datalist></Field>
   {(!r.marketId)&&<Field label="Référence marché / contrat"><input value={r.marketReference} maxLength={300} onChange={e=>onChange({...r,marketReference:e.target.value})}/></Field>}
   {!r.projectId&&<Field label="Projet libre"><input value={r.project} maxLength={300} onChange={e=>onChange({...r,project:e.target.value})}/></Field>}
   {kind==='invoice'&&!r.orderId&&<Field label="Référence de commande libre"><input value={r.orderReference} maxLength={300} onChange={e=>onChange({...r,orderReference:e.target.value})}/></Field>}
  </div>
  <details className="bill-extra-fields"><summary>Références complémentaires <Help label="Références complémentaires" text="Le service et son numéro sont fournis par le client, notamment pour Chorus Pro."/></summary><div className="bill-fields">{([['serviceCode','Service / n° de service'],['engagement','N° d’engagement'],['otherReference','Autre référence']] as const).map(([k,label])=><Field key={k} label={label}><input value={r[k]||''} maxLength={300} onChange={e=>onChange({...r,[k]:e.target.value})}/></Field>)}</div></details>
  {creation&&createPortal(<OrderCreate target={creation.target} transport={transport} onClose={()=>setCreation(null)} onCreated={(order,projectId)=>{
   if(r.marketId===creation.target.marketId&&(r.projectId||'')===projectId)selectOrder(order);
   setCreation(null);
   onRefresh();
  }}/>,creation.container)}
 </>;
}
