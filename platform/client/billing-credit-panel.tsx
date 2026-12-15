import {useEffect,useState} from 'react';
import {ArrowUpRight,CheckCircle2,FileMinus2,Pencil,RotateCcw} from 'lucide-react';
import type {BillingCreditLedger,BillingDocument,BillingTransport} from '../billing-contracts';
import {formatMinor} from '../billing-domain';
import './billing-credit-panel.css';

type Props={record:BillingDocument; transport:BillingTransport; busy:boolean; serviceConfigured:boolean;
  onEdit:()=>void; onOpen:(id:string)=>void; onFinalize:()=>void};
const status={draft:'Brouillon',issued:'Émis',finalizing:'En cours',issue_failed:'À reprendre'};

export function CreditPanel({record,transport,busy,serviceConfigured,onEdit,onOpen,onFinalize}:Props){
  const ref=record.data.creditNote;
  const [ledger,setLedger]=useState<BillingCreditLedger|null>(null),[error,setError]=useState(''),[revision,retry]=useState(0);
  useEffect(()=>{
    if(ref||!transport.credits)return;
    let active=true;
    setError('');setLedger(null);
    transport.credits(record.id).then(value=>{if(active)setLedger(value);})
      .catch(e=>{if(active)setError(e.message||'Impossible de charger les avoirs.');});
    return ()=>{active=false;};
  },[record.id,record.version,ref,revision,transport]);
  if(ref)return <section className="bill-credit-panel" aria-label="Avoir">
    <button className="bill-credit-link" disabled={busy} onClick={()=>onOpen(ref.invoiceId)}>
      Facture {ref.invoiceNumber}<ArrowUpRight size={16} aria-hidden="true"/>
    </button>
    <small>Du {ref.invoiceDate.split('-').reverse().join('/')}</small>
    <h3>Motif de l’avoir</h3><p>{ref.reason}</p>
    {!record.issuance&&<>
      <small>Le solde de la facture sera mis à jour à l’émission de l’avoir.</small>
      <button className="bill-button" disabled={busy} onClick={onEdit}><Pencil size={15} aria-hidden="true"/>Modifier l’avoir</button>
      <button className="bill-button bill-button-primary" disabled={busy||!serviceConfigured} onClick={onFinalize}><CheckCircle2 size={16} aria-hidden="true"/>Finaliser l’avoir</button>
      {!serviceConfigured&&<small>Le moteur PDF est indisponible.</small>}
    </>}
  </section>;
  if(!transport.credits)return null;
  return <section className="bill-credit-panel" aria-label="Avoirs liés">
    {error?<><p role="alert">{error}</p><button className="bill-button" onClick={()=>retry(n=>n+1)}><RotateCcw size={15} aria-hidden="true"/>Réessayer</button></>
      :!ledger?<small role="status">Vérification des avoirs…</small>:<>
        {!!ledger.credits.length&&<>
          <h3>Avoirs liés</h3>
          {ledger.credits.map(c=><button className="bill-credit-link" key={c.id} disabled={busy} onClick={()=>onOpen(c.id)}>
            <span>Avoir {c.number||'en brouillon'}<small>{c.issueDate.split('-').reverse().join('/')}{c.number?' · '+status[c.status]:''}</small></span>
            <b>{formatMinor(c.grossMinor)}</b><ArrowUpRight size={15} aria-hidden="true"/>
          </button>)}
          {ledger.reservedMinor!=='0'&&<small>En cours de finalisation · {formatMinor(ledger.reservedMinor)} TTC</small>}
          <small>{ledger.availableMinor==='0'?'Aucun montant disponible pour un nouvel avoir.':'Reste à créditer · '+formatMinor(ledger.availableMinor)+' TTC'}</small>
        </>}
        {ledger.availableMinor!=='0'&&<button className="bill-button" disabled={busy} onClick={onEdit}><FileMinus2 size={17} aria-hidden="true"/>Créer un avoir</button>}
      </>}
  </section>;
}
