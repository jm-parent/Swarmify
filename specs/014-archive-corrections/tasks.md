# Tâches : archivage des corrections depuis le tableau de bord (014)

**Entrées** : [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/archive-commands.md](./contracts/archive-commands.md), [quickstart.md](./quickstart.md)

**Tests** : la spec ne demande pas de TDD. Les tests suivent la section « Testing » du plan. Chaque test couvre un comportement introduit par cette feature (archivage, refus, validation, retrait du canvas). Aucun test sur des constantes ou des accesseurs.

**Organisation** : les tâches sont regroupées par user story pour une implémentation et un test indépendants.

**Exécution** : `superpowers:subagent-driven-development` sur ce fichier, sous-agents `claude-haiku-5.5`. Pas de `/speckit-implement`.

**Décision retenue (plan, « Décisions à valider » n°1, option A)** : une correction `Running` sur une PR fermée n'est pas archivable (`archivable = false`, « arrêter d'abord »). Cette décision est appliquée par T005 et T017.

## Format : `[ID] [P?] [Story] Description`

- **[P]** : exécutable en parallèle (fichiers différents, sans dépendance sur une tâche non terminée)
- **[Story]** : user story concernée (US1, US2, US3)

---

## Phase 1 : Setup

**Objectif** : relever la base avant toute modification.

- [ ] T001 Relever la base : `npx tsc --noEmit` et `npm test` à la racine du worktree, `cargo test` dans `src-tauri/`. Attendu : tsc propre, 661 tests verts, 424 tests Rust verts. Noter tout échec préexistant pour ne pas l'attribuer à cette feature.
- [ ] T002 Créer le module `src-tauri/src/correction_archive.rs` (fichier vide pour l'instant) et le déclarer avec `mod correction_archive;` dans `src-tauri/src/lib.rs` (à côté de `mod review_correction;`, l.8).

---

## Phase 2 : Fondations (bloquant pour toutes les stories)

**Objectif** : table de réglage, visibilité des types de correction et résolution du dossier d'archive. Aucune story ne peut démarrer avant la fin de cette phase.

- [ ] T003 [P] Ajouter la table `app_settings` dans la constante `SCHEMA` de `src-tauri/src/persistence.rs` (l.12–33) : `CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)`. Pas de migration : `IF NOT EXISTS` suffit.
- [ ] T004 [P] Rendre accessibles au module `correction_archive` (`pub(crate)`, sans changer de comportement) `CorrectionState` (`src-tauri/src/review_correction.rs` l.73), `CorrectionLocks` (l.416) et le chemin de résolution du dossier d'une revue (réutiliser `workspace_dir` de `src-tauri/src/workspaces.rs` l.127, ou la fonction équivalente de `review_correction.rs`).
- [ ] T005 [P] Ajouter `archivable: boolean` à `DashboardAction` dans `src/canvas/dashboard/actionModel.ts` (l.16–42) et le calculer dans `buildDashboardActions` (l.95–135) selon le tableau « Statut archivable » de `specs/014-archive-corrections/data-model.md` :
  - `kind !== "review"` ET état `Stopped`, `Interrupted` ou `Done` : `true`
  - `kind !== "review"` ET état `Pending`, `Running` ou `Alert` : `false`
  - `kind === "review"` : `false`
  - Une correction `Running` sur une PR fermée affiche « PR fermée » (l.106–107) mais reste `false` (décision retenue : option A).
- [ ] T006 Implémenter `resolve_archive_dir(conn)` dans `src-tauri/src/correction_archive.rs` : lire la clé `archive_dir` dans `app_settings` ; si absente ou vide, utiliser `PathResolver::desktop_dir()` + `swarmify-archive` (sur une installation standard : `Bureau\swarmify-archive\`). Dépend de T002 et T003.

**Checkpoint** : les types, la table et la résolution du dossier sont prêts. Les stories peuvent démarrer.

---

## Phase 3 : User Story 1 - Archiver une action depuis le tableau de bord (P1, MVP)

**Objectif** : un clic sur « Archiver », une confirmation, et la correction est déplacée vers le dossier d'archive puis disparaît du tableau de bord.

**Test indépendant** : sur une correction `interrompue` de test, cliquer sur « Archiver », confirmer, vérifier que le dossier n'est plus dans `workspaces\<id>\reviews\`, qu'il est dans le dossier d'archive, et que l'action n'apparaît plus.

### Tests US1 (écrire avant l'implémentation)

- [ ] T007 [P] [US1] Ajouter des tests unitaires de `archive_in` dans le module `tests` de `src-tauri/src/correction_archive.rs` : un dossier de revue avec fichiers de revue et de correction est déplacé entièrement ; la source n'existe plus après ; la cible contient tous les fichiers avec la même taille. Ajouter aussi les deux cas de sécurité : une cible déjà présente est refusée sans être modifiée (FR-006) ; un échec de copie laisse la source intacte et ne supprime que la cible créée par l'appel (FR-007).
- [ ] T008 [P] [US1] Créer `src/canvas/dashboard/archiveAction.test.ts` : après un succès, les nœuds `agent` dont `data.correction.reviewId` correspond sont retirés, puis le `group` d'équipe s'il est vide ; après un échec, aucun nœud n'est retiré ; un nœud `pr-report` dont le dossier a disparu ne lève pas d'erreur (research.md, décision 11).

### Implémentation US1

- [ ] T009 [US1] Implémenter `archive_in(source, archive_root)` dans `src-tauri/src/correction_archive.rs` (fonction pure, sans `AppHandle`). Ordre : `create_dir` de la cible (échoue si elle existe, FR-006) ; copie récursive ; vérification (mêmes fichiers, mêmes tailles) ; suppression de la source seulement après vérification. En cas d'échec de copie, supprimer uniquement la cible créée par l'appel. Ne pas utiliser `fs::rename` (échoue entre volumes). Dépend de T007.
- [ ] T010 [US1] Implémenter la commande `archive_correction(workspace_id, review_id)` dans `src-tauri/src/correction_archive.rs` : prendre le verrou `CorrectionLocks` pour `review_id` (même motif que `close_review`, `src-tauri/src/reviews.rs` l.345–356) ; appeler `resolve_archive_dir` puis `archive_in` ; retourner `Ok(chemin absolu)`. Dépend de T004, T006 et T009. Le refus des états en cours est ajouté par T017.
- [ ] T011 [US1] Enregistrer `archive_correction` dans `tauri::generate_handler!` (`src-tauri/src/lib.rs` l.39). Créer `src/canvas/dashboard/archiveAction.ts` avec le wrapper `archiveCorrection(workspaceId, reviewId)` qui appelle `invoke("archive_correction", ...)`, sur le modèle de `dismissReviewReports` (`src/canvas/dashboard/persistence.ts` l.207–212). Dépend de T010.
- [ ] T012 [US1] Dans `src/canvas/dashboard/archiveAction.ts`, ajouter `removeArchivedNodes(reviewId)` : après un succès, appeler `removeCard` (`src/canvas/boardStore.ts` l.320–328) pour les nœuds `agent` dont `data.correction.reviewId` correspond, puis retirer le `group` s'il est vide (règle de `src/canvas/reviews/correction/correctionDispatch.ts` l.135–136). Vérifier que les nœuds `pr-report` (`reviewDispatch.ts` ~l.281 et l.567) ne lèvent pas d'erreur quand leur dossier disparaît. Pas de nouvel état persisté. Dépend de T008 et T011.
- [ ] T013 [US1] Dans `src/canvas/dashboard/useDashboardData.ts`, exposer un rafraîchissement déclenchable après archive, pour que l'action disparaisse sans attendre le sondage de 2 s (FR-008, SC-004). Dépend de T011.
- [ ] T014 [US1] Dans `src/canvas/dashboard/ActionDetail.tsx` (boutons existants l.73 et l.80), ajouter le bouton « Archiver » visible quand `action.archivable` est vrai. Un clic ouvre une confirmation explicite avec « Annuler » et « Confirmer » ; rien n'est appelé avant « Confirmer » (FR-003, scénario 4 de US1). Sur échec, afficher le message d'erreur et garder l'action visible (FR-007). Dépend de T005, T011, T012 et T013.

**Checkpoint** : US1 n'est pas livrable seule. Sans T017, la commande déplace aussi une correction en cours. Livrer US1 et US2 ensemble (MVP).

---

## Phase 4 : User Story 2 - Ne pas archiver une action en cours (P1)

**Objectif** : aucune action `en attente` ou `en cours` ne peut être archivée, depuis l'interface comme depuis la commande.

**Test indépendant** : sur une correction `en cours`, « Archiver » est absent, et un appel direct à `archive_correction` est refusé sans rien déplacer.

### Tests US2

- [ ] T015 [P] [US2] Ajouter un test Rust dans `src-tauri/src/correction_archive.rs` : `ensure_archivable` refuse `Pending`, `Running` et `Alert` avec « Action en cours : arrêtez-la d'abord. », et accepte `Done`, `Stopped` et `Interrupted`.
- [ ] T016 [P] [US2] Ajouter dans `src/canvas/dashboard/actionModel.test.ts` les cas de la matrice « Statut archivable » de `data-model.md` : correction `terminée`, `arrêtée`, `interrompue`, `en erreur` et `PR fermée` (terminée ou arrêtée) → `archivable: true` ; correction `en cours`, `en attente`, `PR fermée` avec correction en cours et revue sans correction → `archivable: false`.

### Implémentation US2

- [ ] T017 [US2] Implémenter `ensure_archivable(state)` dans `src-tauri/src/correction_archive.rs` (refus de `Pending`, `Running` et `Alert`) et l'appeler dans `archive_correction` sous le verrou, après lecture de l'état sur disque. Aucun enregistrement de correction trouvé : même message de refus. Message : « Action en cours : arrêtez-la d'abord. ». Le backend fait foi sur le frontend. Dépend de T010 et T015.
- [ ] T018 [US2] Dans `src/canvas/dashboard/ActionDetail.tsx`, quand `archivable` est faux et que le statut est `en attente` ou `en cours`, afficher « arrêter d'abord » à la place du bouton « Archiver » (FR-002, scénario 1 de US2). Dépend de T005 et T014.

**Checkpoint** : US1 et US2 fonctionnent ensemble. Le MVP est livrable à ce stade.

---

## Phase 5 : User Story 3 - Retrouver ce qui a été archivé (P2)

**Objectif** : après archivage, le chemin complet s'affiche. Le dossier d'archive est configurable dans les paramètres (FR-005) et sa valeur est validée (data-model.md).

**Test indépendant** : archiver une action, vérifier que le message affiche le chemin complet, puis que le dossier existe à cet emplacement. Changer le dossier dans les paramètres, puis vérifier que l'archive suivante va au nouvel emplacement.

### Tests US3

- [ ] T019 [P] [US3] Ajouter un test Rust dans `src-tauri/src/correction_archive.rs` pour `validate_archive_dir` avec les trois règles de `data-model.md` : chemin relatif refusé avec « Dossier d'archive invalide : le chemin doit être absolu. » ; chemin dans `app_data_dir` refusé avec « Dossier d'archive invalide : il ne peut pas être dans les données de Swarmify. » ; chemin absolu, hors `app_data_dir` et accessible en écriture accepté.
- [ ] T020 [P] [US3] Ajouter dans `src/settings/SettingsScreen.test.tsx` : le champ « Dossier d'archive » affiche la valeur par défaut ; l'enregistrement appelle `set_archive_dir` ; un message de validation est affiché en cas de refus ; une valeur vide réinitialise.

### Implémentation US3

- [ ] T021 [US3] Implémenter `validate_archive_dir(path, app_data_dir)` dans `src-tauri/src/correction_archive.rs` avec les trois règles et messages exacts de `data-model.md`. Créer le dossier s'il est absent (`create_dir_all`) et vérifier l'écriture par un fichier témoin supprimé aussitôt. Appeler cette validation dans `archive_correction` avant `archive_in`. Dépend de T010 et T019.
- [ ] T022 [US3] Implémenter `get_archive_dir()` et `set_archive_dir(path)` dans `src-tauri/src/correction_archive.rs` (contrat `contracts/archive-commands.md`). `set_archive_dir` valide le chemin puis écrit la clé `archive_dir` dans `app_settings` ; une chaîne vide supprime la ligne. Enregistrer les deux commandes dans `src-tauri/src/lib.rs` (l.39). Dépend de T006 et T021.
- [ ] T023 [US3] Ajouter le champ « Dossier d'archive » dans `src/settings/SettingsScreen.tsx` (le fichier ne contient aujourd'hui qu'un réglage des hooks, l.3) : lecture avec `get_archive_dir`, enregistrement avec `set_archive_dir`, message d'erreur de validation affiché tel quel. Dépend de T022 et T020.
- [ ] T024 [US3] Dans `src/canvas/dashboard/ActionDetail.tsx`, après un succès, afficher le message de confirmation avec le chemin complet retourné par `archive_correction` (FR-008, scénario 1 de US3). Dépend de T014.

**Checkpoint** : les trois stories fonctionnent indépendamment.

---

## Phase 6 : Polish et transversal

**Objectif** : validation de bout en bout, documentation et passe de finition.

- [ ] T025 Exécuter les scénarios manuels S1 à S7 de `specs/014-archive-corrections/quickstart.md` (archivage terminé, annulation, action en cours refusée, pas de blocage après redémarrage, cible déjà présente, dossier invalide, chemin personnalisé). Vérifier aussi que `PathResolver::desktop_dir()` renvoie le Bureau réel de l'utilisateur, OneDrive compris (plan, décision 2), et consigner le chemin retenu. Consigner les résultats dans la session. Dépend de T014, T018, T022, T023 et T024.
- [ ] T026 [P] Ajouter la ligne 014 dans `docs/programs/pr-review.md`, sur le modèle de la ligne 013. Mettre à jour la note « canvas » de `specs/014-archive-corrections/checklists/requirements.md` qui est devenue obsolète.
- [x] T027 Lancer les vérifications automatiques, dans l'ordre et sans parallélisme (cargo régénère `src-tauri/permissions/autogenerated/` pendant les tests) : `npx tsc --noEmit`, `npm test`, puis `cargo test` dans `src-tauri/`. Dépend de T025.
- [x] T028 Passe `impeccable` sur `src/canvas/dashboard/ActionDetail.tsx` et `src/settings/SettingsScreen.tsx`, après exécution et avant la revue de code (constitution, section « Passe front »). Dépend de T025. Les deux points bloquants (archivage avant chargement, hint « arrêter d'abord » sur PR fermée) sont corrigés ; les autres points de finition sont reportés au registre SDD.

---

## Dépendances

### Dépendances entre phases

- **Setup (Phase 1)** : aucune dépendance, démarre immédiatement.
- **Fondations (Phase 2)** : dépend de Setup, bloque toutes les stories.
- **US1, US2, US3** : dépendent de Fondations. US2 complète la commande de US1 (T017 sur T010). US3 complète la commande (T021 sur T010) et les paramètres.
- **Polish (Phase 6)** : dépend des stories souhaitées.

### Dépendances dans les stories

- Les tests sont écrits avant leur implémentation (T007, T008, T015, T016, T019, T020).
- `archive_in` (T009) avant `archive_correction` (T010), puis le wrapper (T011), le retrait des nœuds (T012) et le bouton (T014).
- Le refus des états en cours (T017) et la validation (T021) s'ajoutent à `archive_correction` après T010.

## Exemples de parallélisme

```text
# Fondations, fichiers distincts :
T003 (persistence.rs)  |  T004 (review_correction.rs)  |  T005 (actionModel.ts)

# Tests US1 :
T007 (correction_archive.rs tests)  |  T008 (archiveAction.test.ts)

# Tests des trois stories, une fois les fondations prêtes :
T015 (Rust, refus)  |  T016 (actionModel.test.ts)  |  T019 (Rust, validation)  |  T020 (SettingsScreen.test.tsx)
```

Les tâches sans `[P]` modifient un fichier déjà touché par une tâche précédente de la même story (par exemple `correction_archive.rs`, `ActionDetail.tsx`). Elles doivent rester séquentielles.

---

## Stratégie de mise en œuvre

### MVP (US1 et US2, les deux P1)

1. Phase 1 puis Phase 2.
2. Phase 3 (US1) puis Phase 4 (US2). **US2 fait partie du MVP** : sans le refus des états en cours (T017), la commande pourrait déplacer une correction qu'un agent écrit encore.
3. Valider avec S1, S2 et S3 de `quickstart.md`.

### Livraison incrémentale

1. Ajouter US3 (chemin affiché, dossier configurable). Valider avec S5, S6 et S7.
2. Polish (Phase 6) : S1 à S7 complets, vérifications automatiques, passe impeccable, documentation.

---

## Notes

- Chaque tâche indique son fichier exact.
- Les messages d'erreur et de validation sont repris mot pour mot de `contracts/archive-commands.md` et `data-model.md`.
- Ne pas restaurer de dossier archivé depuis l'application : la restauration se fait à la main (FR-010).
- Le balayage de démarrage (FR-009) n'a pas besoin de code nouveau : il ne lit que `workspaces/<id>/reviews/`. Le scénario S4 le vérifie.
- Pas de commit pendant l'exécution sauf demande explicite. Commits en Conventional Commits en français, sous `jm-parent`.
