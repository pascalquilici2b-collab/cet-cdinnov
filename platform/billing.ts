import {creditContext,validateCredit,saveCredit,creditDatabaseError} from './billing-credits';
import {followupRoute,followupJSON} from './billing-followup';
import {clientFilterProjection} from './billing-client-filter-projection';
import {billingAttentionCounts} from './billing-attention';
import {billingBusinessCodeRoute,billingBusinessCodeAssignment} from './billing-business-code-route';
import {businessCodeAssociationJSON,effectiveBusinessCodeSQL,readBusinessCodeAssociations} from './billing-business-code-associations';
import {createMarketOrder} from './billing-market-orders';
import {documentEngineWakeURL} from './document-engine-config';
import {selectedLink,syncLinkedDrafts,linkedReferences} from './billing-link-sync';
import {readAnnualQuotes,consumptionForMarket} from '../marches/annual-consumption.mjs';
import {invoiceSelection} from './billing-invoice-selection';
import {budgetSQL,budgetBindings,checkOrderBudget,orderLimitMessage} from './billing-order-budget';
import {projectsForMarket,projectMarketIds} from './project-links';
import {clientDirectoryChoices} from './client-directory-projection';
import {marketActivity} from './project-activity';
import {createHash} from 'node:crypto';
import type {Database,Environment,Reply} from './contracts';
import type {BillingContext,BillingDocument,BillingDraft,BillingIssue,BillingTotals,BillingSettings,BillingIssuanceSummary,BillingQuoteSummary} from './billing-contracts';
import {normalizeDraft,calculateBilling,inspectDraft,blankSettings,normalizeSettings,blankDocumentDetails} from './billing-domain';
import {hasAccess,sessionIdentity} from './identity';
import {boundedBody} from './portal';
import {engagementTracking,linkedEngagements} from './billing-engagement-tracking';
import {analyzeEngagement} from './billing-engagement-analysis';
import {engagementRoute} from './billing-engagement';
import {reportRoute} from './billing-report';
import {interventionSuggestions} from './billing-report-assist-ai';
import {blankDraft} from './billing-domain';
import {draftPDF} from './billing-pdf';
import {reserveDraftNumber} from './billing-draft-number';
import {retireInvoiceDraftNumber} from './billing-invoice-number-retirement';
import {regularizationJSON,regularizationQuotes,regularizeInvoice} from './billing-invoice-regularization';
import {regularizationReference,regularizeInvoiceReference} from './billing-invoice-reference';
import {invoiceLegacyNumberResolvedSQL,invoiceQuoteIdSQL} from './billing-invoice-regularization-schema.mjs';
import {invoiceChronologyPolicyReady} from './billing-invoice-chronology-schema.mjs';
import {automaticNumberSeries} from './billing-numbering';
import {createNumberSeries,reserveIssuance} from './billing-issuance';
import {preflightIssuance,generateIssuance,issuedFile} from './billing-generation';
import {clientEmployeesRoute} from './client-employees';
import {billingDirectoryRoute,fold,foldSQL} from './billing-directory';
import {billingQuoteRoute,quoteJSON} from './billing-quote';
import {billingPaymentRoute,settlementJSON} from './billing-payments';
import {confirmOutlookSent,sentAtSQL} from './billing-outlook-confirm';
import {declareInvoiceSent} from './billing-sent';
import {mailSignatureRoute} from './billing-mail-signature';
import {billingEmail} from './billing-delivery';
import {rectificationJSON,rectifyInvoice} from './billing-rectification';
import {addBillingDays} from './billing-domain';
import {createQuoteRevision,abandonQuoteRevision,quoteVersions} from './billing-revisions';

interface Row {
 id:string; kind:'invoice'|'quote'; status:'draft'; version:number; data_json:string;
 totals_json:string|null; issues_json:string; create_hash:string; source_document_id:string|null;
 source_version:number|null; created_at:string; updated_at:string; created_by:string; updated_by:string;
 followup_json?:string|null; sent_at?:string|null; business_code_association_json?:string|null;
 retired_number_json?:string|null; numbering_review?:number; numbering_review_number?:string|null;
 regularization_json?:string|null;
 linked_quote_id?:string|null;
 rectification_json?:string|null;
 reserved_number_json?:string|null; issuance_json?:string|null; quote_json?:string|null; settlement_json?:string|null; has_credits?:number;
}
type ObjectValue=Record<string,unknown>;
const fail=(status:number,message:string):never=>{throw Object.assign(new Error(message),{status});};
const object=(v:unknown):v is ObjectValue=>!!v&&typeof v==='object'&&!Array.isArray(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const text=(v:unknown)=>typeof v==='string'?v:'';
/** Old clients omit new optional references. Only an explicit [] removes them. */
function preserveAdditionalReferences(raw:unknown,saved?:Row|null):unknown {
 if(!saved||!object(raw)||!object(raw.references)||Object.hasOwn(raw.references,'additionalReferences'))return raw;
 const previous=JSON.parse(saved.data_json);
 if(!object(previous.references)||!Object.hasOwn(previous.references,'additionalReferences'))return raw;
 return {...raw,references:{...raw.references,additionalReferences:previous.references.additionalReferences}};
}
const document=(r:Row):BillingDocument=>{const issuance:BillingIssuanceSummary|null=r.issuance_json?(typeof r.issuance_json==='string'?JSON.parse(r.issuance_json):r.issuance_json):null;const result:BillingDocument={followup:r.followup_json?JSON.parse(r.followup_json):null,sentAt:r.sent_at||null,id:r.id,version:r.version,status:issuance?(issuance.state==='ready'?'issued':issuance.state==='failed'?'issue_failed':'finalizing'):'draft',issuance,quote:r.quote_json?(typeof r.quote_json==='string'?JSON.parse(r.quote_json):r.quote_json) as BillingQuoteSummary:null,data:normalizeDraft(JSON.parse(r.data_json)),
 ...(r.numbering_review?{numberingReview:true,...(r.numbering_review_number?{numberingReviewNumber:r.numbering_review_number}:{})}:{}),...(r.retired_number_json?{retiredNumber:JSON.parse(r.retired_number_json)}:{}),...(r.regularization_json?{regularization:JSON.parse(r.regularization_json)}:{}),
 ...(r.rectification_json?{rectification:JSON.parse(r.rectification_json)}:{}),reservedNumber:r.reserved_number_json?JSON.parse(r.reserved_number_json):null,...(r.has_credits?{hasCredits:true}:{}),settlement:r.settlement_json?JSON.parse(r.settlement_json):null,sourceDocumentId:r.source_document_id||r.linked_quote_id||(r.regularization_json?JSON.parse(r.regularization_json).quoteId:null),createdAt:r.created_at,updatedAt:r.updated_at,createdBy:r.created_by,updatedBy:r.updated_by,
 ...(r.business_code_association_json?{businessCodeAssociation:typeof r.business_code_association_json==='string'?JSON.parse(r.business_code_association_json):r.business_code_association_json}:{}),
 totals:r.totals_json===null?null:JSON.parse(r.totals_json),issues:JSON.parse(r.issues_json)};if(result.followup?.link&&result.quote?.engagement){result.quote.engagement={...result.quote.engagement,kind:result.followup.link.kind,details:{client:result.data.buyer.name,...result.quote.engagement.details,...result.followup.link},filename:result.followup.link.files[0]?.filename||result.quote.engagement.filename};}return result;};
// Unary plus keeps the text affinity of the outer id from disabling the JSON expression index.
const hasCreditsSQL=`EXISTS(SELECT 1 FROM billing_documents c
 WHERE json_extract(c.data_json,'$.creditNote.invoiceId')=+billing_documents.id
 AND NOT EXISTS(SELECT 1 FROM billing_document_trash t WHERE t.document_id=c.id))`;
const issuanceJSON=`(SELECT json_object('id',i.id,'number',i.number,'state',j.state,'attempts',j.attempts,'errorCode',j.error_code,'createdAt',i.created_at,'updatedAt',j.updated_at,
 'files',json(CASE WHEN j.state='ready' THEN (SELECT json_group_array(json_extract(value,'$.kind')) FROM json_each(j.manifest_json,'$.artifacts')) ELSE '[]' END))
 FROM billing_issuances i JOIN billing_issue_jobs j ON j.issuance_id=i.id WHERE i.document_id=billing_documents.id)`;
const reservedNumberJSON=`(SELECT json_object('number',number,'date',number_date,'seriesId',series_id) FROM billing_draft_numbers WHERE document_id=billing_documents.id AND NOT ${invoiceLegacyNumberResolvedSQL("billing_documents.id")} AND (billing_documents.kind='quote' OR EXISTS(SELECT 1 FROM billing_issuances WHERE document_id=billing_documents.id)))`;
const retiredNumberJSON=`(SELECT json_object('number',n.number,'date',n.number_date,'seriesId',n.series_id,'retiredAt',r.retired_at) FROM (SELECT document_id,retired_at FROM billing_invoice_number_retirements UNION ALL SELECT document_id,regularized_at FROM billing_invoice_regularization_audits WHERE reservation_action='release') r JOIN billing_draft_numbers n ON n.document_id=r.document_id WHERE r.document_id=billing_documents.id ORDER BY r.retired_at LIMIT 1)`;
const numberingReviewSQL=`(CASE WHEN billing_documents.kind='invoice' AND NOT EXISTS(SELECT 1 FROM billing_issuances WHERE document_id=billing_documents.id) AND EXISTS(SELECT 1 FROM billing_draft_numbers n WHERE n.document_id=billing_documents.id AND NOT ${invoiceLegacyNumberResolvedSQL("n.document_id")}) THEN 1 ELSE 0 END)`;
const get=(db:Database,id:string)=>db.prepare(`SELECT *,${businessCodeAssociationJSON()} AS business_code_association_json,CASE WHEN billing_documents.kind='invoice' THEN ${invoiceQuoteIdSQL('billing_documents.id')} END AS linked_quote_id,${followupJSON} AS followup_json,${sentAtSQL} AS sent_at,${rectificationJSON()} AS rectification_json,${reservedNumberJSON} AS reserved_number_json,${retiredNumberJSON} AS retired_number_json,${regularizationJSON} AS regularization_json,${numberingReviewSQL} AS numbering_review,(SELECT number FROM billing_draft_numbers WHERE document_id=billing_documents.id) AS numbering_review_number,${issuanceJSON} AS issuance_json,${quoteJSON()} AS quote_json,${settlementJSON()} AS settlement_json,${hasCreditsSQL} AS has_credits FROM billing_documents WHERE id=?`).bind(id).first<Row>();
const conflict=()=>fail(409,'Ce document a changé ou cet identifiant est déjà utilisé. Rechargez le document avant de continuer.');
function expectedVersion(request:Request,allowZero=false):number {
 const value=request.headers.get('if-match');
 if(value===null)return fail(428,'La version du document est requise pour enregistrer cette modification.');
 if(!(allowZero?/^(0|[1-9]\d*)$/:/^[1-9]\d*$/).test(value)||!Number.isSafeInteger(Number(value)))return fail(400,'Version du document invalide.');
 return Number(value);
}
async function body(request:Request,keys:string[],optional:string[]=[]):Promise<ObjectValue> {
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return fail(415,'Format JSON requis.');
 const bytes=await boundedBody(request,300000);
 let value:unknown;
 try {value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));} catch {return fail(400,'Données JSON invalides.');}
 if(!object(value)||keys.some(k=>!Object.hasOwn(value,k))||Object.keys(value).some(k=>!keys.includes(k)&&!optional.includes(k)))return fail(400,'Champs de requête invalides.');
 return value;
}
function prepared(raw:unknown):{data:BillingDraft;dataJSON:string;totalsJSON:string|null;issuesJSON:string} {
 let data:BillingDraft;
 try {data=normalizeDraft(raw);} catch(error) {return fail(400,error instanceof Error?error.message:'Brouillon invalide.');}
  // Linked credit creation must use its own allocation boundary, never a free-form invoice POST/PUT.
  if(data.creditNote)return fail(409,'Créez l’avoir depuis sa facture d’origine.');
 if(data.kind==='invoice'&&!data.dueDate)data.dueDate=addBillingDays(data.issueDate,30);
 const issues:BillingIssue[]=inspectDraft(data);
 let totals:BillingTotals|null=null;
 // An unfinished decimal input remains a valid draft, but is never reported as a zero amount.
 try {totals=calculateBilling(data);} catch { /* inspectDraft reports unresolved calculation fields. */ }
 return {data,dataJSON:JSON.stringify(data),totalsJSON:totals===null?null:JSON.stringify(totals),issuesJSON:JSON.stringify(issues)};
}
async function readSettings(db:Database):Promise<BillingSettings>{
 const row=await db.prepare("SELECT version,data_json,updated_at FROM billing_settings WHERE id='default'").first<{version:number;data_json:string;updated_at:string}>();
 return row?{version:row.version,data:normalizeSettings(JSON.parse(row.data_json)),updatedAt:row.updated_at}:{version:0,data:blankSettings(),updatedAt:null};
}
async function settingsRoute(request:Request,db:Database,email:string,reply:Reply){
 if(request.method==='GET')return reply(200,await readSettings(db));
 if(request.method!=='PUT')return reply(405,{error:'Méthode non autorisée.'});
 const expected=expectedVersion(request,true),input=await body(request,['data']);
 let data;try{data=normalizeSettings(input.data);}catch(e){return fail(400,(e as Error).message);}
 const stamp=new Date().toISOString(),json=JSON.stringify(data);
 const row=expected===0?
  await db.prepare("INSERT INTO billing_settings(id,version,data_json,updated_at,updated_by) VALUES('default',1,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING version,data_json,updated_at").bind(json,stamp,email).first<{version:number;data_json:string;updated_at:string}>():
  await db.prepare("UPDATE billing_settings SET version=version+1,data_json=?,updated_at=?,updated_by=? WHERE id='default' AND version=? RETURNING version,data_json,updated_at").bind(json,stamp,email,expected).first<{version:number;data_json:string;updated_at:string}>();
 if(!row)return fail(409,'Les paramètres ont été modifiés depuis leur ouverture. Votre saisie est conservée ; rechargez la version du serveur avant de réessayer.');
 return reply(200,{version:row.version,data:JSON.parse(row.data_json),updatedAt:row.updated_at});
}
function documentServiceConfigured(env:Environment):boolean {
 if(typeof env.BILLING_PDF_SERVICE_URL!=='string'||typeof env.BILLING_PDF_SERVICE_KEY!=='string'||env.BILLING_PDF_SERVICE_KEY.length<32)return false;
 try{const u=new URL(env.BILLING_PDF_SERVICE_URL);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&['','/'].includes(u.pathname);}catch{return false;}
}
async function context(db:Database,env:Environment):Promise<BillingContext> {
 // Read only the allowed business columns. Account verifiers and portal authentication never enter this response.
 const [clients,codes,markets,settings,people,logos]=await Promise.all([
  db.prepare('SELECT data_json FROM budget_clients ORDER BY position,record_key').all<{data_json:string}>(),
  db.prepare('SELECT data_json FROM portal_business_codes ORDER BY position,record_key').all<{data_json:string}>(),
  db.prepare('SELECT id,payload,version FROM markets ORDER BY updated_at DESC,id').all<{id:string;payload:string;version:number}>(),readSettings(db),
  db.prepare('SELECT data_json FROM portal_employees ORDER BY position,record_key').all<{data_json:string}>(),
  db.prepare("SELECT id,data_json FROM billing_directory WHERE kind='clients'").all<{id:string;data_json:string}>()
 ]);
 const parsedMarkets=markets.results.map(r=>({...r,market:JSON.parse(r.payload)}));
 const projectOwners=parsedMarkets.map(r=>({id:r.id,projects:r.market.projects||[]}));
 const [engagements,annualQuotes,reports,numbering]=await Promise.all([linkedEngagements(db),readAnnualQuotes(db),db.prepare('SELECT document_key,version FROM billing_intervention_reports').all<{document_key:string;version:number}>(),db.prepare("SELECT s.kind,s.prefix,s.width,s.next_value AS nextValue,CASE WHEN EXISTS(SELECT 1 FROM billing_monthly_series m WHERE m.series_id=s.id) THEN 'monthly' WHEN EXISTS(SELECT 1 FROM billing_dated_series d WHERE d.series_id=s.id) THEN 'dated' ELSE 'literal' END AS format FROM billing_default_series p JOIN billing_number_series s ON s.id=p.series_id WHERE p.issuer_siren=? AND NOT EXISTS(SELECT 1 FROM billing_external_number_series x WHERE x.series_id=s.id)").bind(settings.data.seller.siren||settings.data.seller.siret.slice(0,9)).all<{kind:'invoice'|'quote';prefix:string;width:number;nextValue:number;format:'monthly'|'dated'|'literal'}>()]);
 const ordersForContext=(id:string,orders:import('./client/markets-contracts').MarketOrder[],projectId='')=>{const linked=engagements.filter(e=>e.kind==='order'&&e.marketId===id&&(!e.projectId||e.projectId===projectId)),all=[...orders,...linked.filter(e=>!orders.some(o=>o.id===e.orderId)).map(e=>({id:e.orderId,reference:e.reference,date:e.date,amountMinor:e.amountMinor,documentId:'',notes:'',archived:false}))];return [...new Map(all.map(o=>{const e=linked.find(e=>e.orderId===o.id);return [o.id,{...o,serviceCode:e?.serviceCode||('serviceCode' in o?o.serviceCode:'')||'',engagement:e?.engagement||('engagement' in o?o.engagement:'')||'',otherReference:e?.otherReference||('otherReference' in o?o.otherReference:'')||''}];})).values()];};
 const marketOrders=(id:string)=>ordersForContext(id,parsedMarkets.find(m=>m.id===id)?.market.orders||[]);
 const marketProjects=(id:string)=>projectsForMarket(id,projectOwners).map(p=>({...p,orders:ordersForContext(id,[...p.orders,...marketOrders(id)],p.id)}));
 return {
  documentService:{configured:documentServiceConfigured(env)},
  interventionReports:Object.fromEntries(reports.results.map(r=>[r.document_key,r.version])),
  numbering:numbering.results,
  people:people.results.map(r=>JSON.parse(r.data_json)).map(p=>({id:text(p.matricule),name:[text(p.prenom),text(p.nom)].filter(Boolean).join(' '),photo:text(p.photo)})).filter(p=>p.id&&p.name),
  clientLogos:logos.results.map(r=>{const p=JSON.parse(r.data_json);return {id:r.id,name:text(p.party?.name),siren:text(p.party?.siren),siret:text(p.party?.siret),logoKey:text(p.logoKey),logoData:text(p.logoData)};}),
  clients:clientDirectoryChoices(clients.results,logos.results),
  businessCodes:codes.results.map(r=>JSON.parse(r.data_json)).filter(object).map(r=>({id:text(r.id),code:[r.code1,r.code2].filter(v=>typeof v==='number'||(typeof v==='string'&&v)).join(' '),label:text(r.label),client:text(r.client)})).filter(r=>r.id),
  markets:parsedMarkets.filter(r=>r.market.status!=='archived').map(r=>{const p=r.market;return {id:r.id,consumption:consumptionForMarket({...p,id:r.id},annualQuotes),version:r.version,title:text(p.title),reference:text(p.reference),clientName:text(p.clientName),clientId:text(p.clientId),...(Object.hasOwn(p,'ugap')?{ugap:p.ugap}:{}),...(Object.hasOwn(p,'fixedFeeMinor')?{fixedFeeMinor:p.fixedFeeMinor}:{}),activity:marketActivity({...p,projects:marketProjects(r.id)}),prices:Array.isArray(p.prices)?p.prices:[],projects:marketProjects(r.id),orders:marketOrders(r.id)};}),
  seller:settings.data.seller,settings
 };
}
async function checkProjectLinks(db:Database,draft:BillingDraft){
 const r=draft.references;if(!r.projectId&&!r.orderId)return;
 if(!r.marketId)return fail(422,'Rattachez la commande à son marché.');
 const market=await db.prepare('SELECT payload FROM markets WHERE id=?').bind(r.marketId).first<{payload:string}>();
 if(!r.projectId&&r.orderId&&market&&(JSON.parse(market.payload).orders?.some((o:{id:string})=>o.id===r.orderId)||(await linkedEngagements(db,r.marketId)).some(e=>e.kind==='order'&&!e.projectId&&e.orderId===r.orderId)))return;
 if(!r.projectId)return fail(422,'Rattachez la commande à un projet et à son marché.');
 let project=market?JSON.parse(market.payload).projects?.find((p:{id:string})=>p.id===r.projectId):null;
 if(!project&&market){
  const shared=await db.prepare('SELECT market_id,data_json FROM commercial_projects WHERE id=?').bind(r.projectId).first<{market_id:string;data_json:string}>();
  if(shared){const data=JSON.parse(shared.data_json);if(projectMarketIds(shared.market_id,data).includes(r.marketId))project={...data,orders:[]};}
 }
 if(!project)return fail(422,'Ce projet ne fait pas partie du marché sélectionné.');
 if(r.orderId&&!project.orders?.some((o:{id:string})=>o.id===r.orderId)&&!JSON.parse(market!.payload).orders?.some((o:{id:string})=>o.id===r.orderId)&&!(await linkedEngagements(db,r.marketId)).some(e=>e.kind==='order'&&(!e.projectId||e.projectId===r.projectId)&&e.orderId===r.orderId))return fail(422,'Ce bon de commande ne fait pas partie du projet sélectionné.');
}
function pageParameter(params:URLSearchParams,name:string,fallback:number,max:number,min=0) {
 const value=params.get(name);if(value===null)return fallback;
 if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)<min||Number(value)>max)return fail(400,'Paramètres de pagination invalides.');
 return Number(value);
}
async function list(request:Request,db:Database,reply:Reply) {
 const params=new URL(request.url).searchParams,kind=params.get('kind'),q=params.get('q')||'',state=params.get('state')||'all',client=params.get('client')||'',project=params.get('project')||'';
 const paymentStates=['credits','finalized','unpaid','partial','paid','overpaid','overdue'];
 const quoteStates=['prepared','sent','accepted','refused','expired','previous','abandoned'];
 if([...params.keys()].some(k=>!['kind','q','limit','offset','state','client','project'].includes(k))||[...new Set(params.keys())].some(k=>params.getAll(k).length>1)||
  (kind!==null&&kind!=='quote'&&kind!=='invoice')||q.length>200||client.length>600||project.length>600||!['trash','all','draft','issued','finalizing','issue_failed',...quoteStates,...paymentStates].includes(state)||(quoteStates.includes(state)&&kind!=='quote'&&!(state==='sent'&&kind==='invoice'))||(paymentStates.includes(state)&&kind!=='invoice'))return fail(400,'Filtres de recherche invalides.');
 const limit=pageParameter(params,'limit',25,100,1),offset=pageParameter(params,'offset',0,1000000);
 const [clientProjection,codeAssociations]=await Promise.all([clientFilterProjection(db,kind,state==='trash'),kind==='quote'?Promise.resolve({imported:new Map()}):readBusinessCodeAssociations(db,'imported')]);
 // Count and page share one snapshot. Search characters remain literal, including SQL wildcards.
 const row=await db.prepare(`WITH client_map AS (SELECT json_extract(value,'$.id') id,json_extract(value,'$.value') client_key,json_extract(value,'$.label') label FROM json_each(?)), enriched AS (
  SELECT *,${businessCodeAssociationJSON()} AS business_code_association_json,${effectiveBusinessCodeSQL()} AS effective_business_code,coalesce((SELECT client_key FROM client_map WHERE client_map.id=billing_documents.id),CASE WHEN coalesce(json_extract(data_json,'$.clientId'),'')<>'' THEN 'id:'||json_extract(data_json,'$.clientId')
   WHEN coalesce(json_extract(data_json,'$.buyer.siren'),'')<>'' THEN 'siren:'||json_extract(data_json,'$.buyer.siren')
   ELSE 'name:'||coalesce(json_extract(data_json,'$.buyer.name'),'') END) AS client_key,
  coalesce((SELECT label FROM client_map WHERE client_map.id=billing_documents.id),json_extract(data_json,'$.buyer.name')) AS client_label,
  CASE WHEN coalesce(json_extract(data_json,'$.references.projectId'),'')<>'' THEN 'id:'||json_extract(data_json,'$.references.projectId')
   ELSE 'name:'||coalesce(json_extract(data_json,'$.references.project'),'') END AS project_key,
  CASE WHEN billing_documents.kind='invoice' THEN ${invoiceQuoteIdSQL('billing_documents.id')} END AS linked_quote_id,${followupJSON} AS followup_json,${sentAtSQL} AS sent_at,${rectificationJSON()} AS rectification_json,${reservedNumberJSON} AS reserved_number_json,${retiredNumberJSON} AS retired_number_json,${regularizationJSON} AS regularization_json,${numberingReviewSQL} AS numbering_review,(SELECT number FROM billing_draft_numbers WHERE document_id=billing_documents.id) AS historical_number,${issuanceJSON} AS issuance_json,${quoteJSON()} AS quote_json,${settlementJSON()} AS settlement_json,${hasCreditsSQL} AS has_credits FROM billing_documents WHERE (? IS NULL OR kind=?) AND (EXISTS(SELECT 1 FROM billing_document_trash t WHERE t.document_id=billing_documents.id)=?)
 ), classified AS (SELECT *,CASE WHEN json_extract(issuance_json,'$.state')='ready' THEN 'issued' WHEN json_extract(issuance_json,'$.state')='failed' THEN 'issue_failed' WHEN issuance_json IS NOT NULL THEN 'finalizing' ELSE 'draft' END AS effective_status FROM enriched),
 -- Materialized on its own: the accent folding would otherwise exceed D1's expression depth inside the filter.
 searchable AS MATERIALIZED (SELECT *,${foldSQL("coalesce(json_extract(followup_json,'$.title'),json_extract(data_json,'$.title'),'')||char(10)||coalesce(json_extract(data_json,'$.buyer.name'),'')||' '||coalesce(client_label,'')")} AS search_text FROM classified),
 filtered AS (SELECT * FROM searchable WHERE (?='' OR client_key=?) AND (?='' OR project_key=?) AND (CASE
  WHEN ?='trash' THEN 1
  WHEN ?='credits' THEN json_extract(data_json,'$.creditNote.invoiceId') IS NOT NULL
  WHEN ?='sent' AND kind='invoice' THEN effective_status='issued' AND sent_at IS NOT NULL AND json_extract(settlement_json,'$.state')='unpaid' AND json_extract(settlement_json,'$.overdue')=0
  WHEN ?='finalized' THEN sent_at IS NULL AND effective_status='issued' AND kind='invoice' AND json_extract(settlement_json,'$.state')='unpaid' AND json_extract(settlement_json,'$.overdue')=0
  WHEN ?='previous' THEN kind='quote' AND json_extract(quote_json,'$.revision.currentId')<>id AND json_extract(quote_json,'$.revision.abandoned')=0
  WHEN ?='abandoned' THEN kind='quote' AND json_extract(quote_json,'$.revision.abandoned')=1
  ELSE (kind<>'quote' OR (?='all' AND ?<>'') OR (json_extract(quote_json,'$.revision.currentId')=id AND json_extract(quote_json,'$.revision.abandoned')=0))
   AND (?='all' OR effective_status=? OR (effective_status='issued' AND json_extract(quote_json,'$.state')=?) OR (effective_status='issued' AND (json_extract(settlement_json,'$.state')=? OR (?='overdue' AND json_extract(settlement_json,'$.overdue')=1)))) END)
  AND (?='' OR instr(search_text,?)>0 OR instr(lower(replace(effective_business_code,' ','')),lower(replace(?,' ','')))>0 OR instr(lower(coalesce(json_extract(issuance_json,'$.number'),'')||' '||coalesce(historical_number,'')||' '||coalesce(json_extract(data_json,'$.creditNote.invoiceNumber'),'')),lower(?))>0))
 SELECT (SELECT count(*) FROM filtered) AS total,
 (SELECT json_group_array(json(item)) FROM (SELECT json_object('value',client_key,'label',max(client_label)) AS item FROM classified WHERE coalesce(client_label,'')<>'' AND client_key<>'name:' GROUP BY client_key ORDER BY max(client_label) COLLATE NOCASE)) AS clients_json,
 (SELECT json_group_array(json(item)) FROM (SELECT json_object('value',project_key,'label',max(json_extract(data_json,'$.references.project'))) AS item FROM classified WHERE coalesce(json_extract(data_json,'$.references.project'),'')<>'' GROUP BY project_key ORDER BY max(json_extract(data_json,'$.references.project')) COLLATE NOCASE)) AS projects_json,
 (SELECT json_group_array(json(row_json)) FROM (
 SELECT json_object('id',id,'kind',kind,'status',status,'version',version,'data_json',data_json,'business_code_association_json',business_code_association_json,'totals_json',totals_json,'issues_json',issues_json,'source_document_id',source_document_id,'linked_quote_id',linked_quote_id,'created_at',created_at,'updated_at',updated_at,'created_by',created_by,'updated_by',updated_by,'followup_json',followup_json,'sent_at',sent_at,'rectification_json',rectification_json,'reserved_number_json',reserved_number_json,'retired_number_json',retired_number_json,'regularization_json',regularization_json,'numbering_review',numbering_review,'numbering_review_number',historical_number,'issuance_json',issuance_json,'quote_json',quote_json,'settlement_json',settlement_json,'has_credits',has_credits) AS row_json
 FROM filtered ORDER BY updated_at DESC,id LIMIT ? OFFSET ?)) AS rows_json`).bind(JSON.stringify(clientProjection.native),kind,kind,state==='trash'?1:0,client,client,project,project,state,state,state,state,state,state,state,q,state,state,state,state,state,q,fold(q),q,q,limit,offset).first<{total:number;rows_json:string;clients_json:string;projects_json:string}>();
 const clients=[...new Map([...clientProjection.clients,...JSON.parse(row?.clients_json||'[]')].map(c=>[c.value,c])).values()].sort((a,b)=>a.label.localeCompare(b.label,'fr'));
 return reply(200,{documents:JSON.parse(row?.rows_json||'[]').map(document),total:row?.total||0,limit,offset,filters:{clients,importedClients:clientProjection.imported,importedBusinessCodes:Object.fromEntries(codeAssociations.imported),projects:JSON.parse(row?.projects_json||'[]')}});
}

/** Dedicated billing API; the reservation ledger controls the effective state of each document. */
export async function billingRoute(request:Request,env:Environment,reply:Reply):Promise<Response> {
 const session=await sessionIdentity(request,env);
 if(!session)return reply(401,{error:'Votre connexion CDInnov a expiré. Reconnectez-vous.'});
 if(!hasAccess(session,'facturier'))return reply(403,{error:'Votre compte n’a pas accès à la facturation.'});
 const path=new URL(request.url).pathname,db=env.BUDGETS_DB.withSession('first-primary');
 if(path==='/api/v1/billing/business-code-assignment')return billingBusinessCodeAssignment(request,db,reply);
 if(path.startsWith('/api/v1/billing/business-codes/'))return billingBusinessCodeRoute(request,db,session.email,reply);
 const marketOrder=path.match(/^\/api\/v1\/billing\/markets\/([-\w]{1,80})\/orders$/);
 if(marketOrder)return createMarketOrder(request,db,marketOrder[1],session.email,reply);
 if(path==='/api/v1/billing/document-engine'){
  if(request.method!=='GET')return reply(405,{error:'Méthode non autorisée.'});
  if(new URL(request.url).search)return fail(400,'Paramètres du moteur documentaire invalides.');
  return reply(200,{wakeUrl:documentEngineWakeURL(env)});
 }
 if(path==='/api/v1/billing/attention'){
  if(request.method!=='GET')return reply(405,{error:'Méthode non autorisée.'});
  if(new URL(request.url).search)return fail(400,'Paramètres de compteurs invalides.');
  return reply(200,await billingAttentionCounts(db));
 }
 if(path.startsWith('/api/v1/billing/client-employees/'))return clientEmployeesRoute(request,db,env,session.email,reply);
 if(/^\/api\/v1\/billing\/(clients|services)(?:\/|$)/.test(path))return billingDirectoryRoute(request,db,session.email,reply);
 if(path==='/api/v1/billing/engagement-analysis')return analyzeEngagement(request,db,env,reply);
 if(path==='/api/v1/billing/intervention-suggestions')return interventionSuggestions(request,db,env,reply);
 if(path==='/api/v1/billing/engagements'&&request.method==='GET')return reply(200,await engagementTracking(db));
 const legacyReport=path.match(/^\/api\/v1\/billing\/imported-invoices\/([^/]+)\/intervention-report(\.pdf)?$/);
 if(legacyReport){
  const id=decodeURIComponent(legacyReport[1]);if(!/^[A-Za-z0-9_-]{1,100}$/.test(id))return fail(400,'Identifiant de facture invalide.');
  const row=await db.prepare("SELECT value FROM app_portal_workspace,json_each(payload,'$.factures') WHERE app_portal_workspace.id='shared' AND json_extract(value,'$.id')=?").bind(id).first<{value:string}>();
  if(!row)return fail(404,'Facture importée introuvable.');
  const f=JSON.parse(row.value),settings=await readSettings(db),data=blankDraft('invoice');
  data.seller=settings.data.seller;data.buyer.name=String(f.client||'');data.issueDate=String(f.dateFacture||'');data.title=String(f.title||f.label||f.libelle||'');data.references.project=String(f.projectName||f.project||'');data.references.businessCode=String(f.code||'');
  return reportRoute(request,db,env,'imported:'+id,data,String(f.number||id),session.email,reply,!!legacyReport[2]);
 }
 if(path==='/api/v1/billing/mail-signature')return mailSignatureRoute(request,db,session.email,reply);
 if(path==='/api/v1/billing/settings')return settingsRoute(request,db,session.email,reply);
 if(path==='/api/v1/billing/number-series'){
  if(request.method==='GET')return reply(200,(await db.prepare('SELECT id,issuer_siren,kind,prefix,width,first_value,next_value,start_date,end_date,last_issue_date,version FROM billing_number_series s WHERE NOT EXISTS(SELECT 1 FROM billing_external_number_series x WHERE x.series_id=s.id) ORDER BY start_date DESC,kind,id').all()).results);
  if(request.method==='POST'){const input=await body(request,['data']);return reply(201,await createNumberSeries(db,input.data as Parameters<typeof createNumberSeries>[1],session.email));}
  return reply(405,{error:'Méthode non autorisée.'});
 }
 if(path==='/api/v1/billing/context')return request.method==='GET'?reply(200,await context(db,env)):reply(405,{error:'Méthode non autorisée.'});
 if(path==='/api/v1/billing/preview.pdf'){
  if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
  const input=await body(request,['data'],['documentId']);
  if(input.documentId!==undefined&&!uuid(input.documentId))return fail(400,'Identifiant de document invalide.');
  const saved=input.documentId?await get(db,String(input.documentId)):null;
  if(input.documentId&&!saved)return fail(404,'Document introuvable.');
  if(object(input.data)&&input.data.schemaVersion===3){
   let draft:BillingDraft;
   try{draft=normalizeDraft(input.data);}catch{return fail(422,'Vérifiez les lignes de l’avoir.');}
   if(saved&&document(saved).data.creditNote?.invoiceId!==draft.creditNote?.invoiceId)return conflict();
   return draftPDF({id:'preview',version:0,data:await validateCredit(db,draft),reservedNumber:null},env,reply,true);
  }
  const p=prepared(preserveAdditionalReferences(input.data,saved));
  return draftPDF({id:'preview',version:0,data:p.data,reservedNumber:saved?document(saved).reservedNumber:null},env,reply,true);
 }
 if(path==='/api/v1/billing/order-budget'&&request.method==='POST'){const input=await body(request,['id','data']);if(!uuid(input.id))return fail(400,'Identifiant invalide.');return reply(200,await checkOrderBudget(db,input.id,prepared(input.data).data));}
 if(path==='/api/v1/billing/documents') {
  if(request.method==='GET')return list(request,db,reply);
  if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
  const input=await body(request,['id','data']);if(!uuid(input.id))return fail(400,'Identifiant de document invalide.');
  const id=input.id.toLowerCase(),p=prepared(input.data),hash=digest(p.dataJSON),stamp=new Date().toISOString();
  await checkProjectLinks(db,p.data);
  const created=await db.prepare(`INSERT INTO billing_documents(id,kind,status,version,data_json,totals_json,issues_json,create_hash,created_at,updated_at,created_by,updated_by)
   SELECT ?,?,'draft',1,?,?,?,?,?,?,?,? WHERE ${budgetSQL()} ON CONFLICT(id) DO NOTHING RETURNING *`).bind(id,p.data.kind,p.dataJSON,p.totalsJSON,p.issuesJSON,hash,stamp,stamp,session.email,session.email,...budgetBindings(id,p.data)).first<Row>();
  if(created)return reply(201,document((await get(db,created.id))!));
  const existing=await get(db,id);
  if(!existing){const capacity=await checkOrderBudget(db,id,p.data);if(capacity.blocked)return fail(422,capacity.message||orderLimitMessage);}
  if(await db.prepare('SELECT 1 FROM billing_document_trash WHERE document_id=?').bind(id).first())return fail(410,'Ce document est dans la corbeille. Restaurez-le depuis la liste des documents.');
  if(!existing||existing.source_document_id!==null)return conflict();
  if(existing.create_hash!==hash){
   const initial=await db.prepare('SELECT data_json FROM billing_document_versions WHERE document_id=? AND version=1').bind(id).first<{data_json:string}>();
   if(!initial||digest(JSON.stringify(normalizeDraft(JSON.parse(initial.data_json))))!==hash)return conflict();
  }
  return reply(200,document(existing));
 }
 const match=path.match(/^\/api\/v1\/billing\/documents\/([^/]+)(\/credits|\/credit|\/followup|\/engagement|\/intervention-report(?:\.pdf)?|\/rectify|\/restore|\/number|\/retire-draft-number|\/regularization-quotes|\/regularize-invoice|\/regularization-reference|\/regularize-invoice-reference|\/email|\/outlook-sent|\/sent|\/payments|\/quote-versions|\/revise|\/abandon-revision|\/quote-events|\/convert|\/preview\.pdf|\/issue|\/finalize|\/files\/(?:pdf|xml|validation|verapdf))?$/);
 if(!match)return reply(404,{error:'Accès de facturation introuvable.'});
 if(!uuid(match[1]))return fail(400,'Identifiant de document invalide.');
 const id=match[1].toLowerCase();
 const trashed=await db.prepare('SELECT document_version FROM billing_document_trash WHERE document_id=?').bind(id).first<{document_version:number}>();
 if(match[2]==='/restore'){
  if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
  const expected=expectedVersion(request);await body(request,[]);const row=await get(db,id);
  if(!row)return reply(404,{error:'Document introuvable.'});if(row.version!==expected)return conflict();
  if(trashed){
   const record=document(row),root=await db.prepare('SELECT root_id FROM billing_link_roots WHERE id=?').bind(id).first<{root_id:string}>();
   if(!root)return conflict();
   const canRefresh=!record.data.creditNote&&!record.issuance&&!record.quote?.revision.abandoned;
   const references=canRefresh?await linkedReferences(db,record.data.references,record.followup?.link):record.data.references;
   const refreshed=canRefresh&&JSON.stringify(references)!==JSON.stringify(record.data.references)?prepared({...record.data,references}):null;
   if(refreshed)await checkProjectLinks(db,refreshed.data);
   const stamp=new Date().toISOString();
   // A deleted draft does not participate in family synchronization. Refresh it against
   // the current shared link in the same transaction that makes it editable again.
   const statements=[
    db.prepare(`INSERT INTO billing_link_writes(root_id,valid) VALUES(?,
     EXISTS(SELECT 1 FROM billing_documents WHERE id=? AND version=? AND data_json=? AND ${followupJSON} IS ?)
     AND EXISTS(SELECT 1 FROM billing_document_trash WHERE document_id=? AND document_version=?)
     AND EXISTS(SELECT 1 FROM billing_link_roots WHERE id=? AND root_id=?))`).bind(root.root_id,id,expected,row.data_json,row.followup_json??null,id,expected,id,root.root_id),
    db.prepare('DELETE FROM billing_document_trash WHERE document_id=? AND document_version=?').bind(id,expected),
    ...(refreshed?[db.prepare('UPDATE billing_documents SET version=version+1,data_json=?,totals_json=?,issues_json=?,updated_at=?,updated_by=? WHERE id=?').bind(refreshed.dataJSON,refreshed.totalsJSON,refreshed.issuesJSON,stamp,session.email,id)]:[]),
    db.prepare('DELETE FROM billing_link_writes WHERE root_id=?').bind(root.root_id)
   ];
   try{await db.batch(statements);}catch(error){
    if(String(error).includes('BILLING_CREDIT_'))return creditDatabaseError(error);
    if(String(error).includes('BILLING_ORDER_LIMIT'))return fail(422,'La restauration dépasserait le montant du bon de commande actuellement lié.');
    if(String(error).includes('BILLING_RECTIFICATION_CONFLICT'))return fail(409,'La facture originale a été transmise ou possède un historique de paiement. Cette rectification ne peut plus être restaurée.');
    if(/billing_link_writes|BILLING_LINK_WRITE_CONFLICT|BILLING_TRASH_CONFLICT|BILLING_DOCUMENT_RESERVED/.test(String(error)))return conflict();
    throw error;
   }
  }
  return reply(200,document((await get(db,id))!));
 }
 if(!match[2]&&request.method==='DELETE'){
  const expected=expectedVersion(request),row=await get(db,id);
  if(!row)return reply(404,{error:'Document introuvable.'});if(row.version!==expected)return conflict();
  if(row.has_credits||row.issuance_json&&document(row).data.creditNote)return fail(409,'L’avoir et sa facture d’origine doivent rester dans la liste des documents.');
  if(row.issuance_json&&document(row).status!=='issued')return fail(409,'Ce document ne peut pas être déplacé dans la corbeille pendant sa finalisation.');
  try{await db.prepare('INSERT INTO billing_document_trash(document_id,document_version,deleted_at,deleted_by) VALUES(?,?,?,?) ON CONFLICT(document_id) DO NOTHING').bind(id,expected,new Date().toISOString(),session.email).run();}
  catch(e){if(String(e).includes('BILLING_CREDIT_'))return creditDatabaseError(e);if(String(e).includes('BILLING_TRASH_CONFLICT'))return conflict();throw e;}
  return reply(200,{deleted:true});
 }
 if(trashed)return fail(410,'Ce document est dans la corbeille. Restaurez-le depuis la liste des documents.');

 if(match[2]==='/credits'){
  if(request.method==='GET')return reply(200,(await creditContext(db,id)).ledger);
  if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
  const input=await body(request,['id','reason','issueDate','lines']),version=expectedVersion(request);
  if(!uuid(input.id))return fail(400,'Identifiant d’avoir invalide.');
  const target=input.id.toLowerCase(),created=await saveCredit(db,id,target,version,true,input,session.email);
  return reply(created?201:200,document((await get(db,target))!));
 }
 if(match[2]==='/credit'){
  if(request.method!=='PUT')return reply(405,{error:'Méthode non autorisée.'});
  const row=await get(db,id),version=expectedVersion(request);
  if(!row||row.version!==version||row.issuance_json)return conflict();
  const ref=document(row).data.creditNote;
  if(!ref)return fail(409,'Ce document n’est pas un avoir.');
  const input=await body(request,['reason','issueDate','lines']);
  await saveCredit(db,ref.invoiceId,id,version,false,input,session.email);
  return reply(200,document((await get(db,id))!));
 }
 if(match[2]&&/^\/(?:followup|rectify|engagement|intervention-report|number|retire-draft-number|regulariz)/.test(match[2])
    &&await db.prepare("SELECT 1 FROM billing_documents WHERE id=? AND json_type(data_json,'$.creditNote') IS NOT NULL").bind(id).first())
   return fail(409,'Cette opération concerne la facture d’origine et ne peut pas être effectuée sur son avoir.');
 if(match[2]==='/followup'){const row=await get(db,id);if(!row)return fail(404,'Document introuvable.');return followupRoute(request,db,document(row),session.email,reply,async()=>document((await get(db,id))!));}
 if(match[2]==='/rectify'){
  if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
  const expected=expectedVersion(request),input=await body(request,['id','notTransmitted']),row=await get(db,id);if(!row)return reply(404,{error:'Facture introuvable.'});
  if(row.has_credits)return fail(409,'Cette facture est liée à un avoir. Supprimez les brouillons d’avoir inutilisés avant de la rectifier.');
  const result=await rectifyInvoice(db,document(row),expected,input,session.email);return reply(result.created?201:200,document((await get(db,result.id))!));
 }
 if(match[2]==='/number'){
  if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
  const expected=expectedVersion(request);await body(request,[]);const row=await get(db,id);
  if(!row)return reply(404,{error:'Document introuvable.'});if(row.version!==expected)return conflict();
  await reserveDraftNumber(db,document(row),session.email);return reply(200,document((await get(db,id))!));
 }
 if(match[2]==='/regularization-reference'){
  if(request.method!=='GET')return reply(405,{error:'Méthode non autorisée.'});
  const expected=expectedVersion(request),row=await get(db,id);if(!row)return fail(404,'Facture introuvable.');if(row.version!==expected)return conflict();
  return reply(200,await regularizationReference(db,document(row)));
 }
 if(match[2]==='/regularize-invoice-reference'){
  if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
  const expected=expectedVersion(request),input=await body(request,['quoteNumber','referenceConfirmed'],['reason']),row=await get(db,id);if(!row)return fail(404,'Facture introuvable.');
  await regularizeInvoiceReference(db,document(row),expected,{quoteNumber:input.quoteNumber,referenceConfirmed:input.referenceConfirmed,reason:input.reason},session.email);
  return reply(200,document((await get(db,id))!));
 }
 if(match[2]==='/regularization-quotes'){
  if(request.method!=='GET')return reply(405,{error:'Méthode non autorisée.'});
  const params=new URL(request.url).searchParams;if([...params.keys()].some(k=>k!=='q')||params.getAll('q').length>1)return fail(400,'Recherche invalide.');
  const row=await get(db,id);if(!row)return reply(404,{error:'Facture introuvable.'});
  return reply(200,await regularizationQuotes(db,document(row),params.get('q')||''));
 }
 if(match[2]==='/regularize-invoice'){
  if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
  const expected=expectedVersion(request),input=await body(request,['quoteId','quoteVersion'],['reason']),row=await get(db,id);
  if(!row)return reply(404,{error:'Facture introuvable.'});
  await regularizeInvoice(db,document(row),expected,{quoteId:input.quoteId,quoteVersion:input.quoteVersion,reason:input.reason},session.email);
  return reply(200,document((await get(db,id))!));
 }
 if(match[2]==='/retire-draft-number'){
  if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
  const expected=expectedVersion(request),input=await body(request,['notTransmitted','reason']),row=await get(db,id);
  if(!row)return reply(404,{error:'Facture introuvable.'});
  await retireInvoiceDraftNumber(db,document(row),expected,{notTransmitted:input.notTransmitted,reason:input.reason},session.email);
  return reply(200,document((await get(db,id))!));
 }
 if(match[2]==='/outlook-sent'){const row=await get(db,id);if(!row)return reply(404,{error:'Facture introuvable.'});return confirmOutlookSent(request,db,document(row),session.email,reply,async()=>document((await get(db,id))!));}
 if(match[2]==='/sent'){const row=await get(db,id);if(!row)return reply(404,{error:'Facture introuvable.'});return declareInvoiceSent(request,db,document(row),session.email,reply,async()=>document((await get(db,id))!));}
 if(match[2]==='/email'){
  const row=await get(db,id);if(!row)return reply(404,{error:'Document introuvable.'});
  if(request.method==='POST'&&document(row).rectification?.replacementId)return fail(409,'Ouvrez la rectification de cette facture.');
  return billingEmail(request,db,env,document(row),session.email,reply);
 }
 if(match[2]==='/quote-versions'||match[2]==='/revise'||match[2]==='/abandon-revision'){
  const row=await get(db,id);if(!row)return reply(404,{error:'Devis introuvable.'});const current=document(row);
  if(match[2]==='/quote-versions'){
   if(request.method!=='GET')return reply(405,{error:'Méthode non autorisée.'});
   const params=new URL(request.url).searchParams;if([...params.keys()].some(k=>k!=='before')||params.getAll('before').length>1)return fail(400,'Page de versions invalide.');
   const before=pageParameter(params,'before',Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER,1);
   return reply(200,await quoteVersions(db,current,before));
  }
  if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
  const expected=expectedVersion(request),input=await body(request,['id','familyVersion','reason']);
  if(match[2]==='/revise'){const result=await createQuoteRevision(db,current,expected,input,session.email);return reply(result.created?201:200,document((await get(db,result.id))!));}
  await abandonQuoteRevision(db,current,expected,input,session.email);return reply(200,document((await get(db,id))!));
 }
 if(match[2]==='/payments'){
  const row=await get(db,id);if(!row)return reply(404,{error:'Facture introuvable.'});
  return billingPaymentRoute(request,db,document(row),session.email,reply,async()=>document((await get(db,id))!));
 }
 if(match[2]==='/engagement'||match[2]?.startsWith('/intervention-report')){
  const row=await get(db,id);if(!row)return fail(404,'Document introuvable.');const current=document(row);
  if(match[2]==='/engagement')return engagementRoute(request,db,env,current,session.email,reply,async()=>document((await get(db,id))!));
  if(current.status!=='issued')return fail(409,'Finalisez la facture avant de créer son relevé.');
  return reportRoute(request,db,env,id,current.data,current.issuance!.number,session.email,reply,match[2].endsWith('.pdf'));
 }
 if(match[2]==='/quote-events'){
  const row=await get(db,id);if(!row)return reply(404,{error:'Devis introuvable.'});
  return billingQuoteRoute(request,db,document(row),session.email,reply,async()=>document((await get(db,id))!));
 }
 if(match[2]==='/issue'||match[2]==='/finalize'){
  if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
  const expected=expectedVersion(request),input=await body(request,match[2]==='/issue'?['id','seriesId']:[]),row=await get(db,id);
  if(!row)return reply(404,{error:'Document introuvable.'});if(row.version!==expected)return conflict();
  const current=document(row);
  if(match[2]==='/issue'){
   if(!uuid(input.id)||(input.seriesId!=='automatic'&&!uuid(input.seriesId)))return fail(400,'Identifiant de finalisation ou de série invalide.');
   if(!current.issuance&&current.data.kind==='invoice'&&!await invoiceChronologyPolicyReady(db))return fail(503,'La mise à jour de la numérotation est en cours. Le brouillon est conservé ; réessayez dans quelques instants.');
   if((current.data.kind==='invoice'||input.seriesId==='automatic')&&current.data.issueDate>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(new Date()))return fail(409,'La date du document ne peut pas être postérieure à aujourd’hui.');
   if(!current.issuance&&current.quote&&(current.quote.revision.abandoned||current.quote.revision.currentId!==current.id))return fail(409,'Cette version du devis a été remplacée ou abandonnée. Ouvrez la version en cours.');
   if(current.numberingReview)return fail(409,'Cette facture possède un ancien numéro de brouillon. Rattachez-la à son devis dans la régularisation.');
   if(!current.issuance&&current.data.creditNote)await validateCredit(db,current.data);
   if(!current.issuance)await preflightIssuance(env,current.data);
   const existingSeries=current.issuance?await db.prepare('SELECT series_id FROM billing_issuances WHERE id=?').bind(current.issuance.id).first<{series_id:string}>():null;
   await reserveIssuance(db,{id:input.id,documentId:id,documentVersion:expected,seriesId:input.seriesId==='automatic'?(existingSeries?.series_id||(current.data.kind==='quote'?current.reservedNumber?.seriesId:null)||await automaticNumberSeries(db,current.data,session.email)):input.seriesId},session.email);
  }else{
   if(!current.issuance)return fail(409,'Réservez le numéro du document avant sa génération.');
   await generateIssuance(db,env,current.issuance.id,session.email);
  }
  return reply(200,document((await get(db,id))!));
 }
 if(match[2]?.startsWith('/files/')){
  if(request.method!=='GET')return reply(405,{error:'Méthode non autorisée.'});
  const row=await get(db,id);if(!row)return reply(404,{error:'Document introuvable.'});
  const current=document(row);if(!current.issuance)return fail(409,'Ce document n’est pas émis.');
  return issuedFile(db,env,current.issuance.id,match[2].slice('/files/'.length),reply);
 }
 if(match[2]==='/preview.pdf'){
  if(request.method!=='GET')return reply(405,{error:'Méthode non autorisée.'});
  const expected=expectedVersion(request),row=await get(db,id);
  if(!row)return reply(404,{error:'Document introuvable.'});
  if(row.version!==expected)return conflict();
  if(row.issuance_json)return fail(409,'Le document est figé. Utilisez son fichier définitif dès qu’il est disponible.');
  return draftPDF(document(row),env,reply);
 }
 if(!match[2]&&request.method==='GET'){
  const row=await get(db,id);return row?reply(200,document(row)):reply(404,{error:'Document introuvable.'});
 }
 if(!match[2]&&request.method==='PUT') {
  const expected=expectedVersion(request),input=await body(request,['data']),before=await get(db,id),p=prepared(preserveAdditionalReferences(input.data,before));
  if(!before)return reply(404,{error:'Document introuvable.'});
  if(before.version!==expected)return conflict();
  const previous=document(before);
  if(previous.data.creditNote)return fail(409,'Modifiez cet avoir depuis son éditeur dédié.');
  if(previous.issuance)return fail(409,'Ce document est figé et ne peut plus être modifié. Créez un document correctif.');
  if(previous.data.kind!==p.data.kind)return fail(400,'Le type du document ne peut pas être modifié.');
  if(previous.regularization){
   if(p.data.references.quoteNumber!==previous.regularization.quoteNumber)return fail(409,'La référence du devis confirmée lors de la régularisation est conservée.');
   if(p.data.clientId!==previous.data.clientId||p.data.buyer.siren!==previous.data.buyer.siren||p.data.buyer.siret!==previous.data.buyer.siret)return fail(409,'Le client de cette facture est conservé lors de la régularisation. Son identité ne peut plus être remplacée.');
  }
  if(previous.quote?.revision.abandoned)return fail(409,'Cette version a été abandonnée. Ouvrez la version en cours.');
  const numbered=await db.prepare('SELECT issuer_siren FROM billing_draft_numbers WHERE document_id=?').bind(id).first<{issuer_siren:string}>();
  if(numbered&&numbered.issuer_siren!==(p.data.seller.siren||p.data.seller.siret.slice(0,9)).replace(/\s/g,''))return fail(409,'Le numéro est réservé pour cet émetteur. Créez un nouveau document pour changer d’émetteur.');
  const old=previous.data.references,refs=p.data.references;
  const changedOrder=old.orderId!==refs.orderId||old.marketId!==refs.marketId;
  const changedService=(['serviceCode','engagement','otherReference'] as const).some(k=>old[k]!==refs[k]);
  if((changedOrder||changedService)&&(refs.orderId||previous.followup?.link)){
   if(!refs.orderId&&changedOrder)return fail(422,'Choisissez un autre engagement pour modifier le rattachement partagé avec le devis.');
   const link=changedOrder?await selectedLink(db,refs.marketId,refs.orderId||''):previous.followup?.link?{...previous.followup.link}:await selectedLink(db,refs.marketId,refs.orderId||'');
   for(const key of ['serviceCode','engagement','otherReference'] as const)if(!changedOrder||refs[key]!==old[key])link[key]=refs[key]||'';
   p.data.references=await linkedReferences(db,refs,link);
   await checkProjectLinks(db,p.data);
   const root=await db.prepare('SELECT root_id FROM billing_link_roots WHERE id=?').bind(id).first<{root_id:string}>();
   await syncLinkedDrafts(db,root!.root_id,previous.followup?.version||0,previous.followup?.title??null,link,session.email,{id,version:expected,data:p.data});
   return reply(200,document((await get(db,id))!));
  }
  await checkProjectLinks(db,p.data);
  const saved=await db.prepare(`UPDATE billing_documents SET version=version+1,data_json=?,totals_json=?,issues_json=?,updated_at=?,updated_by=?
   WHERE id=? AND version=? AND kind=? AND status='draft' AND NOT EXISTS(SELECT 1 FROM billing_issuances WHERE document_id=billing_documents.id) AND NOT EXISTS(SELECT 1 FROM billing_quote_revisions WHERE document_id=billing_documents.id AND abandoned_at IS NOT NULL) AND ${budgetSQL()} RETURNING *`).bind(p.dataJSON,p.totalsJSON,p.issuesJSON,new Date().toISOString(),session.email,id,expected,p.data.kind,...budgetBindings(id,p.data)).first<Row>();
  if(saved)return reply(200,document((await get(db,saved.id))!));
  const capacity=await checkOrderBudget(db,id,p.data);if(capacity.blocked)return fail(422,capacity.message||orderLimitMessage);
  const existing=await get(db,id);if(!existing)return reply(404,{error:'Document introuvable.'});
  if(existing.kind!==p.data.kind)return fail(400,'Le type du document ne peut pas être modifié. Utilisez la conversion du devis.');
  if(document(existing).quote?.revision.abandoned)return fail(409,'Cette version a été abandonnée et reste consultable. Ouvrez la version en cours pour poursuivre.');
  if(existing.issuance_json)return fail(409,'Ce document est figé et ne peut plus être modifié. Créez un document correctif.');
  return conflict();
 }
 if(match[2]==='/convert'&&request.method==='POST') {
  const expected=expectedVersion(request),input=await body(request,['id'],['selection']);
  if(!uuid(input.id)||input.id.toLowerCase()===id)return fail(400,'Identifiant de facture invalide.');
  const targetId=input.id.toLowerCase(),source=await get(db,id);
  if(!source)return reply(404,{error:'Devis introuvable.'});
  if(source.kind!=='quote')return fail(400,'Seul un devis peut être converti en facture.');
  const selectionHash=input.selection===undefined?null:digest(JSON.stringify([id,expected,input.selection]));
  const retry=await get(db,targetId);
  if(retry) {
   if(retry.source_document_id===id&&retry.source_version===expected&&(!selectionHash||retry.create_hash===selectionHash))return reply(200,document(retry));
   return conflict();
  }
  if(source.version!==expected)return conflict();
  const sourceRecord=document(source);
  if(sourceRecord.status!=='issued'||sourceRecord.quote?.state!=='accepted'||!sourceRecord.quote.engagement)return fail(409,'Acceptez le devis puis liez un bon de commande ou un devis signé avant de créer la facture.');
  const sourceData=invoiceSelection(normalizeDraft(JSON.parse(source.data_json)),input.selection),settings=await readSettings(db);
  const commitment=sourceRecord.followup?.link?{...sourceRecord.quote.engagement.details,...sourceRecord.followup.link}:sourceRecord.quote.engagement.details;
  if(commitment)sourceData.references=await linkedReferences(db,sourceData.references,{...commitment,kind:sourceRecord.followup?.link?.kind||sourceRecord.quote.engagement.kind,files:sourceRecord.followup?.link?.files||[]});
  const p=prepared({...sourceData,kind:'invoice',dueDate:'',issueDate:new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(new Date()),paymentMeans:'30',paymentTerms:settings.data.paymentTerms,legalNotes:settings.data.legalNotes,vatDue:settings.data.vatDue,validUntil:'',references:{...sourceData.references,...(document(source).issuance?.number?{quoteNumber:document(source).issuance!.number}:{})},iban:settings.data.iban,bic:settings.data.bic,details:{...blankDocumentDetails(),...sourceData.details,validityMonths:'',returnEmail:settings.data.returnEmail??'cdi@cdinnov.com',interventions:[]}}),stamp=new Date().toISOString();
  let created:Row|null;
  try {
   created=await db.prepare(`INSERT INTO billing_documents(id,kind,status,version,data_json,totals_json,issues_json,create_hash,source_document_id,source_version,created_at,updated_at,created_by,updated_by)
    SELECT ?,'invoice','draft',1,?,?,?,?,id,version,?,?,?,? FROM billing_documents WHERE id=? AND version=? AND kind='quote' AND status='draft' AND ${budgetSQL()}
    ON CONFLICT DO NOTHING RETURNING *`).bind(targetId,p.dataJSON,p.totalsJSON,p.issuesJSON,selectionHash||digest(p.dataJSON),stamp,stamp,session.email,session.email,id,expected,...budgetBindings(targetId,p.data)).first<Row>();
  } catch(error) {
   if(String(error).includes('BILLING_REVISION_INACTIVE'))return fail(409,'Utilisez la version en cours du devis.');
   if(String(error).includes('BILLING_QUOTE_ACCEPTANCE_REQUIRED'))return fail(409,'Enregistrez l’accord du client avant de facturer ce devis émis.');
   if(String(error).includes('BILLING_SOURCE_VERSION'))return conflict();throw error;
  }
  if(created)return reply(201,document((await get(db,created.id))!));
  const existing=await get(db,targetId);
  if(existing?.source_document_id===id&&existing.source_version===expected&&(!selectionHash||existing.create_hash===selectionHash))return reply(200,document(existing));
  const capacity=await checkOrderBudget(db,targetId,p.data);if(capacity.blocked)return fail(422,capacity.message||orderLimitMessage);
  return fail(409,'Ce devis a changé. Actualisez-le avant de créer une nouvelle facture.');
 }
 return reply(405,{error:'Méthode non autorisée.'});
}
