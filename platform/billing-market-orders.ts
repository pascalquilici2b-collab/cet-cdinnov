import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import type {Database,Reply,Statement} from './contracts';
import type {Market,MarketOrder} from './client/markets-contracts';
import {validateMarket,validateProjects} from '../marches/domain.mjs';
import {MAX_FILE,MAX_MARKET,bytes,fileType} from '../marches/document-storage.mjs';
import {linkedEngagements} from './billing-engagement-tracking';
import {projectMarketIds} from './project-links';

const fail=(status:number,message:string):never=>{throw Object.assign(new Error(message),{status});};
const key=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLocaleLowerCase('fr').replace(/\s+/g,' ');
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(value);
const validId=(value:unknown):value is string=>typeof value==='string'&&/^[-\w]{1,80}$/.test(value);
const orderEntries=(market:Market)=>[
 ...(market.orders||[]).map(order=>({order,projectId:''})),
 ...(market.projects||[]).flatMap(project=>(project.orders||[]).map(order=>({order,projectId:project.id})))
];
// Include archived and linked orders: a historical reference must not silently
// acquire another identity or change how old invoices consume a commitment.
const limitsSnapshot=`SELECT coalesce(json_group_array(json_object('id',order_id,'reference',reference,'amount',limit_minor)),'[]') AS snapshot FROM (SELECT * FROM billing_order_limits WHERE market_id=? ORDER BY order_id)`;
const quotaMessage='Limite atteinte : 50 pièces ou 50 Mo par marché.';
const duplicateMessage='Un bon porte déjà cette référence dans ce marché. Vérifiez le bon existant dans Bons de commande.';

/** Called only after the billing session and facturier access checks. */
export async function createMarketOrder(request:Request,db:Database,marketId:string,email:string,reply:Reply){
 if(!validId(marketId))return fail(404,'Marché introuvable.');
 if(request.method!=='POST')return reply(405,{error:'Méthode non autorisée.'});
 if(new URL(request.url).search)return fail(400,'Paramètres de création invalides.');
 if(!request.headers.get('content-type')?.startsWith('multipart/form-data'))return fail(415,'Envoi multipart requis.');
 const body=await bytes(request,MAX_FILE+700000);
 let form:FormData;
 try{form=await new Response(new Uint8Array(body),{headers:{'Content-Type':request.headers.get('content-type')!}}).formData();}catch{return fail(400,'Envoi de bon de commande invalide.');}
 for(const field of form.keys())if(!['order','file','text'].includes(field)||form.getAll(field).length!==1)return fail(400,'Envoi de bon de commande invalide.');
 const raw=form.get('order');
 if(typeof raw!=='string'||raw.length>12000)return fail(400,'Bon de commande invalide.');
 let input:Record<string,unknown>;
 try{input=JSON.parse(raw);}catch{return fail(400,'Bon de commande invalide.');}
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['id','projectId','reference','date','amountMinor','notes','serviceCode','engagement','otherReference'].includes(k))||!uuid(input.id))return fail(400,'Bon de commande invalide.');
 const projectId=input.projectId??'';
 if(projectId!==''&&!validId(projectId))return fail(400,'Projet invalide.');
 let order:MarketOrder;
 try{order=validateProjects([{id:'create',name:'Création de commande',orders:[{...input,documentId:'',archived:false}]}])[0].orders[0];}catch(error){return fail(400,(error as Error).message);}
 const file=form.get('file'),rawText=form.get('text');
 if(rawText!==null&&typeof rawText!=='string')return fail(400,'Texte de pièce invalide.');
 const extracted=(rawText||'').slice(0,150000);
 let attachment:{content:Buffer;name:string;sha256:string}|null=null;
 if(file!==null){
  if(typeof file==='string'||!file.size||file.size>MAX_FILE)return fail(413,'Choisissez un PDF non vide de 5 Mo maximum.');
  const content=Buffer.from(await file.arrayBuffer()),name=file.name.replace(/[\\/\u0000-\u001f]/g,'_').slice(0,220)||'piece.pdf';
  if(fileType(name,content)!=='application/pdf')return fail(415,'Choisissez un fichier PDF valide.');
  attachment={content,name,sha256:createHash('sha256').update(content).digest('hex')};
 }
 const comparable=(value:MarketOrder)=>JSON.stringify([value.reference,value.date,value.amountMinor,value.notes,...['serviceCode','engagement','otherReference'].map(k=>value[k as keyof MarketOrder]||'')]);

 for(let attempt=0;attempt<3;attempt++){
  const current=await db.prepare('SELECT payload,version FROM markets WHERE id=?').bind(marketId).first<{payload:string;version:number}>();
  if(!current)return fail(404,'Marché introuvable.');
  const market=JSON.parse(current.payload) as Market;
  if(market.status==='archived')return fail(409,'Le marché archivé ne peut plus recevoir de bons de commande.');
  const native=projectId?market.projects?.find(p=>p.id===projectId):null;
  let shared:{market_id:string;data_json:string;owner_version:number}|null=null;
  if(projectId&&!native){
   shared=await db.prepare("SELECT p.market_id,p.data_json,m.version AS owner_version FROM commercial_projects p JOIN markets m ON m.id=p.market_id WHERE p.id=? AND p.archived=0 AND json_extract(m.payload,'$.status')<>'archived'").bind(projectId).first();
   if(!shared||!projectMarketIds(shared.market_id,JSON.parse(shared.data_json)).includes(marketId))return fail(422,'Ce projet actif ne fait pas partie du marché sélectionné.');
  }
  if(native?.archived)return fail(409,'Ce projet est archivé.');
  const entries=orderEntries(market),existing=entries.find(e=>e.order.id===order.id);
  if(existing){
   const attached=existing.order.documentId?await db.prepare('SELECT sha256 FROM market_documents WHERE id=? AND market_id=?').bind(existing.order.documentId,marketId).first<{sha256:string}>():null;
   const sameTarget=existing.projectId===(native?projectId:'');
   if(existing.order.archived||!sameTarget||comparable(existing.order)!==comparable(order)||(attachment?.sha256||'')!==(attached?.sha256||''))return fail(409,'Cette tentative a déjà créé un autre bon de commande. Actualisez la liste.');
   return reply(200,{order:existing.order,projectId});
  }
  const [linked,limits]=await Promise.all([
   linkedEngagements(db,marketId),
   db.prepare(limitsSnapshot).bind(marketId).first<{snapshot:string}>()
  ]);
  if(entries.some(e=>key(e.order.reference)===key(order.reference))||linked.some(e=>e.kind==='order'&&(e.orderId===order.id||key(e.reference||'')===key(order.reference))))return fail(409,duplicateMessage);
  // The SQL projection also includes commercial follow-up links that may no
  // longer coincide with an archived quote's original commitment metadata.
  const projected=JSON.parse(limits!.snapshot) as {id:string;reference:string}[];
  if(projected.some(o=>o.id===order.id||key(o.reference||'')===key(order.reference)))return fail(409,duplicateMessage);
  const documents=(await db.prepare('SELECT id,sha256,size FROM market_documents WHERE market_id=?').bind(marketId).all<{id:string;sha256:string;size:number}>()).results;
  const sameFile=attachment?documents.find(d=>d.sha256===attachment.sha256):null;
  if(attachment&&!sameFile&&(documents.length>=50||documents.reduce((n,d)=>n+d.size,0)+attachment.content.length>MAX_MARKET))return fail(413,quotaMessage);
  const documentId=attachment?(sameFile?.id||crypto.randomUUID()):'';
  const added={...order,documentId},next=structuredClone(market);
  if(native)(next.projects!.find(p=>p.id===projectId)!.orders||=[]).push(added);else(next.orders||=[]).push(added);
  // Validate the aggregate, but persist the additive snapshot itself. A future
  // field unknown to this validator must not disappear from unrelated records.
  try{validateMarket(next,[...documents,...(attachment&&!sameFile?[{id:documentId}]:[])]);}catch(error){return fail(400,(error as Error).message);}
  const payload=JSON.stringify(next);
  if(new TextEncoder().encode(payload).length>1500000)return fail(413,'Le marché est trop volumineux. Réduisez ses pièces ou son contenu avant de réessayer.');
  const stamp=new Date().toISOString(),guardId=crypto.randomUUID();
  const conditions=['EXISTS(SELECT 1 FROM markets WHERE id=? AND version=? AND payload=?)',`(${limitsSnapshot})=?`];
  const params:unknown[]=[marketId,current.version,current.payload,marketId,limits!.snapshot];
  if(shared){conditions.push('EXISTS(SELECT 1 FROM commercial_projects p JOIN markets m ON m.id=p.market_id WHERE p.id=? AND p.market_id=? AND p.archived=0 AND p.data_json=? AND m.version=?)');params.push(projectId,shared.market_id,shared.data_json,shared.owner_version);}
  const statements:Statement[]=[
   db.prepare(`INSERT INTO billing_market_order_writes(id,valid,capacity) VALUES(?,${conditions.join(' AND ')},1)`).bind(guardId,...params),
   db.prepare('UPDATE markets SET payload=?,version=version+1,updated_at=?,updated_by=? WHERE id=? AND version=?').bind(payload,stamp,email,marketId,current.version)
  ];
  if(attachment&&!sameFile){
   statements.push(db.prepare('INSERT INTO market_documents(id,market_id,name,kind,mime,size,sha256,uploaded_at,uploaded_by,extracted_text) VALUES(?,?,?,\'order\',\'application/pdf\',?,?,?,?,?)').bind(documentId,marketId,attachment.name,attachment.content.length,attachment.sha256,stamp,email,extracted));
   for(let offset=0,sequence=0;offset<attachment.content.length;offset+=131072,sequence++)statements.push(db.prepare('INSERT INTO market_document_chunks(document_id,sequence,data) VALUES(?,?,?)').bind(documentId,sequence,attachment.content.subarray(offset,offset+131072).toString('base64')));
  }
  // Adding a reference can attach pre-existing invoices to the new order. Check
  // its effective capacity after the mutation, inside the same transaction.
  statements.push(db.prepare(`UPDATE billing_market_order_writes SET capacity=NOT EXISTS(SELECT 1 FROM billing_order_limits l WHERE l.market_id=? AND l.order_id=? AND l.limit_minor IS NOT NULL AND coalesce((SELECT sum(a.amount_minor) FROM billing_order_allocations a WHERE a.market_id=l.market_id AND a.order_id=l.order_id),0)>l.limit_minor) WHERE id=?`).bind(marketId,order.id,guardId),db.prepare('DELETE FROM billing_market_order_writes WHERE id=?').bind(guardId));
  try{await db.batch(statements);}catch(error){
   const message=String(error);
   if(message.includes('BILLING_MARKET_ORDER_CAPACITY'))return fail(422,'Le montant de ce bon est inférieur aux factures déjà rattachées à sa référence. Vérifiez le montant avant de créer le bon.');
   if(message.includes('market_document_quota'))return fail(413,quotaMessage);
   if(message.includes('market_archived'))return fail(409,'Le marché vient d’être archivé. Le bon n’a pas été ajouté.');
   if(/BILLING_MARKET_ORDER_CONFLICT|market_documents.market_id, market_documents.sha256/.test(message))continue;
   throw error;
  }
  return reply(201,{order:added,projectId});
 }
 return fail(409,'Le marché a changé pendant la création. Votre saisie est conservée ; réessayez.');
}
