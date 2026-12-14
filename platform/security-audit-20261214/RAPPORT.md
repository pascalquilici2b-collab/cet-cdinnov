# Revue de sécurité de CDInnov

## Périmètre et méthode

La revue du 14 décembre 2026 porte sur le portail, l’API, les applications intégrées et le service documentaire. Cinq agents ont vérifié des domaines distincts. Une seconde lecture a couvert la publication et le convertisseur embarqué. Les parcours authentifiés ont été exécutés en local avec des comptes, courriers, archives et données métier fictifs. Aucun salarié n’a reçu de message de test. L’équipe n’a pas utilisé de dossier personnel réel pour reproduire un cas.

## Correctifs et contrôles

| Rubrique | Protection appliquée ou vérifiée |
|---|---|
| Connexion, administration et paramètres | Une nouvelle activation invalide durablement les anciennes sessions du compte. Les invitations sont temporaires et à usage unique. Les changements de rôle s’appliquent aux sessions en cours. Les sauvegardes métier ne contiennent plus les éléments techniques de connexion. Une restauration conserve les comptes en vigueur. |
| Tableau de bord, salariés, mouvements, CET, agenda, congés et notes de frais | Un compte doit correspondre à un dossier salarié unique. Une affectation explicite prime sur les anciennes correspondances. En cas d’ambiguïté, les informations individuelles restent fermées. Le navigateur réactualise la correspondance. Les utilisateurs sans accès à la facturation ne reçoivent que les références de codes affaires nécessaires. |
| RH, états de paiement et lettres de mission | Contrôles sur données fictives des droits, du cycle de vie des documents, des fichiers privés et des exports PDF. |
| Devis, factures, clients, projets, marchés, contrats, codes affaires et commandes | Les engagements joints aux devis font l’objet d’un contrôle du rattachement, de la taille, du type et de l’empreinte SHA-256 avant restitution. Les tests incluent les archives historiques, les factures partielles et les tentatives répétées. La lecture d’un numéro de commande suivi d’une phrase a été corrigée en conservant le refus des références contradictoires. |
| Marchés publics et tamponnage | Contrôles des limites ZIP, de la lecture intégrale des documents, des lots privés et des citations. Le filtrage des extraits d’identification retire notamment des coordonnées et des montants inutiles. Le calcul métier utilise les sources originales. |
| Relevés d’intervention, IA, Outlook et OneDrive | Filtrage commun des extraits dans le navigateur et côté serveur. Les trois connexions Microsoft sont isolées en mémoire et invalidées à la déconnexion ou au changement de compte. Les tests simulent les réponses Microsoft et la fermeture de session pendant la connexion. |
| Budgets Projets, CDInnovSheets et fichiers Excel | Contrôle du compte serveur avant l’ouverture des données, avec vérification de la session pour Budgets. La conversion des tableaux JEMS se limite aux feuilles attendues avec des bornes de taille. Tests des montants, de la réouverture des classeurs et des exports CSV. |
| Conversion PDF, Factur-X et OCR | Mise à jour de pypdf vers 6.21.4. La configuration du convertisseur embarqué est transmise en JSON. Le contrôle de cohérence de la facture s’effectue sans générer de script à partir du document. Lecture PDF, contrôles d’isolation et OCR Tesseract sur scans fictifs. |
| Publication et navigateur | Les réponses privées et le retour de connexion Microsoft ne doivent pas être mis en cache. Les ressources sont réservées à la même origine. Le navigateur contrôle les empreintes des trois scripts intégrés à la version publiée. Les anciens modules JavaScript inutilisés et les pages de démonstration sont exclus du livrable. |

## Vérifications reproductibles

- Les tests de session couvrent 47 vérifications dans le navigateur, dont les modules intégrés, la reconnexion, la déconnexion et les réponses tardives. Les contrôles d’identité utilisent aussi le livrable compilé sans modifier ses scripts.
- Les trois configurations TypeScript, les 16 tests des tableurs et de JEMS, le contrôle du manifeste et les tests de confidentialité des fichiers sont passés. La vérification du PDF de paiement RH utilise Chromium sur cette machine, où Edge est absent.
- Le contrôle des dépendances JavaScript a relevé cinq alertes initiales. Après mise à jour des versions utilisées par Miniflare, jsPDF et ExcelJS, le registre n’en signale plus. Les 37 versions Python du fichier de dépendances ont été comparées aux avis publiés par PyPI. Les trois avis signalés sur pypdf concernent la version remplacée.
- Les anciennes attentes relatives à la numérotation des brouillons, à l’objet des factures et à la taille des notes XML échouaient également avant mise à jour. Les tests suivent désormais les règles documentaires actuelles et vérifient les deux côtés de la limite de taille. Les contrôles de facturation partielle et de navigation Marchés ont aussi été actualisés.
- Les 457 tests Python du moteur ont réussi en deux passages. Le premier a validé 454 cas. Les trois tests nécessitant Ghostscript, Java et veraPDF ont ensuite réussi avec ces outils. La conversion Factur-X et le PDF/A-3b ont été vérifiés avec des factures et des avoirs fictifs. Des avertissements de dépréciation de bibliothèques subsistent.
- La procédure de publication impose une comparaison des empreintes des livrables et du service actif. Le serveur documentaire conserve les contrôles de son image Docker, notamment ceux des paquets natifs, des PDF, du format Factur-X et des scans.

## Conséquences pratiques et limites

1. Enregistrer avant d’actualiser les anciens onglets. Une saisie non synchronisée reste dans l’onglet ouvert. La fermeture de l’onglet peut la faire perdre. Le navigateur demande confirmation lorsque des modifications du portail restent à envoyer. Outlook peut redemander une connexion après rechargement.
2. Les correctifs ne purgent pas rétroactivement les copies déjà téléchargées, les anciens postes ni leurs sauvegardes. Réserver les exports aux personnes habilitées et conserver les sauvegardes dans un espace chiffré. Si une ancienne sauvegarde a été diffusée hors du périmètre autorisé, examiner les destinataires et réinitialiser les accès concernés.
3. Le masquage des textes est ciblé. Des noms et éléments indispensables au travail peuvent subsister. L’OCR visuel peut transmettre des images de pages au service d’IA lorsqu’il est activé. Les anciens classeurs XLS peuvent être décodés entièrement avant la sélection des onglets.
4. Les gestionnaires d’événements historiques du portail utilisent encore des attributs HTML intégrés. Leur migration progressive permettrait de durcir davantage la politique du navigateur. Les avis de dépendances évoluent après la date de la revue.
5. Cette revue défensive n’établit ni l’absence d’incident passé ni une certification de sécurité. Elle ne comprend pas de test d’intrusion, d’examen des postes personnels, de vérification des consentements individuels Microsoft ou d’audit des règles internes de conservation chez les prestataires.
