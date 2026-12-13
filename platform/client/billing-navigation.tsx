import {BriefcaseBusiness,FileCheck2,FilePenLine,Files,FolderKanban,Gauge,Layers3,ReceiptText,Settings2,Tags,UsersRound} from 'lucide-react';
import './billing-navigation.css';

const sections=[
 ['quote','Devis',FilePenLine],
 ['invoice','Factures',ReceiptText],
 ['clients','Clients',UsersRound],
 ['services','Prestations',Layers3],
 ['projects','Projets',FolderKanban],
 ['orders','Bons de commande',FileCheck2],
 ['contracts','Marchés et contrats',BriefcaseBusiness],
 ['codes','Codes affaires',Tags],
 ['settings','Paramètres',Settings2]
] as const;
const contractSections=[
 ['contracts','Gestion des contrats',Files],
 ['markets','Marchés globaux',Gauge]
] as const;

export type BillingSectionKey=typeof sections[number][0]|typeof contractSections[number][0];
interface BillingNavigationProps {
 active:BillingSectionKey;
 onSelect:(section:BillingSectionKey)=>void;
 disabled?:boolean;
 count?:number;
}

export function BillingNavigation({active,onSelect,disabled=false,count}:BillingNavigationProps){
 const inContracts=active==='contracts'||active==='markets';
 return <nav className="bill-nav billing-navigation no-print" aria-label="Documents commerciaux">
  <div className="bill-primary-tabs">
   {sections.map(([key,label,Icon])=>{
    const current=key==='contracts'?inContracts:key===active;
    return <button key={key} type="button" disabled={disabled}
     aria-label={key==='settings'?'Paramètres de facturation':undefined}
     aria-current={current?'page':undefined} onClick={()=>onSelect(key)}>
     <Icon size={16} aria-hidden="true"/>
     <span>{label}{current&&count!==undefined&&(key==='quote'||key==='invoice')&&<small aria-hidden="true">{count}</small>}</span>
    </button>;
   })}
  </div>
  {inContracts&&<div className="billing-contract-tabs" role="group" aria-label="Marchés et contrats">
   {contractSections.map(([key,label,Icon])=><button type="button" key={key} disabled={disabled}
    aria-current={active===key?'page':undefined} onClick={()=>onSelect(key)}>
    <Icon size={15} aria-hidden="true"/>{label}
   </button>)}
  </div>}
 </nav>;
}
