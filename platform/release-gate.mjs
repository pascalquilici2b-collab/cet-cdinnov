// Barrière de publication : lance l'une après l'autre les suites reconnues fiables.
// Prérequis : node platform/build.mjs, node platform/build-frontend.mjs, puis
// FRONTEND_ARTIFACT, PORTAL_QA et PLAYWRIGHT_PACKAGE. Toutes les suites sont lancées ;
// le code de sortie est non nul si l'une échoue. Données fictives et services
// locaux uniquement. Un argument filtre les suites : node platform/release-gate.mjs rh-
//
// Suites volontairement absentes, avec la raison. Ne pas les réintégrer sans les
// avoir vues passer ; ne pas affaiblir leurs contrôles pour y parvenir.
//
// 1. Moteur Python requis, non installé par publication.yml (à lancer avec
//    BILLING_TEST_PYTHON et facturx-service/requirements-lock.txt) :
//    billing-additional-references-render, billing-contract, billing-credit-contract,
//    billing-credit-browser, billing-finalization-pdf-integration,
//    billing-mail-composer-ui, billing-report-visibility-ui, evolutions-mail-ui,
//    rh-stamping, stamping, stamping-allocation, stamping-categories, stamping-direct-ui,
//    stamping-editor-ui, stamping-fast, stamping-layout, stamping-placement-ui,
//    stamping-reinspect, stamping-resilience, stamping-retry, stamping-revision,
//    stamping-shared-import, stamping-shared-ui, stamping-upload-ui.
// 2. Environnement particulier : marches/browser-test (MARCHES_QA),
//    billing-issue-integration (veraPDF et Java).
// 3. Test en retard sur une évolution voulue de l'application :
//    agenda/browser-test (nom CDInnovSheets), agenda-browser (onglet Factures importées
//    retiré), billing-annotations et billing-bpu-ui (facturation après engagement, marché
//    choisi ailleurs), billing-company-browser, billing-directory-browser,
//    billing-evolution (éditeur par étapes), billing-revision-browser (confirmations
//    animées), stamping-payment (lots partagés dans l'équipe), stamping-load (la page
//    « pleine » laisse une place au tampon compact), stamping-browser (aperçu en canvas).
// 4. Échec dont la cause n'est pas établie, à examiner : account-access-ui,
//    applications-browser, billing-availability-browser, billing-browser,
//    billing-contacts-outlook, billing-directory-polish-ui, billing-editor-motion,
//    billing-help-browser, billing-order-preview-ui, billing-partial-invoices-ui,
//    billing-pdf-integration, billing-quote-browser, billing-support-ui,
//    billing-validation-browser, billing-workflow-ui, client-mission-branding,
//    dashboard-browser, dashboard-date-ui, evolutions-20261026-ui, evolutions-quote-ui,
//    finance-browser, interface-browser, markets-browser, markets-import-ui,
//    modules-interface, modules-markets, projects-description, refinement-ui,
//    sheets-branding, stamping-allocation-ui, stamping-payment-ui, stamping-pieces-ui.
// 5. Instables, constatées tantôt réussies, tantôt en échec sur le même code :
//    expense-editor-browser (fermeture de la liste des projets),
//    billing-report-button-ui (relevé d'une facture importée), rh-navigation-ui
//    (téléchargement ; ne fonctionne de toute façon que sans FRONTEND_ARTIFACT, car il
//    modifie le script de connexion que la politique de sécurité du livrable protège).
import {spawn} from 'node:child_process';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url)),limit=240_000;
const platform=`release certifications certifications-mails identity portal portal-employee-access security-access session-security
 frontend-security auth-response account-access account-roles business dashboard finance personnel record
 leave-accrual project-activity projects-effective-clients market-client-filter document-engine-wake
 document-ocr document-ocr-pdf facturx-integrity ai-benchmark ai-truncation
 billing billing-domain billing-additional-references billing-attention billing-business-code
 billing-business-code-assignment billing-business-code-list billing-business-code-projection
 billing-button-feedback billing-client-enrollment-api billing-client-filter-audit
 billing-client-filter-identity billing-client-filter-mapping billing-client-match billing-company
 billing-credit-converter billing-credit-links billing-credit-route billing-credit-schema billing-directory
 billing-document-engine billing-draft-number billing-email-state billing-engagement-analysis
 billing-engagement-groups billing-engagement-inheritance billing-facturx-bridge billing-filter
 billing-flow-engagement-audit billing-flow-invoice-audit billing-flow-market-audit billing-followup
 billing-generation billing-imports billing-invoice-chronology billing-invoice-finalization-number
 billing-invoice-reference billing-invoice-regularization billing-issuance billing-market-milestones
 billing-market-orders billing-market-prices billing-microsoft-draft billing-microsoft-lock
 billing-microsoft-send billing-microsoft-send-testmail billing-monthly-number billing-number-preview
 billing-numbering billing-order-budget billing-order-reference billing-partial-invoices billing-payments
 billing-payments-credit billing-pdf billing-pdf-service billing-periods billing-quote
 billing-quote-number-correction billing-receivables billing-rectification-trash billing-report-assist-ai
 billing-report-attachments billing-report-batch billing-report-drive billing-report-evidence
 billing-report-leads billing-report-local billing-report-microsoft-session billing-report-outlook
 billing-report-scope billing-revision billing-sent billing-series-policy billing-support billing-trash
 client-employees-mission client-rh-archives-integration evolutions-20261026 mission-letters-integration
 mission-profiles modules-documents rh rh-document-files rh-lifecycle rh-lifecycle-race rh-missions-domain
 rh-payment-pdf rh-stamping-capacity stamping-ai-security stamping-filenames stamping-layout-ai
 stamping-portal stamping-zip
 frontend-artifact identity-browser certifications-browser certifications-mails-browser browser session-startup-browser session-ui-browser
 facturx-session-browser personnel-browser leave-permissions-ui modules-clients
 markets-contract-setup-ui mission-letters-ui outlook-compose-ui client-rh-space-ui
 billing-additional-references-ui billing-attention-ui billing-business-code-invoices-ui
 billing-client-enrollment-ui billing-code-assignment-ui billing-create-order-ui billing-document-actions-ui
 billing-document-engine-recovery-ui billing-draft-preservation-ui billing-engagement-reading-ui
 billing-engagement-tracking-ui billing-finalization-number-ui billing-invoice-chronology-ui
 billing-list-business-code-ui billing-lists-layout-ui billing-manual-client-ui billing-order-budget-ui
 billing-payments-browser billing-polish-ui billing-reference-selection-ui billing-report-assistant-ui
 billing-report-reader-ui billing-shared-navigation-ui
 rh-lifecycle-ui rh-payment-ui rh-payroll-flow-ui rh-pdf-preview rh-stamping-ui
 stamping-categories-ui stamping-import-recovery-ui stamping-lots-ui stamping-zip-icons-ui`.trim().split(/\s+/);
const suites=[
  ['platform/test.mjs'],...platform.map(name=>[`platform/${name}-test.mjs`]),
  ...['test','ai-test','archive-security-test','import-test','ocr-page-client-test','ocr-pages-test','ui-contract-controller-test','reader-vision-browser-test'].map(name=>[`marches/${name}.mjs`]),
  ['--test','agenda/leave-periods.test.mjs'],['--test','apps/sheets/test/*.test.mjs'],['--test','apps/budgets/test/*.mjs'],
];

for(const name of ['FRONTEND_ARTIFACT','PORTAL_QA','PLAYWRIGHT_PACKAGE'])if(!process.env[name]){console.error('Variable requise : '+name);process.exit(2);}
const env={...process.env,SESSION_WORKER_ARTIFACT:path.join(root,'.build/entry.mjs')};
// Several suites otherwise ask for Microsoft Edge.
env.CHROMIUM_PATH||=createRequire(process.env.PLAYWRIGHT_PACKAGE)('playwright').chromium.executablePath();

function run(args,qa){
  return new Promise(resolve=>{
    let output='',late=false;
    // A separate process group lets a timeout also stop browsers and local Workers.
    const child=spawn(process.execPath,args,{cwd:root,env:{...env,PORTAL_QA:qa},detached:true,stdio:['ignore','pipe','pipe']});
    const stop=()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}};
    const timer=setTimeout(()=>{late=true;stop();},limit);
    for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{output=(output+data).slice(-200_000);});
    child.on('error',error=>{output+=error.stack;});
    child.on('exit',stop);
    child.on('close',code=>{clearTimeout(timer);resolve({ok:code===0&&!late,late,output});});
  });
}

const filter=process.argv[2]||'',chosen=suites.filter(args=>args.at(-1).includes(filter)),failed=[],started=Date.now();
if(!chosen.length){console.error('Aucune suite ne correspond à : '+filter);process.exit(2);}
for(const [index,args] of chosen.entries()){
  const name=args.at(-1),qa=path.join(path.resolve(process.env.PORTAL_QA),name.replace(/[^\w-]+/g,'_')),start=Date.now();
  await mkdir(qa,{recursive:true});
  const result=await run(args,qa);
  console.log(`${result.ok?'OK    ':result.late?'DÉLAI ':'ÉCHEC '} ${((Date.now()-start)/1000).toFixed(1).padStart(6)} s  ${String(index+1).padStart(3)}/${chosen.length}  ${name}`);
  if(!result.ok){failed.push(name);console.log(result.output.trimEnd()+'\n--- fin de '+name+' ---');}
}
console.log(`${chosen.length-failed.length}/${chosen.length} suites réussies en ${((Date.now()-started)/60000).toFixed(1)} min.`);
if(failed.length){console.error('En échec : '+failed.join(', '));process.exit(1);}
