/** Publication contrôlée : API, contrôle, interface, contrôle ; retour arrière en cas d'échec.
 * N'applique jamais de migration et ne modifie ni liaison ni secret. Voir DEPLOYMENT.md. */
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {requiredTables,requiredBindings} from './release-requirements.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export function cloudflare({account,token,base='https://api.cloudflare.com/client/v4',fetcher=fetch}){
  return async(method,route,body)=>{
    const form=body instanceof FormData;
    const response=await fetcher(`${base}/accounts/${account}${route}`,{method,headers:{Authorization:`Bearer ${token}`,...(body&&!form?{'Content-Type':'application/json'}:{})},body:body&&!form?JSON.stringify(body):body});
    const data=await response.json().catch(()=>null);
    if(!response.ok||!data?.success)throw Error(`Cloudflare ${method} ${route} : ${response.status} ${(data?.errors||[]).map(e=>e.message).join(' ; ')}`);
    return data.result;
  };
}

/** Contrôle public, sans compte : aucune donnée métier n'est lue ni écrite. */
export async function smoke({site,index,files={},fetcher=fetch,attempts=8,delay=5000}){
  let problems=[];
  for(let attempt=0;attempt<attempts;attempt++){
    if(attempt)await wait(delay);
    problems=[];
    const read=async route=>{try{return await fetcher(site+route,{redirect:'manual',cache:'no-store'});}catch(error){problems.push(`${route} : ${error.message}`);return null;}};
    const home=await read('/');
    if(home){
      const html=await home.text();
      if(home.status!==200||!html.includes('CDI_PORTAL_START'))problems.push(`/ : ${home.status}, page inattendue`);
      if(!home.headers.get('Content-Security-Policy'))problems.push('/ : politique de sécurité absente');
      if(index&&sha(html)!==sha(index))problems.push('/ : la page servie n’est pas celle du livrable');
    }
    for(const [name,content] of Object.entries(files)){
      const file=await read('/'+name);
      if(file&&(file.status!==200||sha(Buffer.from(await file.arrayBuffer()))!==sha(content)))problems.push(`/${name} : fichier différent du livrable`);
    }
    for(const route of ['/api/v1/session','/api/v1/portal','/api/v1/billing','/api/v1/dashboard']){
      const response=await read(route);
      if(response&&response.status!==401)problems.push(`${route} : ${response.status} au lieu de 401 sans connexion`);
    }
    if(!problems.length)return;
  }
  throw Error('Contrôle en ligne en échec :\n- '+problems.join('\n- '));
}

export async function release({api,script,pages,database,worker,index,files,check,publishPages,log=console.log}){
  // 1. Prérequis : rien n'est modifié tant qu'ils ne sont pas tous réunis.
  const names=async()=>(await api('GET',`/workers/scripts/${script}/settings`)).bindings.map(b=>b.name);
  const bindings=await names();
  const absent=requiredBindings.filter(name=>!bindings.includes(name));
  if(absent.length)throw Error('Liaisons ou secrets absents du Worker : '+absent.join(', '));
  const [{results}]=await api('POST',`/d1/database/${database}/query`,{sql:"SELECT name FROM sqlite_master WHERE type IN ('table','view')"});
  const missing=requiredTables.filter(name=>!results.some(row=>row.name===name));
  if(missing.length)throw Error('Migration non appliquée, tables absentes : '+missing.join(', '));
  await check({});
  const [active]=(await api('GET',`/workers/scripts/${script}/deployments`)).deployments;
  if(active.versions.length!==1)throw Error('Un déploiement progressif est en cours sur le Worker.');
  const previous=active.versions[0].version_id;
  const currentPage=async()=>(await api('GET',`/pages/projects/${pages}`)).canonical_deployment.id;
  const previousPage=await currentPage();
  log(`Version de retour : Worker ${previous}, interface ${previousPage}`);
  // 2. API, puis interface. Tout échec restaure les deux versions précédentes.
  let pagesTouched=false;
  try{
    const form=new FormData();
    form.append('metadata',new Blob([JSON.stringify({main_module:'entry.mjs'})],{type:'application/json'}));
    form.append('entry.mjs',new Blob([worker],{type:'application/javascript+module'}),'entry.mjs');
    await api('PUT',`/workers/scripts/${script}/content`,form);
    const after=await names(),lost=bindings.filter(name=>!after.includes(name));
    if(lost.length)throw Error('Liaisons perdues : '+lost.join(', '));
    await check({});log('API publiée et contrôlée.');
    pagesTouched=true;await publishPages();
    await check({index,files});log('Interface publiée et contrôlée.');
  }catch(error){
    const failures=[],attempt=async action=>{try{await action();}catch(e){failures.push(e.message);}};
    if(pagesTouched)await attempt(async()=>{if(await currentPage()!==previousPage)await api('POST',`/pages/projects/${pages}/deployments/${previousPage}/rollback`);});
    await attempt(()=>api('POST',`/workers/scripts/${script}/deployments`,{strategy:'percentage',versions:[{version_id:previous,percentage:100}],annotations:{'workers/message':'Retour arrière automatique'}}));
    if(!failures.length)await attempt(()=>check({}));
    throw Error(`${error.message}\n${failures.length?'RETOUR ARRIÈRE INCOMPLET, intervention nécessaire : '+failures.join(' ; '):'Versions précédentes restaurées.'}`);
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const need=name=>{const value=process.env[name];if(!value)throw Error(name+' manquant');return value;};
  const root=fileURLToPath(new URL('../',import.meta.url)),dir=path.resolve(need('FRONTEND_ARTIFACT'));
  const account=need('CLOUDFLARE_ACCOUNT_ID'),token=need('CLOUDFLARE_API_TOKEN'),pages='cdinnov-app';
  const names=['platform/workspace-client.js','platform/billing.js','platform/certifications.js','platform/certifications.css'];
  const files=Object.fromEntries(await Promise.all(names.map(async name=>[name,await readFile(path.join(dir,name))])));
  const publishPages=()=>new Promise((resolve,reject)=>{
    const args=['--yes','wrangler@4.177.0','pages','deploy',dir,'--project-name',pages,'--branch','main','--no-bundle'];
    if(process.env.GITHUB_SHA)args.push('--commit-hash',process.env.GITHUB_SHA);
    spawn('npx',args,{stdio:'inherit',cwd:path.join(root,'.build')}).on('error',reject).on('exit',code=>code?reject(Error('Publication de l’interface refusée ('+code+')')):resolve());
  });
  await release({api:cloudflare({account,token}),script:'cet-data',pages,database:'ae76295b-f503-4c8d-9a1c-84e746004cd8',
    worker:await readFile(path.join(root,'.build/entry.mjs')),index:await readFile(path.join(dir,'index.html'),'utf8'),files,publishPages,
    check:options=>smoke({site:'https://app.cdinnov.eu',...options})});
  console.log('Publication terminée.');
}
