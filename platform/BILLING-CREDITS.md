# Avoirs liés aux factures

Le parcours du 15 décembre 2026 prend en charge les avoirs ordinaires de type 381 à partir des factures structurées du facturier. Les PDF historiques importés ne fournissent pas les lignes et la ventilation de TVA figées nécessaires. Les avoirs sur acompte de type 503 restent hors de ce parcours.

## Utilisation

Dans **Facturation → Factures**, ouvrir une facture finalisée et choisir **Créer un avoir**. Sélectionner la totalité du disponible ou indiquer les montants HT à créditer sur une ou plusieurs prestations. Renseigner le motif et la date. Vérifier la TVA, le total TTC et l’aperçu PDF. Enregistrer le brouillon, puis choisir **Finaliser l’avoir** et confirmer.

La fiche facture donne accès aux avoirs liés. Le lien inverse est présent sur l’avoir. Le filtre **Avoirs** retrouve les brouillons, les tentatives en cours et les documents émis. La recherche accepte aussi le numéro de la facture d’origine. La liste présente le crédit avec un signe moins. Le PDF et l’export 381 conservent leurs montants positifs.

## Références vérifiées

- [BOFiP, BOI-TVA-DECLA-30-20-20-20, §220](https://bofip.impots.gouv.fr/bofip/142-PGP.html/identifiant=BOI-TVA-DECLA-30-20-20-20-20220119) : référence explicite à la facture corrigée, avec numéro et date.
- [FNFE-MPE, fiche 2026 Avoirs et factures négatives](https://fnfe-mpe.org/wp-content/uploads/2026/09/Fiche_Flash-Avoirs_Facturesnegatives-1.pdf) : avoir ordinaire type 381, montants positifs ; l’avoir sur acompte utilise un type distinct, 503. Ces types doivent être distingués d’une facture négative ou d’une remise globale.
- [FNFE-MPE, fiche 2026 Acomptes](https://fnfe-mpe.org/wp-content/uploads/2026/09/Fiche_Flash-Acomptes.pdf) : acompte avant réalisation, type 386, différent d’une facture intermédiaire. La facture finale reprend les acomptes ; la reprise à la ligne requiert les références détaillées et le profil EXT-CTC-FR. La fiche présente aussi une alternative en pied avec des incidences de TVA à traiter. Ses exemples chiffrés ne sont pas copiés automatiquement : certaines cellules du tableau de l’alternative en pied ne se réconcilient pas arithmétiquement.
- [DGFiP, spécifications externes](https://www.impots.gouv.fr/specifications-externes-b2b) renvoie à XP Z12-012, XP Z12-013 et XP Z12-014. La [fiche AFNOR XP Z12-012](https://www.boutique.afnor.org/fr-fr/norme/xp-z12012/formats-et-profils-des-messages-factures-et-statuts-de-cycle-de-vie-constit/fa301169/601641) indique juin 2026 comme édition en vigueur. Le texte intégral et ses annexes n’ont pas été qualifiés dans ce jalon.

Les deux fiches FNFE-MPE ont été lues depuis leurs PDF officiels. Les copies de travail et extractions sont dans `platform/.private/credit-references/`. La qualification du moteur déployé et du canal AGIRIS reste distincte de cette recherche et des tests locaux.

## Contrat disponible

Un avoir ordinaire conserve `kind: invoice` comme collection documentaire, mais utilise `schemaVersion: 3` et une propriété obligatoire `creditNote` :

```text
invoiceId, invoiceVersion, invoiceNumber, invoiceDate, reason
```

Le numéro et la date désignent la facture d’origine ; les identifiants internes ne sont pas imprimés. L’éditeur et l’API dédiée imposent le motif dès la sauvegarde du brouillon. La date de l’avoir ne peut précéder celle de la facture corrigée. Quantités et montants restent positifs ; les lignes corrigées peuvent représenter un avoir total ou partiel, avec plusieurs groupes de TVA.

Les documents v2 existants gardent exactement leur forme JSON : aucune propriété `creditNote: null` n’est ajoutée. Python utilise un sérialiseur lié à la version, et les calculs/empreintes sont comparés à TypeScript. Les documents v1 restent normalisés en v2 comme auparavant. Le v3 n’est pas une conversion automatique des anciennes factures.

Les deux adaptateurs indépendants produisent le type 381 et BG-3 (BT-25 et BT-26). Le motif est inclus dans les notes du XML et dans une section du PDF. Le PDF est titré AVOIR et identifie le montant de l’avoir TTC. La référence, le motif et la version source entrent dans l’empreinte de l’instantané : toute modification invalide l’enveloppe correspondante. Le générateur porte désormais la version `cdi-billing-2`.

## Données, contrôles et reprise

- Les routes dédiées sont `GET` et `POST /documents/{facture}/credits`, puis `PUT /documents/{avoir}/credit` sous `/api/v1/billing`. Écriture avec contrôle de version. Répéter la même création avec le même identifiant retourne l’avoir existant. Les routes de saisie libre refusent les avoirs.
- Le serveur reconstruit l’avoir à partir de la facture archivée et des montants en centimes. Une ligne créditée entièrement conserve quantité, prix et remise. Une réduction partielle utilise une unité et le montant net choisi. Le taux d’origine reste inchangé.
- Un brouillon n’affecte aucun solde. Les réservations immuables de `billing_issuances` partagent la numérotation chronologique des factures. Le déclencheur `billing_credit_issuance_guard` contrôle les lignes, bases HT, TVA et TTC en tenant compte des réservations concurrentes. Si la génération échoue, **Reprendre** conserve le numéro et le montant réservé.
- Seul un document disponible réduit la créance et la consommation HT du bon de commande. Un trop-perçu éventuel se rembourse sur la facture initiale. Enregistrer le remboursement uniquement après le mouvement effectif. La conversion du devis reste acquise. L’avoir suit le classement commercial actuel de la facture. Les archives restent figées.
- La corbeille accepte les brouillons d’avoir. Une facture ayant des avoirs actifs ne peut être placée en corbeille ni remplacée. Un avoir ne possède ni paiement autonome, ni relevé d’intervention, ni affectation commerciale indépendante.
- Pour reproduire les essais locaux, lancer les tests `platform/billing-credit-*-test.mjs`, `platform/billing-payments-credit-test.mjs` et `platform/billing-facturx-bridge-test.mjs`. Configurer `BILLING_TEST_PYTHON` et `CHROMIUM_PATH`. Le parcours navigateur utilise une base et un stockage temporaires et un moteur PDF local.

### Arrondis de TVA

Pour chaque taux, le montant de taxe restant doit correspondre à la TVA arrondie sur la base restante. L’éditeur, le serveur et le registre vérifient cette égalité. Sur une facture de 0,03 € HT à 20 %, trois avoirs de 0,01 € HT calculés indépendamment laisseraient 0,01 € de TVA. Un découpage incompatible est donc signalé avant réservation. Ajuster le montant ou créditer le solde de ce taux en une fois. Le système ne modifie jamais silencieusement le prix ou la taxe.

### Recherche complémentaire sur le profil étendu

Les annexes officielles [France_RFE](https://github.com/fnfempe/France_RFE), commit `97ba0f3d4ef2abed5780e9490d5c3a2be832ab1d`, ont été consultées : `XP_Z12-012_Annexe_A_2026_V1.4_VF.xlsx`, feuille 6, règle `BR-FREXT-S-09`, et `FNFE_RFE_INVOICE/CII/EXTENDED-CTC-FR/schematron/EXTENDED-CTC-FR-CII.sch`. Le Schematron CII désigne la règle correspondante par `BR-FXEXT-S-09`. Pour un groupe de TVA standard, la tolérance explicite est d’un centime par ligne/charge/remise/logistique correspondante, mesurée contre la base multipliée par le taux. Le regroupement des motifs d’exonération doit également être respecté.

Piste à qualifier, non implémentée : répartir la taxe par différence entre les arrondis cumulés avant et après chaque avoir. Pour trois bases de 0,01 € à 20 %, la taxe serait 0,00 €, 0,00 €, puis 0,01 €. La version du registre, les bases/taxes déjà réservées et l’empreinte source doivent faire partie de l’enveloppe figée. Une réservation concurrente invalide cette base de calcul et exige une révision de l’aperçu ; elle ne doit jamais modifier silencieusement le TTC.

Cette piste demande un contrat versionné distinct des documents v2/v3, un profil étendu réellement généré et validé, et des plafonds atomiques. Le moteur actuel recalcule la taxe dans `Invoice.calculated` puis dans `to_bt` ; modifier seulement le total ne suffit pas. La tolérance exécutable de [BR-S-09 Peppol](https://docs.peppol.eu/poacc/billing/3.0/rules/ubl-tc434/BR-S-09/) ne justifie pas de relâcher le profil actuel. Aucune règle de validation ni génération n’a été modifiée par cette recherche. L’acceptation AGIRIS reste à qualifier séparément.

## Acomptes, situations et solde

Le futur parcours doit distinguer avance avant réalisation, facturation intermédiaire de prestations réalisées et facture finale. Les demandes d’acompte et règlements déjà reçus doivent rester traçables, sans présumer qu’un acompte est payé à sa création.

Le modèle cible prévoit plusieurs factures d’acompte liées à une proposition/commande, leur éventuel avoir (503), puis une reprise explicite sur la facture finale, avec ventilation TVA et conservation des références. Les paiements d’acompte ne doivent pas être comptés une deuxième fois dans le suivi de la facture finale.

Le choix de reprise à la ligne et du profil EXT-CTC-FR doit être qualifié avec les capacités réelles du moteur et d’AGIRIS. L’export EN16931 actuel reste utilisé pour les factures et avoirs ordinaires. Ne pas utiliser silencieusement un champ « déjà payé » comme substitut universel au modèle d’acomptes, ni mélanger acompte et facture de situation.

## Preuves de ce jalon

- Build et TypeScript réussis.
- 47 tests Node : contrats ordinaires et avoirs, calculs, API de brouillons et registre d’émission. Les nouveaux contrôles incluent la fermeture HTTP et SQL de l’émission d’un avoir non alloué.
- Suite Python complète : 88 tests et 28 sous-tests réussis, moteurs natifs activés. Après les derniers changements du libellé PDF et de validation du numéro de référence, les 17 tests avoirs/PDF et 28 sous-tests passent de nouveau.
- Avoir total et partiel : PDF/A-3b réels de deux pages, XML embarqué type 381, référence/date source, rapports XSD/Schematron/France/veraPDF valides et quatre fichiers produits. Les fichiers finaux d’essai mesurent 26 893 et 26 878 octets. Les pages du total ont été inspectées visuellement.
- `billing-credit-contract-test.mjs` compare aussi les calculs et empreintes des avoirs multi-TVA entre TypeScript/Python et valide leur XML réel.

Ces tests utilisent des documents et numéros fictifs. Le test natif exerce le moteur sans registre D1 de crédits : il ne prouve pas encore le parcours utilisateur, le plafonnement métier ou l’intégration des avoirs dans les règlements. Aucun déploiement, dépôt AGIRIS ou document réel émis.
