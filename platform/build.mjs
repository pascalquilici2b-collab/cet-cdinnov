import {withSessionStyles} from './session-styles.mjs';
import {createRequire} from 'node:module';
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {secureHtml,secureHtmlFile} from './security-policy.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const require=createRequire(process.env.MARCHES_BUILD_PACKAGE||new URL('../package.json',import.meta.url));
const {build}=require('esbuild');
const output=process.env.CDI_BUILD_OUTPUT||path.join(root,'.build');
await mkdir(output,{recursive:true});
await copyFile(path.join(root,'facturx-service/cdi_facturx/assets/fonts/DejaVuSans.ttf'),path.join(root,'platform/pdf-editor-font.ttf'));
await copyFile(path.join(root,'facturx-service/cdi_facturx/assets/fonts/LICENSE-DejaVu.txt'),path.join(root,'platform/pdf-editor-font-LICENSE.txt'));
// Ship the PDF writer locally so expense previews work without a third-party CDN.
const jspdfRoot=path.dirname(require.resolve('jspdf/package.json'));
await copyFile(path.join(jspdfRoot,'dist/jspdf.umd.min.js'),path.join(root,'platform/jspdf.umd.min.js'));
await copyFile(path.join(jspdfRoot,'LICENSE'),path.join(root,'platform/jspdf-LICENSE.txt'));
await build({absWorkingDir:root,entryPoints:[path.join(root,'platform/worker.ts')],outfile:path.join(output,'entry.mjs'),bundle:true,platform:'node',format:'esm',target:'es2022'});
await build({absWorkingDir:root,entryPoints:[path.join(root,'platform/client/workspace-client.ts')],outfile:path.join(root,'platform/workspace-client.js'),bundle:true,platform:'browser',format:'iife',globalName:'CDIPlatform',target:'es2022'});
await build({absWorkingDir:root,entryPoints:[...['dashboard','finance','billing','personnel','agenda','markets','stamping','rh','mission-letters','certifications'].map(name=>path.join(root,'platform/client/'+name+'.tsx')),path.join(root,'platform/client/document-engine-wake.ts')],outdir:path.join(root,'platform'),entryNames:'[name]',chunkNames:'chunks/[name]-[hash]',splitting:true,bundle:true,platform:'browser',format:'esm',target:'es2022',minify:true,jsx:'automatic',external:['/platform/pdf-editor-font.ttf'],loader:{'.component.css':'text'},define:{'process.env.NODE_ENV':'"production"'}});
await build({absWorkingDir:root,entryPoints:[path.join(root,'platform/client/outlook-callback.ts')],outfile:path.join(root,'platform/outlook-callback.js'),bundle:true,platform:'browser',format:'esm',target:'es2022',minify:true});
await build({absWorkingDir:root,entryPoints:[path.join(root,'platform/client/icons.ts')],outfile:path.join(root,'platform/icons.js'),bundle:true,platform:'browser',format:'iife',globalName:'CDIIcons',target:'es2022',minify:true});
await build({absWorkingDir:root,entryPoints:[path.join(root,'platform/client/theme.ts')],outfile:path.join(root,'platform/theme.js'),bundle:true,platform:'browser',format:'iife',globalName:'CDITheme',target:'es2022',minify:true});
const portalPath=path.join(root,'index.html');
let portal=await readFile(portalPath,'utf8');
// Keep remaining classic controllers connected to the authenticated portal bridge.
// Replace declarations structurally so no former public persistence path stays active.
await copyFile(path.join(root,'platform/client/session-ui.css'),path.join(root,'platform/session-ui.css'));
const ts=require('typescript'),bridge=(await readFile(path.join(root,'platform/client/session-ui.js'),'utf8'))+'\n'+(await readFile(path.join(root,'platform/client/loading-markup.js'),'utf8'))+'\n'+(await readFile(path.join(root,'platform/client/portal-compat.js'),'utf8'))+'\n'+(await readFile(path.join(root,'platform/client/facturx-integrity.js'),'utf8'))+'\n'+(await readFile(path.join(root,'platform/client/facturx-auth-bridge.js'),'utf8'));
portal=portal.replace(/(?:\r?\n)*\/\* CDI_PORTAL_START \*\/[\s\S]*?\/\* CDI_PORTAL_END \*\/(?:\r?\n)*/,'\n');
portal=portal.replace(/(?:\r?\n)*\/\* CDI_BILLING_START \*\/[\s\S]*?\/\* CDI_BILLING_END \*\/(?:\r?\n)*/,'\n');
const bridgeAst=ts.createSourceFile('bridge.js',bridge,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const names=new Set(bridgeAst.statements.filter(ts.isFunctionDeclaration).map(n=>n.name.text));
const scriptStart=portal.indexOf('>',portal.lastIndexOf('<script',portal.indexOf('function freshState()')))+1;
const scriptEnd=portal.lastIndexOf('</script>');
const script=portal.slice(scriptStart,scriptEnd),ast=ts.createSourceFile('shell.js',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
let updated=script;
for(const node of [...ast.statements].reverse())if(ts.isFunctionDeclaration(node)&&names.has(node.name?.text))updated=updated.slice(0,node.getStart(ast))+updated.slice(node.end);
if(!updated.includes('\nbootAuth();'))throw new Error('Portal boot marker missing');
// Insert code literally: replacement strings interpret $&, $` and $' inside
// JavaScript sources (for example MIME regexes), corrupting the compiled shell.
updated=updated.replace('\nbootAuth();',()=> '\n/* CDI_PORTAL_START */\n'+bridge+'\n/* CDI_PORTAL_END */\nbootAuth();');
const billingBridge=(await readFile(path.join(root,'platform/client/billing-bridge.js'),'utf8'))+'\n'+(await readFile(path.join(root,'platform/client/billing-facturx-bridge.js'),'utf8'))+'\n'+(await readFile(path.join(root,'platform/client/stamping-bridge.js'),'utf8'))+'\n'+(await readFile(path.join(root,'platform/client/rh-bridge.js'),'utf8'))+'\n'+(await readFile(path.join(root,'platform/client/mission-letters-bridge.js'),'utf8'))+'\n'+(await readFile(path.join(root,'platform/client/certifications-bridge.js'),'utf8'));
updated=updated.replace('\nbootAuth();',()=> '\n/* CDI_BILLING_START */\n'+billingBridge+"\nsetView('dashboard');\n/* CDI_BILLING_END */\nbootAuth();");
portal=portal.slice(0,scriptStart)+updated+portal.slice(scriptEnd);
const marker=/\/\* CDI_MARKETS_START \*\/[\s\S]*?\/\* CDI_MARKETS_END \*\//;
if(!marker.test(portal))throw new Error('Market controller integration marker missing.');
const controller=await build({absWorkingDir:root,entryPoints:[path.join(root,'marches/ui.js')],bundle:true,format:'iife',platform:'browser',write:false,external:['./marches/vendor/pdf.mjs','./marches/reader.mjs?v=stamping-allocation-20261025','./platform/markets.js?v=*']});
portal=portal.replace(marker,()=> '/* CDI_MARKETS_START */\n'+controller.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'\n/* CDI_MARKETS_END */');
// One visual theme for the standalone converter and the embedded mini-software.
const converterStyle=await readFile(path.join(root,'facturx-service/cdi_facturx/static/apple.css'),'utf8');
const converterTheme=`{const config=document.getElementById("cdi-embed-config");if(config)window.FACTURX_EMBED_CONFIG=JSON.parse(config.textContent);}\n`+
  await readFile(path.join(root,'facturx-service/cdi_facturx/static/theme.js'),'utf8');
const converterApp=await readFile(path.join(root,'facturx-service/cdi_facturx/static/app.js'),'utf8');
portal=portal.replace(/const CDI_FACTURX_DOCUMENT = ("(?:[^"\\]|\\.)*");/,(_match,encoded)=>{
 let doc=JSON.parse(encoded).replace(/<style id="cdi-converter-apple">[\s\S]*?<\/style>/g,'').replace(/<script id="cdi-converter-theme">[\s\S]*?<\/script>/g,'');
 if(!doc.includes("const $ = (s) => document.querySelector(s);"))throw new Error('Converter application marker missing');
 doc=doc.replace(/const \$ = \(s\) => document.querySelector\(s\);[\s\S]*?(?=<\/script>)/,()=>converterApp.replace(/<\/script/gi,'<\\/script'));
 doc=doc.replace('</head>','<style id="cdi-converter-apple">'+converterStyle+'</style><script id="cdi-converter-theme">'+converterTheme+'</script></head>');
 return 'const CDI_FACTURX_DOCUMENT = '+JSON.stringify(doc).replaceAll('<','\\u003c')+';';
});
await writeFile(portalPath,secureHtml(await withSessionStyles(portal)));
await secureHtmlFile(path.join(root,'platform/outlook-callback.html'),'callback');
console.log('Application Worker, typed transport, shared React modules and market controller built.');
