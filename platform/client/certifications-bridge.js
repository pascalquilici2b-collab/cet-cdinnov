let certificationsMounted=null,certificationsEpoch=0;
function certificationsForget(){certificationsEpoch++;certificationsMounted?.dispose();certificationsMounted=null;}
// Les filtres de la rubrique restent dans l'onglet jusqu'à la déconnexion, quelle que soit la rubrique ouverte.
window.addEventListener('cdinnov-session-logout',()=>{try{for(const key of Object.keys(sessionStorage))if(key.startsWith('cdi-certifications-filtres:'))sessionStorage.removeItem(key);}catch{}});
function renderCertifications(){
 if(certificationsMounted&&document.getElementById('certificationsRoot'))return;
 certificationsForget();const epoch=++certificationsEpoch,user=AUTH_USER;
 if(!user||!canAccess('certifications')){$('#content').innerHTML='<div class="card card-pad" role="alert">Votre compte n’a pas accès au suivi des certifications.</div>';return;}
 if(!document.getElementById('certificationsStyle')){const css=document.createElement('link');css.id='certificationsStyle';css.rel='stylesheet';css.href='platform/certifications.css?v=equipe-20261229';document.head.append(css);}
 $('#content').innerHTML='<div id="certificationsRoot">'+loadingMarkup('Chargement du suivi des certifications…')+'</div>';
 const element=document.getElementById('certificationsRoot'),active=()=>epoch===certificationsEpoch&&AUTH_USER===user&&currentView==='certifications'&&element.isConnected;
 import('./platform/certifications.js?v=equipe-20261229').then(module=>{if(active())certificationsMounted=module.mountCertifications(element,{baseUrl:location.origin,user,isActive:active,getSession:async()=>(await budgetsEnsureSession()).sessionId,portrait:agendaPortrait});}).catch(()=>{if(active())element.innerHTML='<div role="alert">Chargement impossible. Revenez dans la rubrique pour réessayer.</div>';});
}
