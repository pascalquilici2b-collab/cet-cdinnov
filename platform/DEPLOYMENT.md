# Publication de app.cdinnov.eu

Depuis le 5 novembre 2026, le frontal de production est le projet Cloudflare Pages **cdinnov-app**, et non GitHub Pages. Le dépôt GitHub reste la source versionnée. Depuis le 22 décembre 2026, un push sur `main` publie l'application par GitHub Actions, si tous les tests passent.

## Services

- Domaine : `app.cdinnov.eu`, CNAME Hostinger vers `cdinnov-app.pages.dev` (TTL 300). Ne pas modifier les enregistrements du site public ou de messagerie.
- Frontal : projet Pages `cdinnov-app`, liaison de service `CET_API` vers le Worker `cet-data`, mode de défaillance fermé.
- API et bases : Worker `cet-data`, bindings D1/R2/secrets existants conservés.
- Moteur PDF/OCR : service Render `cdinnov-facturx`, publication manuelle du commit validé. Les vérifications du Dockerfile sont obligatoires.

## Construire et vérifier

1. Appliquer les instructions `AGENTS.md`, utiliser des données fictives et vérifier les parcours concernés avec plusieurs agents.
2. Construire les modules modifiés (`platform/build.mjs`, `apps/build.mjs`, `apps/build-sheets.mjs` selon le périmètre). Vérifier TypeScript et les tests concernés.
3. Exécuter `node platform/build-frontend.mjs`. Ce script crée un dossier neuf, le manifeste `.build/frontend-manifest.json` et `.build/cdinnov-frontend.zip`. Il exclut les sources serveur, rapports et dossiers privés.
4. Vérifier le livrable avec `node platform/frontend-artifact-test.mjs`. Pour la connexion compilée, exécuter le test navigateur d'identité avec `FRONTEND_ARTIFACT` pointant vers le dossier neuf et `SESSION_WORKER_ARTIFACT` vers `.build/entry.mjs`.
5. Geler le code testé, faire relire puis versionner uniquement les fichiers du périmètre. Garder les modifications préexistantes non concernées.

## Publication automatique

`.github/workflows/publication.yml` construit et teste chaque push avec les versions verrouillées, en trois groupes parallèles (`GATE_PART`). La publication attend la réussite des trois. Sur `main` seulement, `platform/release.mjs` publie ensuite, dans cet ordre :

1. Contrôle des prérequis de `release-requirements.mjs` (tables, vues, liaisons, secrets) et de l'application en ligne. S'il manque quelque chose, rien n'est modifié.
2. Remplacement du seul code du Worker `cet-data`, sans toucher aux liaisons ni aux secrets, puis contrôle.
3. Publication de l'interface, puis comparaison des fichiers servis avec le livrable.
4. En cas d'échec, retour automatique aux versions précédentes du Worker et de l'interface. Si le retour est incomplet, le journal l'indique et une intervention est nécessaire.

Les migrations ne sont jamais automatiques : les faire relire, les appliquer avant le push sur `main`, puis ajouter leurs tables à `release-requirements.mjs`. Elles doivent rester compatibles avec la version en ligne, car un retour arrière ne défait pas une migration. Le contrôle en ligne est public et sans compte : il ne remplace pas un essai des parcours connectés. Le moteur PDF Render garde sa publication manuelle.

Le secret GitHub `CLOUDFLARE_API_TOKEN` se limite à Workers Scripts (Edit), Cloudflare Pages (Edit) et D1 (Read).

## Publier

Suivi des certifications (22 décembre 2026) : appliquer `certificationsSchema` de `certifications-schema.mjs` dans un seul batch sur `BUDGETS_DB`, puis créer le secret Worker `JEMS_CREDENTIALS_KEY` (au moins 32 caractères aléatoires, par exemple `openssl rand -base64 48`), avant de publier le Worker, puis l’interface. Ce schéma s’applique à une base sans tables `cert_*` : il ne met pas à niveau celles d’un essai antérieur, à supprimer avant si elles existent et sont vides. Ce secret chiffre les accès JEMS de chaque personne ; le changer oblige chacun à reconnecter son compte, sans perte de dossier. La réinitialisation ou le retrait d’un compte efface aussi sa connexion JEMS. Un projet à nombreux partenaires est lu en plusieurs requêtes ; le suivi n’est modifié qu’à la fin, en un seul batch. La rubrique est ouverte à toute personne connectée (depuis le 29 décembre 2026) ; chacune a son propre suivi et ses propres connexions JEMS, invisibles des autres. Le choix des partenaires suivis est lui aussi personnel. Le contrôle lit JEMS avec les adresses de `certifications-jems.ts`, non garanties par Interact : après une mise à jour de JEMS, relancer un contrôle sur un projet connu. Les dossiers s’importent depuis la rubrique avec un fichier JSON privé, à ne jamais versionner. Exécuter `pnpm install --frozen-lockfile` puis `pnpm build` avant de livrer : les modules compilés de cette rubrique ne sont pas versionnés dans le commit initial. Tests : `node platform/certifications-test.mjs` et `node platform/certifications-browser-test.mjs`.

Suivi personnel (29 décembre 2026) : rejouer `certificationsSchema` dans un seul batch avant de publier le Worker. Il crée `cert_hidden` (rapports supprimés à la main, par personne ; `cert_dismissed` n’est plus lue) et remplace l’index unique `cert_dossier_jems` par `cert_dossier_person_jems`. `cert_dossiers.updated_by` désigne le titulaire du dossier. Avant ce changement, cette colonne désignait le dernier modificateur : vérifier d’abord que les dossiers existants sont au nom de la bonne personne. Un retour à la version précédente rendrait de nouveau le suivi commun, avec des rapports en double si deux personnes suivent le même.

Second site JEMS, Euro-MED (23 décembre 2026) : créer la table `cert_jems_accounts_euromed` (même batch additif `certificationsSchema`, sans effet sur les tables existantes) avant de publier le Worker. Chaque site a ses comptes ; les références Euro-MED commencent par `euromed-`. Un retour à la version précédente ignore cette table, mais n’affiche pas la bonne origine pour ces dossiers.

Réinitialisation du suivi (23 décembre 2026) : créer la table `cert_trash` (même batch additif) avant de publier le Worker. Elle garde les dossiers retirés jusqu'à leur restauration ; ne pas la purger.

Partenaires suivis (23 décembre 2026) : créer la table `cert_partners` (même batch additif) avant de publier le Worker. Depuis le 29 décembre 2026, `cert_partner_choices` la remplace : rejouer `certificationsSchema` avant de publier le Worker la crée et y reprend, une fois, les choix de chacun. Elle garde les choix manuels « suivre » ou « masquer » de chaque personne ; sans choix, `certifications-clients.ts` rapproche les partenaires JEMS de la base clients, des codes d'affaires, des factures et des marchés. Aucun dossier n'est supprimé.

Pour les avoirs du 15 décembre 2026, appliquer `billingCreditSchema` de `billing-credit-schema.mjs` dans un seul batch transactionnel sur `BUDGETS_DB` après les migrations précédentes et avant de publier le Worker. Vérifier auparavant la vue `billing_order_allocations` et la garde historique. Le batch remplace la vue, crée les index et protections puis retire en dernier la garde générale `billing_credit_unavailable_guard`. Vérifier les déclencheurs, les totaux des allocations et les compteurs avant et après. Aucun document métier ne doit être créé pour la vérification. Publier l’interface après le Worker. Le convertisseur Factur-X embarqué est reconstruit depuis le script statique du moteur. Le service PDF existant prend déjà en charge le type 381.

Pour une reprise, conserver les protections et les réservations déjà émises. Si des avoirs ont été créés, une ancienne API qui les ignorerait fausserait les soldes. Ne revenir à l’ancienne vue et à la garde globale qu’en l’absence de tout avoir, avec la version précédente du Worker et le frontal correspondant.

Le sélecteur de code affaire sur la facture réutilise les tables de rattachement existantes. Pour une première installation, appliquer `billingBusinessCodeSchema` de `billing-business-code-schema.mjs` sur `BUDGETS_DB` avant de publier le Worker. Vérifier la création des tables de rattachement et d’historique, puis la conservation des factures, des émissions et des codes affaires existants. L’utilisateur affecte le code affaire depuis la facture. Le sélecteur recherche les codes existants par numéro ou par nom.

Numérotation des factures (3 décembre 2026) : appliquer explicitement `billingInvoiceChronologySchema` de `billing-invoice-chronology-schema.mjs` en un seul batch D1 avant le Worker. Cette migration remplace les gardes de numérotation et marque la politique active ; elle ne modifie aucun document, numéro émis, compteur ou historique. Sauvegarder les triggers et les empreintes des données avant, puis vérifier leur conservation après. Le Worker refuse les nouvelles finalisations tant que cette politique n'est pas activée. Les factures futures consomment le compteur courant des factures ; le numéro du devis reste une référence indépendante.

Création d’un bon depuis une facture. Appliquer `billingMarketOrderSchema` de `billing-market-order-schema.mjs` avant le Worker. Cette migration crée la table de vérification utilisée pendant l’enregistrement atomique du bon et de sa pièce jointe.

Pour les protections de facturation, appliquer explicitement les exports `billingStateSafetySchema` et `billingOrderReferenceSafetySchema` en **un seul batch D1 transactionnel avant le Worker**. Ces huit instructions créent ou remplacent uniquement des triggers ; elles ne réécrivent aucun document, paiement, rattachement ou compteur. Sauvegarder auparavant leurs définitions et les empreintes métier, puis vérifier ces empreintes après publication. Les anciens appels incompatibles sont refusés pendant la transition ; les migrations ne doivent jamais être déclenchées par une requête HTTP de l’application.

1. Publier le Worker si modifié, en préservant bindings, secrets, date de compatibilité et paramètres existants. Sauvegarder la version précédente en privé et contrôler son empreinte avant remplacement. Les anciennes sessions Bearer sont volontairement refusées.
2. Dans Cloudflare Pages, projet `cdinnov-app`, créer un déploiement **Production** à partir du ZIP vérifié. Attendre la fin du décompactage et de l'import de tous les fichiers, puis publier. Le ZIP compressé dépasse 25 Mo ; la limite concerne chaque fichier décompressé, pas la taille de cette archive d'import.
3. Si le moteur PDF est modifié, pousser le commit puis choisir **Deploy a specific commit** dans Render. Attendre les contrôles natifs et l'état **Live**, sans désactiver de test pour forcer la publication.
4. Contrôler en HTTPS les pages, ressources, en-têtes, API non authentifiées, refus des origines étrangères et santé du moteur. Comparer les fichiers publics avec le livrable. Si nécessaire, comparer les empreintes des données métier avant/après sans les publier.

Pour un incident de génération documentaire, une santé publique HTTP 200 ne suffit pas à valider le trajet Cloudflare → Render. Vérifier aussi le précontrôle et l’aperçu PDF, avec la configuration machine réellement déployée, sans réserver de numéro ni finaliser un document de production. Sur Render Free, inclure une reprise après la veille automatique : les appels Workers peuvent recevoir un contrôle anti-robot 429 alors que le GET public depuis le navigateur réveille le service. Le navigateur récupère l’URL publique via les métadonnées authentifiées, puis attend la santé JSON sans envoyer de clé, cookie ou document à Render ; la génération passe ensuite par l’API sur la même origine. Le champ `ready: false` décrit les outils de conversion électronique et ne doit pas bloquer un PDF simple ; ses propres contrôles restent obligatoires. Conserver les preuves de réponse et de données inchangées sans exposer de clé, de cookie ou de contenu documentaire.

Le frontal doit rester sur la même origine que l'API pour le cookie `__Host-cdi_session`. Le sous-domaine technique Pages n'est pas une autre origine de connexion autorisée. Les conversions du navigateur passent par `/api/v1/facturx/`, jamais par un ancien jeton Render.

### Pilote des relevés d’intervention avec OneDrive

Le sélecteur utilise l’application Microsoft Entra déjà configurée pour Outlook et le même retour OAuth sur `app.cdinnov.eu`. Vérifier dans le tenant que l’application peut demander les permissions déléguées `User.Read` et `Files.Read` au moment où le consultant active OneDrive. L’autorisation Outlook `Mail.Read` reste indépendante. Le sélecteur couvre les dossiers du OneDrive professionnel de l’utilisateur. Le dossier rattaché à un projet est mémorisé par compte et par navigateur. Les extraits sont conservés en mémoire pendant la session.

Pour comparer sur le terrain, reprendre trois périodes closes avec les droits du consultant et garder les relevés finaux comme corrigés. Mesurer le délai jusqu’à la première proposition, le nombre d’activités documentées retrouvées et les puces acceptées sans retouche, avec Outlook seul puis avec le dossier du projet. Comparer les résultats à ceux de la version précédente sur les mêmes pièces. Les tests sur sources fictives isolent le coût des appels répétés, la direction des mails et les erreurs d’attribution.

## Retour arrière

Conserver les identifiants des déploiements Pages et Render et la sauvegarde privée du Worker. Revenir uniquement à une combinaison frontend/API compatible avec les cookies. Ne pas restaurer isolément une ancienne interface Bearer et ne pas réactiver cette authentification pour masquer un échec de publication. Les documents enregistrés et bases de production sont indépendants du déploiement des fichiers statiques.
