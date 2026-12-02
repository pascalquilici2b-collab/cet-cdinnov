import type {Environment} from './contracts';

/** Return only the configured public health URL, after the caller has checked access. */
export function documentEngineWakeURL(env:Environment):string|null {
 const base=env.BILLING_PDF_SERVICE_URL,key=env.BILLING_PDF_SERVICE_KEY;
 const unavailable=()=>Object.assign(new Error('Le moteur documentaire doit être configuré par l’administrateur.'),{status:503});
 if(typeof base!=='string'||typeof key!=='string'||key.length<32||key.trim()!==key||/[\x00-\x1f\x7f]/.test(key))throw unavailable();
 let url:URL;
 try{url=new URL(base);}catch{throw unavailable();}
 // URL.port normalizes an explicit default port away, so also check the source.
 if(!/^https:\/\/(?:\[[a-f0-9:.]+\]|[a-z0-9.-]+)\/?$/i.test(base)||url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||url.pathname!=='/')throw unavailable();
 if(!url.hostname.startsWith('[')&&!url.hostname.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))throw unavailable();
 if(!url.hostname.endsWith('.onrender.com'))return null;
 url.pathname='/api/health';
 return url.href;
}
