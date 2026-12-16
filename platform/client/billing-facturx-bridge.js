/* Native invoice conversion reuses the imported-invoice mini-software. Only
 * conversion metadata lives in this sidecar; the issued document stays frozen. */
function facturxRecord(id){return id?.startsWith('billing:')?state.billingFacturx?.[id.slice(8)]:factures().find(f=>f.id===id);}
function billingFacturxMatchesSnapshot(invoice,record){
  const original=record.nativeSeed;
  if(!original||!facturxMatchesRecord(invoice,record)||invoice.currency!==original.currency||invoice.type_code!==original.type_code||invoice.lines?.length!==original.lines.length)return false;
  const text=value=>String(value??'').trim().replace(/\r\n?/g,'\n');
  if(original.type_code==='381'){
    if(text(invoice.preceding_invoice)!==text(original.preceding_invoice)
      ||invoice.preceding_invoice_date!==original.preceding_invoice_date
      ||text(invoice.notes?.description)!==text(original.notes?.description))return false;
  }
  const number=value=>Number(String(value??'').replace(',','.'));
  return invoice.lines.every((line,index)=>{
    const source=original.lines[index];
    return text(line.description)===text(source.description)&&line.unit===source.unit&&line.vat_category===source.vat_category&&['quantity','unit_price','vat_rate','discount_percent'].every(key=>Number.isFinite(number(line[key]??0))&&number(line[key]??0)===number(source[key]??0));
  })&&['net','vat','gross','due'].every(key=>number(invoice.totals?.[key])===number(original.totals[key]))&&number(invoice.totals?.rounding??0)===0&&number(invoice.payment?.prepaid??0)===0;
}
function billingFacturxDraft(seed,previous){
  if(!previous)return structuredClone(seed);
  // The invoice PDF fixes the lines. Older saved conversions could lose the
  // percentage while the user was completing the electronic addresses.
  const draft=structuredClone(previous);
  draft.lines=structuredClone(seed.lines);
  draft.type_code=seed.type_code;
  if(seed.type_code==='381'){
    draft.preceding_invoice=seed.preceding_invoice;
    draft.preceding_invoice_date=seed.preceding_invoice_date;
    draft.notes={...draft.notes,description:seed.notes.description};
  }
  return draft;
}
async function billingOpenFacturX(document,seed){
  if(!facturierAdmin()||document.status!=='issued'||document.data.kind!=='invoice'||!document.issuance)return;
  const user=AUTH_USER;
  const fresh=await billingTransport.get(document.id);
  if(fresh.issuance?.id!==document.issuance.id||fresh.status!=='issued')throw new Error('La facture a changé. Rouvrez-la.');
  const pdf=await billingTransport.issuedFile(document.id,'pdf'),sha=await facturxDigest(await pdf.arrayBuffer());
  if(AUTH_USER!==user||!facturierAdmin())return;
  state.billingFacturx??={};
  const previous=state.billingFacturx[document.id];
  const linked=previous?.nativeIssuanceId===document.issuance.id&&previous?.pdfSource?.sha256===sha;
  const number=document.issuance.number;
  state.billingFacturx[document.id]={...(linked?previous:{}),id:'billing:'+document.id,nativeDocumentId:document.id,nativeIssuanceId:document.issuance.id,nativeSeed:seed,
    number,dateFacture:document.data.issueDate,client:document.data.buyer.name,code:document.data.references.businessCode,
    ht:seed.totals.net,ttc:seed.totals.gross,pdfSource:{sha256:sha,name:number+'.pdf'},
    facturxDraft:billingFacturxDraft(seed,linked&&previous.facturxDraft),facturxDraftSourceSha:sha,facturxDraftProfile:linked&&previous.facturxDraftProfile||'en16931'};
  save();
  await openFacturX('billing:'+document.id);
}
function bindBillingFacturxGuard(frame,record){
  if(!record.nativeDocumentId)return;
  const bound=structuredClone({nativeSeed:record.nativeSeed,number:record.number,dateFacture:record.dateFacture,ht:record.ht,ttc:record.ttc});
  // Keep the invoice in memory. The converter needs neither generated code nor a copy of the record in srcdoc.
  frame.addEventListener('load',()=>{
    const converter=frame.contentWindow;
    if(!converter||converter.location.href!=='about:srcdoc')return;
    converter.document.querySelector('#invoice-form').addEventListener('submit',event=>{
      if(billingFacturxMatchesSnapshot(converter.invoiceData(),bound))return;
      event.preventDefault();event.stopImmediatePropagation();
      converter.message(bound.nativeSeed.type_code==='381'?'Conservez le numéro, la date, les prestations, les montants, la facture d’origine et le motif de l’avoir tels qu’ils figurent sur le PDF.':'Les prestations, le numéro, la date et les montants doivent rester identiques au PDF finalisé. Vous pouvez compléter les coordonnées électroniques.',true);
    },true);
  });
}
