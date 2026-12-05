/** Synthetic pool:29 mail messages and4 parsed attachments. No completed action,
 * personal information, real mailbox or model call is represented here. */
export const leadScope={project:'UNIT-MAB',terms:['UNIT-MAB'],otherTerms:['BETA-42'],start:'2026-11-01',end:'2026-11-30',intervention:'Réunion et suivi administratif'};
const themes=[
 ['UNIT-MAB — compte rendu financier','Pouvez-vous préciser les éléments du compte rendu financier et la rendicontazione ?'],
 ['UNIT-MAB — pièces justificatives','Si prega di chiarire i giustificativi e la documentazione giustificativa.'],
 ['UNIT-MAB — dossier administratif','Merci de préciser la formalisation du dossier et les pièces administratives.'],
 ['UNIT-MAB — C1N','Richieste e osservazioni del certificatore di primo livello per il controllo.'],
 ['UNIT-MAB — verbale del comitato','Prossima riunione del comitato e verbale da chiarire.'],
 ['UNIT-MAB — Synergie et Jems','Questions sur les pièces dans les plateformes Synergie et Jems.'],
];
export const leadSources33=[...Array.from({length:29},(_,i)=>({id:'mail:lead-'+i,kind:'mail',direction:i%3===0?'sent':'received',title:themes[i%themes.length][0],text:i===6?'Merci.':i===12?'cf. PJ':i===18?'':themes[i%themes.length][1],date:'2026-11-23'})),
 {id:'file:lead-0',kind:'file',title:'UNIT-MAB — CRF du semestre',text:'Rendicontazione — documenti giustificativi.',date:'2026-11-23'},
 {id:'file:lead-1',kind:'file',title:'UNIT-MAB — dossier administratif',text:'Formalizzazione del fascicolo amministrativo.',date:'2026-11-23'},
 {id:'file:lead-2',kind:'file',title:'UNIT-MAB — C1N',text:'Richieste del certificatore di primo livello.',date:'2026-11-23'},
 {id:'file:lead-3',kind:'file',title:'UNIT-MAB — verbale',text:'Riunione del comitato e piattaforma Jems.',date:'2026-11-23'}];
