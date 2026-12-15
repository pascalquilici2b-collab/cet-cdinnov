import {createHash} from 'node:crypto';
import type {Database,Reply} from './contracts';
import {boundedBody} from './portal';
import {billingId} from './billing-domain';
import {businessCodeTextSQL,nativeCodeSourceSQL,importedCodeSourceSQL} from './billing-business-code-sql.mjs';

const fail=(status:number,message:string):never=>{throw Object.assign(new Error(message),{status});};
const conflict='Une facture ou le code affaire a changé. Actualisez la sélection avant de réessayer.';
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const canonicalRequest=(s:string)=>JSON.stringify(JSON.parse(s).map((r:{key:string;revision:string})=>({key:r.key,revision:r.revision})));
const str=(v:unknown)=>typeof v==='string'?v:'';
const identity=(s:unknown)=>typeof s==='string'&&s.length>0&&s.length<=200&&!/[\p{Cc}]/u.test(s);
type SourceRow={source_kind:'native'|'imported';source_id:string;source_state:string;version:number;draft:number;number:string;title:string;date:string;client_id:string;client_name:string;siren:string;siret:string;amount_minor:string|null;stored_code:string;association_code_id:string|null;association_code:string|null;assigned_at:string|null};
// An issued credit is visible as a deduction for its invoice's code. Draft
// credits and separate credit classifications are never offered for selection.
const codeSources=(includeCredits=false)=>`SELECT 'native' source_kind,d.id source_id,${nativeCodeSourceSQL('d')} source_state,d.version,
 NOT EXISTS(SELECT 1 FROM billing_issuances i WHERE i.document_id=d.id) draft,
 coalesce((SELECT i.number FROM billing_issuances i WHERE i.document_id=d.id),'') number,
 substr(coalesce(nullif(json_extract(d.data_json,'$.title'),''),nullif(json_extract(d.data_json,'$.description'),''),nullif(json_extract(d.data_json,'$.lines[0].description'),''),''),1,400) title,
 coalesce(json_extract(d.data_json,'$.issueDate'),'') date,coalesce(json_extract(d.data_json,'$.clientId'),'') client_id,
 coalesce(json_extract(d.data_json,'$.buyer.name'),'') client_name,coalesce(json_extract(d.data_json,'$.buyer.siren'),'') siren,coalesce(json_extract(d.data_json,'$.buyer.siret'),'') siret,
 CASE WHEN json_extract(d.data_json,'$.creditNote') IS NULL THEN json_extract(d.totals_json,'$.netMinor') ELSE -CAST(json_extract(d.totals_json,'$.netMinor') AS INTEGER) END amount_minor,coalesce(json_extract(d.data_json,'$.references.businessCode'),'') stored_code,
 a.code_id association_code_id,a.code association_code,a.assigned_at
 FROM billing_documents d LEFT JOIN billing_business_code_associations a ON a.source_kind='native' AND a.source_id=coalesce(json_extract(d.data_json,'$.creditNote.invoiceId'),d.id)
 WHERE d.kind='invoice' AND (json_extract(d.data_json,'$.creditNote') IS NULL${includeCredits?" OR EXISTS(SELECT 1 FROM billing_issuances ci JOIN billing_issue_jobs cj ON cj.issuance_id=ci.id WHERE ci.document_id=d.id AND cj.state='ready')":''})
 AND NOT EXISTS(SELECT 1 FROM billing_document_trash t WHERE t.document_id=d.id)
 AND NOT EXISTS(SELECT 1 FROM billing_issuances i JOIN billing_issue_jobs j ON j.issuance_id=i.id WHERE i.document_id=d.id AND j.state<>'ready')
 UNION ALL SELECT 'imported',json_extract(f.data_json,'$.id'),${importedCodeSourceSQL('f')},0,0,
 coalesce(json_extract(f.data_json,'$.number'),''),substr(coalesce(nullif(json_extract(f.data_json,'$.title'),''),nullif(json_extract(f.data_json,'$.label'),''),nullif(json_extract(f.data_json,'$.libelle'),''),nullif(json_extract(f.data_json,'$.description'),''),nullif(json_extract(f.data_json,'$.objet'),''),''),1,400),
 coalesce(json_extract(f.data_json,'$.dateFacture'),''),coalesce(json_extract(f.data_json,'$.clientId'),''),coalesce(json_extract(f.data_json,'$.client'),''),coalesce(json_extract(f.data_json,'$.siren'),json_extract(f.data_json,'$.buyer.siren'),''),coalesce(json_extract(f.data_json,'$.siret'),json_extract(f.data_json,'$.buyer.siret'),''),
 CASE WHEN typeof(json_extract(f.data_json,'$.ht')) IN ('integer','real') AND abs(json_extract(f.data_json,'$.ht'))<90071992547409 THEN CAST(CAST(round(json_extract(f.data_json,'$.ht')*100) AS INTEGER) AS TEXT) ELSE NULL END,
 coalesce(json_extract(f.data_json,'$.code'),''),a.code_id,a.code,a.assigned_at FROM portal_invoices f
 LEFT JOIN billing_business_code_associations a ON a.source_kind='imported' AND a.source_id=json_extract(f.data_json,'$.id')
 WHERE typeof(json_extract(f.data_json,'$.id'))='text' AND length(json_extract(f.data_json,'$.id')) BETWEEN 1 AND 200 AND trim(coalesce(json_extract(f.data_json,'$.nativeDocumentId'),''))=''
 AND NOT EXISTS(SELECT 1 FROM billing_documents d WHERE d.id=json_extract(f.data_json,'$.id'))
 AND (SELECT count(*) FROM portal_invoices other WHERE other.business_id=f.business_id AND json_extract(other.data_json,'$.id')=json_extract(f.data_json,'$.id'))=1`;
const sourcesSQL=codeSources();
const key=(r:SourceRow)=>r.source_kind+':'+r.source_id;
const candidate=(r:SourceRow,canAttach:boolean)=>({key:key(r),revision:digest(r.source_state),number:r.number,title:r.title,date:r.date,client:{id:r.client_id,name:r.client_name,siren:r.siren,siret:r.siret},state:r.source_kind==='imported'?'imported':r.draft?'draft':'issued',amountMinor:r.amount_minor==null?null:String(r.amount_minor),canAttach,...(!canAttach?{businessCode:r.association_code??r.stored_code}:{})});

async function codeRecord(db:Database,id:string){
 const rows=(await db.prepare(`SELECT data_json,${businessCodeTextSQL('c')} code FROM portal_business_codes c WHERE c.business_id=? AND json_extract(c.data_json,'$.id')=?`).bind(id,id).all<{data_json:string;code:string}>()).results;
 if(!rows.length)return fail(404,'Code affaire introuvable. Enregistrez-le avant de rattacher les factures.');
 if(rows.length!==1)return fail(409,'Cet identifiant de code affaire est ambigu. Vérifiez la fiche avant de continuer.');
 const row=rows[0];return {raw:row.data_json,public:{id,code:row.code,revision:digest(row.data_json),record:JSON.parse(row.data_json)}};
}
function pagination(params:URLSearchParams,name:string,fallback:number,max:number,min=0){const value=params.get(name);if(value===null)return fallback;if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)<min||Number(value)>max)return fail(400,'Pagination des factures invalide.');return Number(value);}
const codeNameSQL=(alias='c')=>`coalesce(nullif(json_extract(${alias}.data_json,'$.label'),''),nullif(json_extract(${alias}.data_json,'$.name'),''),nullif(json_extract(${alias}.data_json,'$.nom'),''),'')`;
const searchCodeKey=(v:string)=>v.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').replace(/\s+/g,' ').trim();
type CodeChoiceRow={id:string;code:string;label:string;part1:string|number|null;part2:string|number|null};
const codePart=(v:CodeChoiceRow['part1'])=>v!==null&&String(v).trim()&&Number.isFinite(Number(v))?Number(v):Number.NEGATIVE_INFINITY;
const compareCodes=(a:CodeChoiceRow,b:CodeChoiceRow)=>{
 for(const field of ['part1','part2'] as const){const av=codePart(a[field]),bv=codePart(b[field]);if(av!==bv)return av>bv?-1:1;}
 return a.label.localeCompare(b.label,'fr')||a.id.localeCompare(b.id);
};
const matchesCode=(row:Pick<CodeChoiceRow,'code'|'label'>,q:string)=>!q||searchCodeKey(row.code).includes(q)||searchCodeKey(row.code).replace(/\s/g,'').includes(q.replace(/\s/g,''))||searchCodeKey(row.label).includes(q);

/** Read the selected invoice directly; it need not appear in a recent candidate page. */
export async function billingBusinessCodeAssignment(request:Request,db:Database,reply:Reply):Promise<Response>{
 if(request.method!=='GET')return reply(405,{error:'Méthode non autorisée.'});
 const p=new URL(request.url).searchParams;
 if([...p.keys()].some(k=>!['key','q','limit','offset'].includes(k))||[...new Set(p.keys())].some(k=>p.getAll(k).length!==1)||(p.get('q')||'').length>200)return fail(400,'Recherche des codes affaires invalide.');
 const selected=(p.get('key')||'').match(/^(native|imported):(.+)$/);
 if(!selected||!identity(selected[2])||selected[1]==='native'&&!billingId(selected[2]))return fail(400,'Identifiant de facture invalide.');
 const limit=pagination(p,'limit',20,100,1),offset=pagination(p,'offset',0,1000000),q=(p.get('q')||'').trim();
 const source=await db.prepare(`WITH sources AS (${sourcesSQL}) SELECT * FROM sources WHERE source_kind=? AND source_id=?`).bind(selected[1],selected[2]).first<SourceRow>();
 if(!source)return fail(409,'Cette facture n’est plus disponible pour un rattachement. Actualisez la liste des factures.');
 const canAttach=!String(source.stored_code??'').trim()&&!source.association_code_id,invoice=candidate(source,canAttach);
 if(!canAttach)return reply(200,{invoice,codes:[],total:0,limit,offset});
 // Only small catalogue columns are read for French matching/sorting. Raw records are fetched for this page alone.
 const metadata=(await db.prepare(`SELECT json_extract(c.data_json,'$.id') id,${businessCodeTextSQL('c')} code,${codeNameSQL('c')} label,json_extract(c.data_json,'$.code1') part1,json_extract(c.data_json,'$.code2') part2
 FROM portal_business_codes c WHERE typeof(json_extract(c.data_json,'$.id'))='text' AND length(json_extract(c.data_json,'$.id')) BETWEEN 1 AND 200 AND ${businessCodeTextSQL('c')}<>''
 AND (SELECT count(*) FROM portal_business_codes other WHERE other.business_id=c.business_id AND json_extract(other.data_json,'$.id')=json_extract(c.data_json,'$.id'))=1`).all<CodeChoiceRow>()).results;
 const query=searchCodeKey(q),filtered=metadata.filter(row=>matchesCode(row,query)).sort(compareCodes),page=filtered.slice(offset,offset+limit);
 const raw=page.length?(await db.prepare(`SELECT json_extract(c.data_json,'$.id') id,${businessCodeTextSQL('c')} code,${codeNameSQL('c')} label,c.data_json raw
 FROM portal_business_codes c JOIN json_each(?) selected ON c.business_id=selected.value WHERE json_extract(c.data_json,'$.id')=selected.value AND ${businessCodeTextSQL('c')}<>'' AND (SELECT count(*) FROM portal_business_codes other WHERE other.business_id=c.business_id AND json_extract(other.data_json,'$.id')=json_extract(c.data_json,'$.id'))=1`).bind(JSON.stringify(page.map(row=>row.id))).all<{id:string;code:string;label:string;raw:string}>()).results:[];
 const codes=page.flatMap(row=>{const current=raw.find(r=>r.id===row.id);return current&&matchesCode(current,query)?[{id:current.id,code:current.code,label:current.label,revision:digest(current.raw)}]:[];});
 return reply(200,{invoice,codes,total:filtered.length,limit,offset});
}

/** Facturier authentication is checked by billingRoute before entering this route. */
export async function billingBusinessCodeRoute(request:Request,db:Database,email:string,reply:Reply):Promise<Response>{
 const url=new URL(request.url),tail=url.pathname.slice('/api/v1/billing/business-codes'.length),match=tail.match(/^\/([^/]+)\/invoices$/);
 if(tail==='/invoice-candidates'){
  if(request.method!=='GET')return reply(405,{error:'Méthode non autorisée.'});
  const p=url.searchParams;if([...p.keys()].some(k=>!['q','limit','offset'].includes(k))||[...new Set(p.keys())].some(k=>p.getAll(k).length!==1)||(p.get('q')||'').length>200)return fail(400,'Recherche des factures invalide.');
  const q=(p.get('q')||'').trim(),limit=pagination(p,'limit',20,100,1),offset=pagination(p,'offset',0,1000000);
  const row=await db.prepare(`WITH sources AS (${sourcesSQL}), eligible AS (SELECT * FROM sources WHERE trim(stored_code)='' AND association_code_id IS NULL AND (?='' OR instr(lower(number||' '||title||' '||client_name||' '||date),lower(?))>0)) SELECT (SELECT count(*) FROM eligible) total,(SELECT json_group_array(json(v)) FROM (SELECT json_object('source_kind',source_kind,'source_id',source_id,'source_state',source_state,'version',version,'draft',draft,'number',number,'title',title,'date',date,'client_id',client_id,'client_name',client_name,'siren',siren,'siret',siret,'amount_minor',amount_minor,'stored_code',stored_code) v FROM eligible ORDER BY date DESC,source_kind,source_id LIMIT ? OFFSET ?)) rows_json`).bind(q,q,limit,offset).first<{total:number;rows_json:string}>();
  return reply(200,{items:JSON.parse(row?.rows_json||'[]').map((r:SourceRow)=>candidate(r,true)),total:row?.total||0,limit,offset});
 }
 if(!match)return reply(404,{error:'Accès de rattachement introuvable.'});
 let codeId;try{codeId=decodeURIComponent(match[1]);}catch{return fail(400,'Identifiant de code affaire invalide.');}if(!identity(codeId))return fail(400,'Identifiant de code affaire invalide.');
 if(url.search)return fail(400,'Paramètres de rattachement invalides.');
 if(request.method==='GET'){
  const code=await codeRecord(db,codeId),counts=await db.prepare(`SELECT sum(${businessCodeTextSQL('c')}=?) exact,sum(replace(${businessCodeTextSQL('c')},' ','')=replace(?,' ','')) compact FROM portal_business_codes c`).bind(code.public.code,code.public.code).first<{exact:number;compact:number}>();
  const rows=(await db.prepare(`WITH sources AS (${codeSources(true)}) SELECT * FROM sources WHERE association_code_id=? OR (?<>'' AND association_code_id IS NULL AND ((?=1 AND stored_code=?) OR (?=1 AND replace(stored_code,' ','')=replace(?,' ','')))) ORDER BY date DESC,source_kind,source_id LIMIT 1000`).bind(codeId,code.public.code,counts?.exact===1?1:0,code.public.code,counts?.compact===1?1:0,code.public.code).all<SourceRow>()).results;
  return reply(200,{code:code.public,items:rows.map(r=>candidate(r,false))});
 }
 if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return fail(415,'Format JSON requis.');
 let input:Record<string,unknown>;try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await boundedBody(request,32000)));}catch(e){if(e&&typeof e==='object'&&'status' in e)throw e;return fail(400,'Rattachement JSON invalide.');}
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['id','codeRevision','invoices'].includes(k))||!billingId(input.id)||typeof input.codeRevision!=='string'||!/^[a-f0-9]{64}$/.test(input.codeRevision)||!Array.isArray(input.invoices)||input.invoices.length<1||input.invoices.length>50)return fail(400,'Sélection de factures invalide (1 à 50 maximum).');
 const seen=new Set<string>(),selection=input.invoices.map((item:unknown)=>{
  if(!item||typeof item!=='object'||Array.isArray(item))return fail(400,'Facture sélectionnée invalide.');const r=item as Record<string,unknown>,m=str(r.key).match(/^(native|imported):(.+)$/);
  if(Object.keys(r).some(k=>!['key','revision'].includes(k))||!m||!identity(m[2])||m[1]==='native'&&!billingId(m[2])||typeof r.revision!=='string'||!/^[a-f0-9]{64}$/.test(r.revision)||seen.has(str(r.key)))return fail(400,'Facture sélectionnée invalide ou en double.');seen.add(str(r.key));return {key:str(r.key),revision:r.revision};
 }).sort((a,b)=>a.key.localeCompare(b.key));
 const id=input.id.toLowerCase(),requestJSON=JSON.stringify(selection),existing=await db.prepare('SELECT code_id,request_json,code_record_json,response_json FROM billing_business_code_batches WHERE id=?').bind(id).first<{code_id:string;request_json:string;code_record_json:string;response_json:string}>();
 if(existing){if(existing.code_id!==codeId||canonicalRequest(existing.request_json)!==requestJSON||digest(existing.code_record_json)!==input.codeRevision)return fail(409,'Cet identifiant de rattachement est déjà utilisé pour une autre sélection.');return reply(200,JSON.parse(existing.response_json));}
 const code=await codeRecord(db,codeId);if(code.public.revision!==input.codeRevision)return fail(409,conflict);if(!code.public.code)return fail(422,'Renseignez au moins une composante du code affaire avant de rattacher les factures.');
 const rows=(await db.prepare(`WITH sources AS (${sourcesSQL}) SELECT * FROM sources WHERE (source_kind||':'||source_id) IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(selection.map(r=>r.key))).all<SourceRow>()).results;
 const selected=selection.map(s=>{const row=rows.find(r=>key(r)===s.key);if(!row||row.stored_code.trim()||row.association_code_id||digest(row.source_state)!==s.revision)return fail(409,conflict);return row;});
 const stamp=new Date().toISOString(),response={id,code:{id:codeId,code:code.public.code},attached:selected.map(r=>({key:key(r),...(!r.draft?{}:{version:r.version+1})}))};
 const guardJSON=JSON.stringify(selected.map(r=>({...selection.find(s=>s.key===key(r))!,sourceId:r.source_id,version:r.version,draft:r.source_kind==='native'&&!!r.draft})));
 const linkJSON=JSON.stringify(selected.map(r=>({kind:r.source_kind,id:r.source_id,state:r.source_state})));
 const statements=[
  db.prepare("INSERT INTO billing_business_code_associations(source_kind,source_id,code_id,code,batch_id,source_state,assigned_at,assigned_by) SELECT json_extract(value,'$.kind'),json_extract(value,'$.id'),?,?,?,json_extract(value,'$.state'),?,? FROM json_each(?)").bind(codeId,code.public.code,id,stamp,email,linkJSON),
  db.prepare("UPDATE billing_documents SET version=version+1,data_json=json_set(data_json,'$.references.businessCode',?),updated_at=?,updated_by=? WHERE EXISTS(SELECT 1 FROM json_each(?) r WHERE json_extract(r.value,'$.draft')=1 AND json_extract(r.value,'$.sourceId')=billing_documents.id AND json_extract(r.value,'$.version')=billing_documents.version) AND trim(coalesce(json_extract(data_json,'$.references.businessCode'),''))='' AND NOT EXISTS(SELECT 1 FROM billing_issuances i WHERE i.document_id=billing_documents.id)").bind(code.public.code,stamp,email,guardJSON)
 ];
 // The final insert validates the entire selection. Its deferred FK resolves all earlier links together.
 statements.push(db.prepare('INSERT INTO billing_business_code_batches(id,code_id,code,code_record_json,request_json,response_json,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)').bind(id,codeId,code.public.code,code.raw,guardJSON,JSON.stringify(response),stamp,email));
 try{await db.batch(statements);}catch(e){
  const retry=await db.prepare('SELECT code_id,request_json,code_record_json,response_json FROM billing_business_code_batches WHERE id=?').bind(id).first<{code_id:string;request_json:string;code_record_json:string;response_json:string}>();
  if(retry&&retry.code_id===codeId&&digest(retry.code_record_json)===input.codeRevision&&canonicalRequest(retry.request_json)===requestJSON)return reply(200,JSON.parse(retry.response_json));
  if(/BILLING_BUSINESS_CODE|BILLING_TRASH|BILLING_DOCUMENT_RESERVED|UNIQUE constraint/.test(String(e)))return fail(409,conflict);throw e;
 }
 return reply(201,response);
}
