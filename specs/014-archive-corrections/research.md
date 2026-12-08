# Recherche : archivage des corrections (014)

Toutes les questions techniques sont résolues. Les décisions s'appuient sur le code existant de `src-tauri/src/` et `src/canvas/`.

## 1. Où vit la logique d'archivage côté Rust

**Décision** : nouveau module `src-tauri/src/correction_archive.rs`, déclaré dans `lib.rs`.

**Justification** : `review_correction.rs` fait environ 389 Ko. Y ajouter des commandes alourdirait encore un fichier que l'on évite déjà de modifier. Le module reste isolé et testable. Il réutilise `CorrectionLocks` et `CorrectionState` en lecture.

**Alternatives écartées** :
- Ajouter les commandes dans `review_correction.rs` : fichier trop gros, risque de conflit avec les chemins d'arrêt et de reprise.
- Ajouter dans `reviews.rs` : ce fichier gère les revues, pas les corrections ; la responsabilité serait mal placée.

## 2. Verrou et sécurité face aux corrections en cours

**Décision** : l'archivage prend `CorrectionLocks` pour le `review_id`, comme `close_review` dans `reviews.rs` (l.345–356). Il relit l'état de la correction sous verrou. Il refuse si l'état est `Pending` ou `Running`.

**Justification** : `start_correction` et `resume_correction` prennent déjà ce verrou (`review_correction.rs` l.4098–4128). Un archivage sous le même verrou ne peut pas croiser un démarrage ou une reprise. Le contrôle d'état sous verrou couvre la course entre le clic et un démarrage concurrent.

**Alternatives écartées** :
- Vérifier seulement côté interface : insuffisant, car l'état peut changer entre l'affichage et le clic.
- Ajouter un nouveau verrou : inutile, le verrou existant suffit.

## 3. Méthode de déplacement

**Décision** : copier le dossier complet vers la cible, vérifier la copie, puis supprimer la source. La cible est créée avec `create_dir` (échoue si elle existe), ce qui satisfait FR-006 de façon atomique. En cas d'échec de la copie, seule la cible créée par cet appel est supprimée, et la source reste intacte.

**Justification** : `std::fs::rename` échoue entre volumes (Bureau sur un autre disque ou redirection OneDrive). La copie suivie de la suppression garantit FR-007 : aucune perte de données, jamais une suppression seule.

**Alternatives écartées** :
- `fs::rename` seul : échoue entre volumes.
- Copie puis suppression sans vérification : une copie partielle pourrait entraîner une perte.

## 4. Stockage du réglage du dossier d'archive (Q4)

**Décision** : table `app_settings(key TEXT PRIMARY KEY, value TEXT)` ajoutée au `SCHEMA` de `src-tauri/src/persistence.rs` (l.12–33). La clé `archive_dir` stocke le chemin. Une valeur vide réinitialise la valeur par défaut.

**Justification** : `CREATE TABLE IF NOT EXISTS` ne nécessite aucune migration. Le pattern existe déjà (`board`, `workspaces`, `workspace_chat`). Le réglage est global à l'application, pas par espace de travail.

**Alternatives écartées** :
- Fichier JSON séparé : ajoute un nouveau format de persistance sans raison.
- Stockage par espace de travail : Q4 parle des paramètres de l'application, pas d'un espace.
- Un store de paramètres côté frontend : aucun store n'existe, et le backend doit valider le chemin.

## 5. Dossier par défaut

**Décision** : `PathResolver::desktop_dir()` de Tauri 2, suivi de `swarmify-archive`. Le résultat vaut `Bureau\swarmify-archive\` sur une installation standard.

**Justification** : Tauri 2 expose `desktop_dir()` (`tauri-2.12.7/src/path/desktop.rs:97`). Il suit la redirection du Bureau vers OneDrive. Aucune nouvelle dépendance.

**Alternatives écartées** :
- `%USERPROFILE%\Desktop` en dur : faux avec OneDrive.
- Crate `dirs` : non présente comme dépendance directe ; ajouter une dépendance pour une seule fonction est inutile.

**À vérifier** : la valeur réelle de `desktop_dir()` sur la machine de l'utilisateur (redirection OneDrive).

## 6. Éligibilité : quels statuts sont archivables

**Décision** : ajouter un champ `archivable: boolean` à `DashboardAction` (`src/canvas/dashboard/actionModel.ts`, l.16–42), calculé dans `buildDashboardActions` (l.95–135). Une action est archivable si :
- `kind !== "review"` (une correction existe) ;
- le statut affiché est `arrêtée`, `interrompue`, `terminée`, `en erreur` ou `PR fermée` ;
- l'état de la correction n'est ni `Pending` ni `Running`.

Le backend revalide l'état sous verrou (décision 2). L'interface n'est qu'un reflet.

**Justification** : `DashboardAction` ne porte pas l'état de la correction. Le champ `kind` permet déjà de savoir s'il existe une correction. Un booléen calculé en un seul endroit évite de dupliquer la logique d'éligibilité dans l'interface.

**Conflit à trancher** : une correction `Running` sur une PR fermée affiche « PR fermée » (`actionModel.ts` l.106–107). FR-001 la rend archivable, mais le backend refuse `Running`. Choix par défaut : `archivable = false` dans ce cas, et l'interface affiche « arrêter d'abord ». Ce point est à valider par l'utilisateur.

## 7. Retrait des nœuds du canvas (Q3)

**Décision** : après une archive réussie, retirer les nœuds d'agent dont `data.correction.reviewId === reviewId` avec `removeCard` (`src/canvas/boardStore.ts` l.320–328). Si le groupe d'équipe devient vide, le retirer selon la règle de `correctionDispatch.ts` l.135–136.

**Justification** : les nœuds de correction sont des `agent` dans un `group`. Le lien est déjà établi par `correctionDispatch.ts` l.129–130. Réutiliser `removeCard` évite de toucher au stockage.

**Risque** : les nœuds `pr-report` restent synchronisés (`reviewDispatch.ts` ~l.281, l.567). Un `pr-report` dont le dossier a disparu ne doit pas lever d'erreur. À couvrir par un test (`dismissReviewReports` et la découverte de revues).

## 8. Balayage au démarrage (FR-009)

**Décision** : aucun code nouveau. FR-009 tient par construction : un dossier archivé est sorti de `reviews/`, et `review_correction.rs` l.3921–3936 ne parcourt que `workspaces/<id>/reviews/`.

**Justification** : le balayage ne voit pas les dossiers hors de `reviews/`. Un test prouve la propriété : après archivage, `interrupt_running_in` ne touche pas le dossier archivé.

**Alternatives écartées** : un drapeau « archivé » dans le JSON, qui obligerait le balayage à le lire.

## 9. Validation du chemin d'archive

**Décision** : un chemin est valide si :
- il est absolu ;
- il n'est pas situé dans `app_data_dir` (racine des espaces de travail), pour éviter qu'un dossier archivé soit re-listé ;
- il peut être créé ;
- il est accessible en écriture (un fichier sonde est créé puis supprimé).

**Justification** : sans ces contrôles, une erreur de configuration produirait un échec tardif, au moment du déplacement.

**Messages** (français) :
- « Dossier d'archive invalide : le chemin doit être absolu. »
- « Dossier d'archive invalide : il ne peut pas être dans les données de Swarmify. »
- « Dossier d'archive invalide : impossible de créer ou d'écrire dans ce dossier. »

## 10. Messages d'erreur d'archivage

- « Action en cours : arrêtez-la d'abord. »
- « Un dossier du même nom existe déjà dans l'archive. »
- « Déplacement impossible : {détail}. »

## 11. Régressions à surveiller

- `pr-report` sans dossier : pas d'erreur (décision 7).
- Une archive ne doit pas laisser de nœud `agent` orphelin sur le canvas.
- `CorrectionLocks` : une archive ne doit pas bloquer les autres corrections de la même revue plus longtemps que nécessaire.
