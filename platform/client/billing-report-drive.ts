import {outlookConfig} from '../microsoft-outlook-config';
import type {ReportSearchScope,ReportSource} from '../billing-report-assist';
import {hasConflictingReportProject,normalizeReportIdentity,projectReference,reportDatesInText,reportSubjectHasWorkTopic,validateReportSearchScope} from '../billing-report-scope';
import {readReportDriveDocument,reportFolderSources,type ReportLocalDocument} from './billing-report-local';
import {disconnectDriveAccess,driveOwner,openDriveAccess,waitForDrive,type DriveTransport} from './billing-report-drive-access';
export {connectReportDrive} from './billing-report-drive-access';

export interface ReportDriveFolder {id:string;name:string}
export interface ReportDriveProgress {phase:'metadata'|'reading';files:number;read:number;total?:number}
interface Item extends ReportDriveFolder {
 folder?:{childCount?:number};file?:{mimeType?:string};package?:object;remoteItem?:object;deleted?:object;
 size?:number;eTag?:string;lastModifiedDateTime?:string;webUrl?:string;parentReference?:{id?:string;path?:string;driveId?:string};
 '@microsoft.graph.downloadUrl'?:string;
}
interface Page {value:Item[];'@odata.nextLink'?:string}
type Access=Awaited<ReturnType<typeof openDriveAccess>>;
const fields='id,name,size,folder,file,package,remoteItem,deleted,eTag,lastModifiedDateTime,parentReference';
const fileTypes=/\.(pdf|docx|xlsx|txt|csv)$/i;
export const REPORT_DRIVE_LIMITS={pages:6,folderDepth:3,pageSize:40,files:4,bytes:6*1024*1024,fileBytes:3*1024*1024,deadlineMs:25_000};
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9!_~.{}-]{1,250}$/.test(id)&&id!=='.'&&id!=='..';
const validFolder=(item:unknown):item is ReportDriveFolder=>!!item&&typeof item==='object'&&'id' in item&&validId(item.id)&&'name' in item&&typeof item.name==='string'&&item.name.length>0&&item.name.length<=300;
const isFolder=(item:Item)=>validFolder(item)&&!!item.folder&&!item.remoteItem&&!item.deleted&&!item.package;
function bindingKey(ownerId:string,projectKey:string){
 if(!projectKey.trim()||projectKey.length>1000)throw new Error('Choisissez un projet avant de lier le dossier OneDrive.');
 return 'cdi.report.folder.v1/'+[outlookConfig.tenantId,ownerId,projectKey].map(encodeURIComponent).join('/');
}
// Only the selected folder name and opaque item ID are persisted. File data and
// preauthenticated links never enter storage. Memory fallback handles blocked storage.
const memoryBindings=new Map<string,ReportDriveFolder>();
function binding(key:string){
 try{const item=JSON.parse(localStorage.getItem(key)||'null');return validFolder(item)?{id:item.id,name:item.name}:null;}
 catch{return memoryBindings.get(key)||null;}
}
function saveBinding(key:string,item:ReportDriveFolder|null){
 try{if(item)localStorage.setItem(key,JSON.stringify(item));else localStorage.removeItem(key);}
 catch{if(item)memoryBindings.set(key,item);else memoryBindings.delete(key);}
}
const caches=new WeakMap<DriveTransport,{lifetime:AbortSignal;documents:Map<string,ReportLocalDocument>}>();
function cacheFor(transport:DriveTransport,access:Access){
 const previous=caches.get(transport);if(previous?.lifetime===access.lifetime)return previous.documents;
 previous?.documents.clear();
 const documents=new Map<string,ReportLocalDocument>();access.lifetime.addEventListener('abort',()=>documents.clear(),{once:true});
 caches.set(transport,{lifetime:access.lifetime,documents});return documents;
}
function itemPath(id:string){if(!validId(id))throw new Error('Identifiant OneDrive invalide.');return '/me/drive/items/'+encodeURIComponent(id);}
const folderPath=(id:string|null)=>id?itemPath(id):'/me/drive/root';
function pageCursor(raw:unknown,path:string){
 if(raw===undefined)return undefined;
 if(typeof raw!=='string'||raw.length>10000)throw new Error('Pagination OneDrive invalide.');
 const url=new URL(raw);
 if(url.origin!=='https://graph.microsoft.com'||url.username||url.password||url.hash||url.pathname!=='/v1.0'+path||!url.search)throw new Error('Pagination OneDrive invalide.');
 return url.href;
}
async function items(access:Access,path:string,cursor?:string,sortByName=false,signal?:AbortSignal){
 const next=cursor?pageCursor(cursor,path):undefined;
 const query=next?new URL(next).search:'?$select='+fields+'&$top='+REPORT_DRIVE_LIMITS.pageSize+(sortByName?'&$orderby=name':'');
 const page=await access.get<Page>(path+query,signal);
 if(!Array.isArray(page.value)||page.value.length>REPORT_DRIVE_LIMITS.pageSize)throw new Error('Liste OneDrive invalide.');
 return {entries:page.value.filter((item):boolean=>validFolder(item)),cursor:pageCursor(page['@odata.nextLink'],path)};
}
export async function reportDriveStatus(transport:DriveTransport,projectKey:string){
 const owner=await driveOwner(transport);
 return owner?{email:owner.email,folder:projectKey.trim()?binding(bindingKey(owner.id,projectKey)):null}:null;
}
export async function disconnectReportDrive(transport:DriveTransport){await disconnectDriveAccess(transport);caches.get(transport)?.documents.clear();}
export async function listReportDriveFolders(transport:DriveTransport,parentId:string|null,cursor?:string,signal=AbortSignal.timeout(20000)){
 const access=await openDriveAccess(transport,signal);
 const page=await items(access,folderPath(parentId)+'/children',cursor,true);
 await access.verify();return {folders:page.entries.filter(isFolder).map(({id,name})=>({id,name})),cursor:page.cursor};
}
export async function setReportDriveFolder(transport:DriveTransport,projectKey:string,folder:ReportDriveFolder|null){
 const access=await openDriveAccess(transport,AbortSignal.timeout(20000)),key=bindingKey(access.ownerId,projectKey);
 let selected:ReportDriveFolder|null=null;
 if(folder){
  const item=await access.get<Item>(itemPath(folder.id)+'?$select=id,name,folder,remoteItem,deleted,package');
  if(item.id!==folder.id||!isFolder(item))throw new Error('Choisissez un dossier de votre OneDrive professionnel.');
  selected={id:item.id,name:item.name};
 }
 await access.verify();saveBinding(key,selected);cacheFor(transport,access).clear();
}
function score(scope:ReportSearchScope,item:Item){
 const name=normalizeReportIdentity(item.name);
 if(hasConflictingReportProject(scope,item.name)||/\breleves? (?:d )?(?:intervention|amo)\b/.test(name))return -1;
 const dates=reportDatesInText(item.name),matchingDate=dates.some(date=>date>=scope.start&&date<=scope.end);
 const modified=item.lastModifiedDateTime?.slice(0,10)||'';
 return (projectReference(scope,item.name)?5:0)+(reportSubjectHasWorkTopic(name)||/\b(?:rapports?|comites?|compte rendu|reunions?|suivi|depot|saisie|pieces justificatives|convention|cahier des charges|calendrier|pv|verbale|rp\d?|r\d|ami|livrable|support|convention)\b/.test(name)?12:0)+(matchingDate?10:0)+(modified>=scope.start&&modified<=scope.end?2:0);
}
function referencedFiles(names:readonly string[]){
 const unique=new Map<string,string>();
 for(const name of names.slice(0,40)){
  if(typeof name!=='string')continue;
  const clean=name.trim().normalize('NFC');
  if(clean.length<5||clean.length>160||!fileTypes.test(clean)||/[\u0000-\u001f\u007f\/\\:?*<>"|@#]/.test(clean))continue;
  unique.set(clean.toLowerCase(),clean);if(unique.size>=8)break;
 }
 return unique;
}
function suitableFile(item:Item){
 return !!item.file&&!item.folder&&!item.remoteItem&&!item.deleted&&!item.package&&fileTypes.test(item.name)&&Number.isSafeInteger(item.size)&&item.size!>0&&item.size!<=REPORT_DRIVE_LIMITS.fileBytes;
}
function pathSegments(path:unknown):string[]|null{
 if(typeof path!=='string')return null;
 const match=/^\/(?:drive|me\/drive|drives\/[^/]+)\/root:(?:\/(.*))?$/.exec(path);
 if(!match)return null;
 try{
  const parts=(match[1]||'').split('/').filter(Boolean).map(part=>decodeURIComponent(part).normalize('NFC'));
  return parts.some(part=>part==='.'||part==='..'||/[\/\\]/.test(part))?null:parts;
 }catch{return null;}
}
/** Search hits and shortcuts can refer to other physical folders. Establish the
 * actual ancestry using Graph metadata, then repeat against the fresh item. */
function inside(root:Item,item:Item,scope:ReportSearchScope){
 const parent=item.parentReference,rootParent=root.parentReference;
 if(!parent?.id||!rootParent||rootParent.driveId&&parent.driveId!==rootParent.driveId)return false;
 const rootPath=pathSegments(rootParent.path),itemPath=pathSegments(parent.path);
 if(rootPath&&itemPath){
  const prefix=[...rootPath,root.name.normalize('NFC')];
  if(prefix.length>itemPath.length||prefix.some((part,i)=>part.toLowerCase()!==itemPath[i].toLowerCase()))return false;
  // Ancestors above the chosen folder can be shared across projects. Below
  // it, a named rival project overrides the folder's contextual evidence.
  if(itemPath.slice(prefix.length).some(part=>hasConflictingReportProject(scope,part)))return false;
  if(prefix.length===itemPath.length)return parent.id===root.id;
  return !!rootParent.driveId&&rootParent.driveId===parent.driveId;
 }
 return parent.id===root.id;
}
function evictItem(documents:Map<string,ReportLocalDocument>,folder:string,id:string,keep?:string){
 const prefix=JSON.stringify([folder,id]).slice(0,-1)+',';
 for(const key of documents.keys())if(key.startsWith(prefix)&&key!==keep)documents.delete(key);
}
function sameVersion(first:Item,next:Item){
 return suitableFile(next)&&next.id===first.id&&next.parentReference?.id===first.parentReference?.id&&first.name===next.name&&next.size===first.size
  &&!!first.eTag&&next.eTag===first.eTag;
}
function status(error:unknown){return error&&typeof error==='object'&&'status' in error?error.status:undefined;}
function sessionChanged(error:unknown){return error&&typeof error==='object'&&'code' in error&&error.code==='REPORT_SESSION_CHANGED';}

export async function searchReportDrive(transport:DriveTransport,projectKey:string,input:ReportSearchScope,caller:AbortSignal,onProgress?:(p:ReportDriveProgress)=>void,onWarning?:(s:string)=>void,fileHints:readonly string[]=[]):Promise<ReportSource[]>{
 const scope=validateReportSearchScope(input),deadline=AbortSignal.timeout(REPORT_DRIVE_LIMITS.deadlineMs),signal=AbortSignal.any([caller,deadline]);
 const access=await openDriveAccess(transport,signal),key=bindingKey(access.ownerId,projectKey),linked=binding(key);
 if(!linked)throw new Error('Liez un dossier OneDrive à ce projet.');
 const bindingChanged=()=>binding(key)?.id!==linked.id;
 const check=()=>{caller.throwIfAborted();access.lifetime.throwIfAborted();if(bindingChanged())throw new Error('Le dossier OneDrive rattaché a changé. Relancez la recherche.');};
 const cache=cacheFor(transport,access),sources=new Map<string,ReportSource>(),warnings=new Set<string>();
 const candidates=new Map<string,Item>(),directories=[{id:linked.id,depth:0}],visited=new Set<string>();
 let pages=0,read=0,remaining=REPORT_DRIVE_LIMITS.bytes;
 const progress=(phase:ReportDriveProgress['phase'],total?:number)=>onProgress?.({phase,files:candidates.size,read,...(total===undefined?{}:{total})});
 const hints=referencedFiles(fileHints);
 const priority=(item:Item)=>{
  const rank=score(scope,item);
  return rank<0?rank:rank+(hints.has(item.name.normalize('NFC').toLowerCase())?32:0);
 };
 const eligible=(item:Item)=>suitableFile(item)&&priority(item)>=5;
 try{
  check();const root=await access.get<Item>(itemPath(linked.id)+'?$select=id,name,folder,remoteItem,deleted,package,parentReference');
  if(!isFolder(root)||root.id!==linked.id)throw new Error('Le dossier OneDrive lié est indisponible.');
  if(hasConflictingReportProject(scope,root.name))throw new Error('Le dossier OneDrive désigne un autre projet. Vérifiez le rattachement.');
  progress('metadata');
  // Breadth first, with two pages initially reserved for keyword searches
  // inside the linked subtree, even when its first directory is enormous.
  const nextPages:{id:string;path:string;cursor:string;depth:number}[]=[];
  const metadataLimit=AbortSignal.timeout(6000);
  try{
  while((directories.length||nextPages.length)&&pages<REPORT_DRIVE_LIMITS.pages-2){
   const directory=directories.shift();
   if(directory&&visited.has(directory.id))continue;
   if(directory)visited.add(directory.id);
   const job=directory?{id:directory.id,path:itemPath(directory.id)+'/children',cursor:undefined,depth:directory.depth}:nextPages.shift()!;
   const page=await items(access,job.path,job.cursor,false,metadataLimit);pages++;
   for(const item of page.entries){
    if(item.parentReference?.id!==job.id||!inside(root,item,scope))continue;
    if(eligible(item))candidates.set(item.id,item);
    if(isFolder(item)&&job.depth<REPORT_DRIVE_LIMITS.folderDepth&&!hasConflictingReportProject(scope,item.name))directories.push({id:item.id,depth:job.depth+1});
   }
   if(page.cursor)nextPages.push({id:job.id,path:job.path,cursor:page.cursor,depth:job.depth});
   progress('metadata');
  }
  const partial=directories.length>0||nextPages.length>0;
  if(partial)warnings.add('Dossier volumineux : recherche ciblée sur les documents du projet. Vous pouvez lier un sous-dossier plus précis.');
  const discovered=new Set([...candidates.values()].map(item=>item.name.normalize('NFC').toLowerCase()));
  const missing=[...hints].filter(([key])=>!discovered.has(key)).map(([,name])=>name);
  if(partial||missing.length){
   const queries=[...missing,...(partial?['rapport','comité']:[])].slice(0,2);
   for(const query of queries){
    const literal=encodeURIComponent(query.replace(/'/g,"''"));
    const path=itemPath(linked.id)+"/search(q='"+literal+"')";
    try{const page=await items(access,path,undefined,false,metadataLimit);for(const item of page.entries)if(inside(root,item,scope)&&eligible(item))candidates.set(item.id,item);}
    catch(e){if(metadataLimit.aborted||signal.aborted||status(e)===401||sessionChanged(e))throw e;warnings.add('Une recherche ciblée OneDrive n’a pas abouti.');}
    progress('metadata');
   }
  }
  }catch(e){if(signal.aborted||!metadataLimit.aborted)throw e;warnings.add('Le repérage OneDrive est partiel. Les fichiers déjà identifiés sont prioritaires.');}
  const ranked=[...candidates.values()].sort((a,b)=>priority(b)-priority(a)||a.size!-b.size!||a.id.localeCompare(b.id));
  const picks=ranked.slice(0,REPORT_DRIVE_LIMITS.files);if(picks.length<ranked.length)warnings.add('Seuls les fichiers OneDrive les mieux classés ont été sélectionnés.');
  progress('reading',picks.length);
  for(const item of picks){
   check();signal.throwIfAborted();
   try{
    // Revalidate access and version on every run, including cache hits. Keep
    // short-lived download URLs only in this iteration and send no OAuth token to SharePoint.
    const detailPath=itemPath(item.id)+'?$select='+fields+',webUrl,@microsoft.graph.downloadUrl';
    const current=await access.get<Item>(detailPath);
    if(!inside(root,current,scope)||!sameVersion(item,current)){evictItem(cache,linked.id,item.id);warnings.add('Un document OneDrive déplacé ou modifié en cours de recherche a été écarté.');continue;}
    const cacheKey=JSON.stringify([linked.id,item.id,current.eTag]);evictItem(cache,linked.id,item.id,cacheKey);
    let document=current.eTag?cache.get(cacheKey):undefined;
    if(!document){
     if(item.size!>remaining){warnings.add('La limite de lecture des fichiers OneDrive a été atteinte.');continue;}
     remaining-=item.size!;
     const url=current['@microsoft.graph.downloadUrl'];if(typeof url!=='string'||!current.webUrl)throw new Error('Fichier indisponible.');
     const raw=await access.download(url,current.webUrl,item.size!);
     if(raw.length!==item.size)throw new Error('Fichier incomplet.');
     document=await waitForDrive(readReportDriveDocument(new File([raw],current.name,{type:current.file?.mimeType}),signal),signal);
     const verified=await access.get<Item>(itemPath(item.id)+'?$select='+fields);
     if(!inside(root,verified,scope)||!sameVersion(current,verified)){evictItem(cache,linked.id,item.id);warnings.add('Un document OneDrive modifié pendant sa lecture a été écarté.');continue;}
     check();
     if(current.eTag){while(cache.size>=12)cache.delete(cache.keys().next().value!);cache.set(cacheKey,document);}
    }
    const parts=await reportFolderSources([document],scope,signal,{kind:'folder',reference:scope.project});
    check();for(const part of parts){const id='drive:'+part.id.replace(/^file:/,'');if(!sources.has(id))sources.set(id,{...part,id});}
   }catch(e){
    check();if(signal.aborted||sessionChanged(e)||status(e)===401)throw e;
    if([401,403,404,410].includes(Number(status(e))))evictItem(cache,linked.id,item.id);
    warnings.add(status(e)===403||status(e)===404?'Une pièce OneDrive n’est plus accessible.':'Une pièce OneDrive incomplète ou illisible a été ignorée.');
   }finally{read++;progress('reading',picks.length);}
  }
 }catch(e){check();if(!deadline.aborted){if([401,403,404,410].includes(Number(status(e))))cache.clear();throw e;}warnings.add('Le délai de lecture OneDrive est atteint. Les extraits déjà vérifiés sont disponibles.');}
 check();
 // This final check has its own budget when the document-reading deadline expires.
 await access.verify(AbortSignal.any([caller,AbortSignal.timeout(10000)]));check();
 for(const warning of warnings)onWarning?.(warning);
 return [...sources.values()].slice(0,30);
}
