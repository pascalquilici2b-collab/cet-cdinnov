import {useEffect,useId,useMemo,useState} from 'react';
import {Check,CheckCircle2,CircleDashed,FileText,Info,ListChecks,ReceiptText,RefreshCw,Save,X} from 'lucide-react';
import type {BillingCreditInput,BillingCreditLedger,BillingDocument,BillingDraft,BillingTransport} from '../billing-contracts';
import {calculateBilling,formatMinor,validBillingDate} from '../billing-domain';
import {makeCreditDraft} from '../billing-credit-domain';
import {billingToday} from '../billing-quote-domain';
import {Field} from './billing-fields';
import {ClientAvatar} from './billing-client-avatar';
import {PDFPreview} from './billing-pdf-preview';
import {BrandMark} from './loading';
import './billing-credit-editor.css';

interface CreditEditorProps {
  source:BillingDocument;
  ledger:BillingCreditLedger;
  existing:BillingDocument|null;
  transport:BillingTransport;
  busy:boolean;
  error:string;
  onCancel:()=>void;
  onSave:(input:BillingCreditInput)=>void;
  onDirty:(dirty:boolean)=>void;
}

const inputAmount=(minor:string)=>formatMinor(minor).replace(/[\s€]/gu,'');
const frenchDate=(date:string)=>date.split('-').reverse().join('/');

// Keep the consultant's input intact, including a decimal comma mid-entry.
// An empty line is intentionally excluded. Never round or silently cap a value.
function readAmount(raw:string,maximum:string){
  const value=raw.trim();
  if(!value)return {minor:'0',error:''};
  if(!/^(?:\d{1,12}|\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,3})(?:[.,]\d{1,2})?$/.test(value)){
    return {minor:'',error:'Saisissez un montant positif avec deux décimales au maximum.'};
  }
  const [whole,fraction='']=value.replace(/\s/g,'').split(/[.,]/);
  const minor=BigInt(whole+fraction.padEnd(2,'0'));
  return {minor:String(minor),error:minor>BigInt(maximum)?'Le montant disponible est de '+formatMinor(maximum)+' HT.':''};
}

function CreditPreview({transport,draft}:{transport:BillingTransport;draft:BillingDraft}){
  const snapshot=JSON.stringify(draft);
  const [retry,setRetry]=useState(0);
  const [preview,setPreview]=useState<{snapshot:string;file?:Blob;error?:string}|null>(null);
  useEffect(()=>{
    let active=true;
    const timer=setTimeout(()=>{
      transport.previewDraft(JSON.parse(snapshot)).then(file=>{
        if(active)setPreview({snapshot,file});
      }).catch(e=>{
        if(active)setPreview({snapshot,error:e instanceof Error?e.message:'Aperçu indisponible.'});
      });
    },700);
    return ()=>{active=false;clearTimeout(timer);};
  },[snapshot,transport,retry]);
  // The invoice fields are immutable. Render a read-only file and never show
  // a previous version while the amounts or the reason are being changed.
  if(preview?.snapshot!==snapshot)return <div role="status" className="bill-credit-placeholder"><BrandMark/>Préparation de l’aperçu…</div>;
  if(preview.file)return <PDFPreview record={null} file={preview.file} fitWidth/>;
  return <div className="bill-credit-placeholder" role="alert">
    <strong>Aperçu PDF indisponible</strong>
    <p>{preview.error}</p>
    <button type="button" className="bill-button" onClick={()=>{setPreview(null);setRetry(n=>n+1);}}><RefreshCw size={16}/>Réessayer l’aperçu</button>
  </div>;
}

export function CreditEditor({source,ledger,existing,transport,busy,error,onCancel,onSave,onDirty}:CreditEditorProps){
  const formId=useId();
  const [{fullAtOpen,amountsAtOpen,initialDate,initialReason}]=useState(()=>{
    const saved=new Map(existing?.totals?.lines.map(l=>[l.id,l.netMinor]));
    const fullAtOpen=!existing||source.data.lines.every(l=>
      (saved.get(l.id)??'0')===(ledger.remainingLines.find(line=>line.id===l.id)?.netMinor??'0'));
    const amountsAtOpen=source.data.lines.map(l=>{
      const value=saved.get(l.id);
      return value&&value!=='0'?inputAmount(value):'';
    });
    const today=billingToday();
    return {fullAtOpen,amountsAtOpen,initialDate:existing?.data.issueDate??(today<source.data.issueDate?source.data.issueDate:today),initialReason:existing?.data.creditNote?.reason??''};
  });
  const [full,setFull]=useState(fullAtOpen),[amounts,setAmounts]=useState(amountsAtOpen);
  const [issueDate,setIssueDate]=useState(initialDate),[reason,setReason]=useState(initialReason);
  const dirty=full!==fullAtOpen||issueDate!==initialDate||reason!==initialReason||(!full&&amounts.some((v,i)=>v!==amountsAtOpen[i]));
  useEffect(()=>{onDirty(dirty);},[dirty,onDirty]);
  function setAmount(index:number,text:string){setAmounts(values=>values.map((v,i)=>i===index?text:v));}

  const lines=useMemo(()=>{
    const available=new Map(ledger.remainingLines.map(l=>[l.id,l.netMinor]));
    return source.data.lines.map((line,i)=>{
      const maximum=available.get(line.id)??'0';
      const {minor,error}=full?{minor:maximum,error:''}:readAmount(amounts[i],maximum);
      return {line,maximum,minor,error};
    });
  },[ledger,source,full,amounts]);
  const plan=useMemo(()=>{
    if(ledger.availableMinor==='0')return {message:'Aucun montant ne reste disponible sur cette facture.'};
    if(!validBillingDate(issueDate)||issueDate<source.data.issueDate)return {message:'Choisissez une date à partir du '+frenchDate(source.data.issueDate)+'.'};
    if(lines.some(l=>l.error))return {message:'Vérifiez les montants signalés.'};
    const input:BillingCreditInput={reason:reason.trim(),issueDate,lines:lines.filter(l=>l.minor!=='0').map(l=>({id:l.line.id,netMinor:l.minor}))};
    if(!input.lines.length)return {message:'Sélectionnez une prestation ou saisissez un montant HT.'};
    try{
      const draft=makeCreditDraft(source,ledger,input);
      return {draft,input,totals:calculateBilling(draft)};
    }catch(e){return {message:e instanceof Error?e.message:'Vérifiez les montants de l’avoir.'};}
  },[reason,issueDate,source,ledger,lines]);
  const {totals}=plan;
  const ready=!!plan.input?.reason;
  const stats=[
    ['Facture initiale',source.totals?.grossMinor],
    ['Déjà crédité',ledger.creditedMinor],
    ['En cours',ledger.reservedMinor],
    ['Disponible',ledger.availableMinor],
  ];
  return <section className="bill-credit-editor" aria-label="Éditeur d’avoir">
    <header>
      <div className="bill-credit-heading">
        <span><ReceiptText size={22} aria-hidden="true"/></span>
        <div><h2>{existing?'Modifier l’avoir':'Créer un avoir'}</h2>
          <p>Facture {source.issuance?.number} du {frenchDate(source.data.issueDate)}</p>
        </div>
      </div>
      <div className="bill-credit-actions">
        <button type="button" className="bill-button bill-button-quiet" onClick={onCancel} disabled={busy}><X size={16}/>Annuler</button>
        <button form={formId} type="submit" className="bill-button bill-button-primary" disabled={busy||!ready}>
          {busy?<BrandMark/>:<Save size={16}/>}{busy?'Enregistrement…':'Enregistrer le brouillon'}
        </button>
      </div>
    </header>
    {error&&<p className="bill-credit-notice" role="alert">{error}</p>}
    <div className="bill-credit-layout">
      <form id={formId} onSubmit={event=>{event.preventDefault();if(!busy&&plan.input?.reason)onSave(plan.input);}}>
        <div className="bill-credit-box">
          <div className="bill-credit-buyer">
            <ClientAvatar name={source.data.buyer.name} identifier={source.data.buyer.siren||source.data.buyer.siret}/>
            <div><strong>{source.data.buyer.name}</strong><p>{source.data.title}</p></div>
          </div>
          <dl className="bill-credit-stats" aria-label="Montants TTC de la facture">
            {stats.map(([label,amount])=><div key={label}><dt>{label} TTC</dt><dd>{amount?formatMinor(amount):'—'}</dd></div>)}
          </dl>
        </div>
        <fieldset className="bill-credit-box" disabled={busy}>
          <div className="bill-credit-options" role="group" aria-label="Type d’avoir">
            <button type="button" aria-pressed={full} onClick={()=>setFull(true)}><CheckCircle2 size={17}/>Avoir total</button>
            <button type="button" aria-pressed={!full} onClick={()=>setFull(false)}><ListChecks size={17}/>Avoir partiel</button>
          </div>
          <p className="bill-credit-hint">{full?'L’avoir reprend tout le montant encore disponible.':'Saisissez les montants HT à créditer. Laissez les autres lignes vides.'}</p>
          <Field label="Date de l’avoir"><input type="date" required min={source.data.issueDate} value={issueDate} onChange={event=>setIssueDate(event.target.value)}/></Field>
          <Field label="Motif de l’avoir"><textarea required rows={2} maxLength={2000} placeholder="Ex. Réduction de prix accordée au client" value={reason} onChange={event=>setReason(event.target.value)}/></Field>
        </fieldset>
        {!full&&<fieldset disabled={busy} className="bill-credit-box bill-credit-lines" aria-label="Montants à créditer par prestation">
          <h3><ListChecks size={17}/>Prestations à créditer</h3>
          {lines.map(({line,minor,maximum,error:issue},i)=>{
            const selected=maximum!=='0'&&minor===maximum;
            const label='Créditer toute la ligne '+(i+1),id=formId+'-line-'+i;
            return <div className="bill-credit-line" key={line.id}>
              <div><strong>{line.description}</strong><small>Disponible {formatMinor(maximum)} HT · TVA {line.vatRate.replace('.',',')} %</small></div>
              <div className="bill-credit-controls">
                <button type="button" aria-label={label} title={selected?'Retirer cette ligne':label} aria-pressed={selected} disabled={maximum==='0'} onClick={()=>setAmount(i,selected?'':inputAmount(maximum))}>
                  {selected?<Check size={16}/>:<CircleDashed size={16}/>}Tout
                </button>
                <div className="bill-credit-amount">
                  <input aria-label={'Montant HT à créditer '+(i+1)} inputMode="decimal" autoComplete="off" maxLength={20} disabled={maximum==='0'&&!amounts[i]} placeholder="0,00" aria-invalid={!!issue} aria-describedby={issue?id:undefined} value={amounts[i]} onChange={event=>setAmount(i,event.target.value)}/>
                  <span aria-hidden="true">€</span>
                </div>
              </div>
              {issue&&<small id={id} role="alert">{issue}</small>}
            </div>;
          })}
        </fieldset>}
      </form>
      <aside className="bill-credit-review" aria-label="Récapitulatif de l’avoir">
        <div className="bill-credit-box">
          <h3><ReceiptText size={17}/>Montant de l’avoir</h3>
          <dl className="bill-credit-totals" aria-live="polite">
            <div><dt>Total HT</dt><dd>{totals?formatMinor(totals.netMinor):'—'}</dd></div>
            {totals?totals.taxes.map(tax=><div key={tax.category+tax.rate}><dt>TVA {tax.rate.replace('.',',')} %</dt><dd>{formatMinor(tax.taxMinor)}</dd></div>):<div><dt>TVA</dt><dd>—</dd></div>}
            <div><dt>Total TTC</dt><dd>{totals?formatMinor(totals.grossMinor):'—'}</dd></div>
          </dl>
          {plan.message?<p className="bill-credit-notice" role="status">{plan.message}</p>:<p className="bill-credit-hint"><Info size={15}/>Le solde de la facture sera mis à jour à la finalisation de l’avoir.</p>}
        </div>
        {ready&&plan.draft?<CreditPreview draft={plan.draft} transport={transport}/>:<div className="bill-credit-placeholder">
          <FileText size={28}/><strong>Aperçu de l’avoir</strong><p>{!reason.trim()?'Renseignez le motif pour afficher le PDF.':'Complétez la saisie pour afficher le PDF.'}</p>
        </div>}
      </aside>
    </div>
  </section>;
}
