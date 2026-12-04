# Tasks: Briefs, dispatch et worktree isolé des reviewers

**Input**: Design documents from `/specs/009-review-dispatch/`

**Prerequisites**: plan.md (requis), spec.md (requis pour les user stories), research.md, data-model.md, contracts/, quickstart.md

**Tests**: inclus. Le plan (section Testing) et le quickstart exigent des tests vitest et cargo ciblés. Chaque tâche de test couvre un comportement introduit par 009.

**Organisation**: tâches groupées par user story pour une implémentation et un test indépendants.

## Format: `[ID] [P?] [Story] Description`

- **[P]** : exécutable en parallèle (fichiers différents, pas de dépendance).
- **[Story]** : story à laquelle la tâche appartient (US1 à US4).
- Chemins exacts dans chaque description.
- Les tâches qui touchent `src-tauri/src/lib.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json` ou `src/chat/commands.ts` ne sont jamais [P] : fichiers partagés, et `commands.ts` est partagé avec 010.

## Path Conventions

- Frontend : `src/canvas/reviews/` (nouveau), `src/canvas/terminal/`, `src/canvas/cards/`, `src/canvas/reports/`, `src/chat/`
- Backend : `src-tauri/src/reviews.rs`, `src-tauri/src/review_dispatch.rs` (nouveau), `src-tauri/src/lib.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`
- Dossier de review (hors worktree) : `reviews/<reviewId>/` sous le dossier de données du workspace (008, R-001)

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Établir la base de référence avant toute modification. Aucune nouvelle dépendance npm ni crate (plan.md, Structure Decision).

- [ ] T001 Relever la base de référence sur `agents/pr-review-orchestrator-009` : `npm test`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`. Noter le nombre de tests verts pour comparer en fin de feature.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Infrastructure partagée par toutes les stories : champ `modifiedFiles`, verrou par review, écriture de l'issue, registre `cardId → session`, horodatage des reviewers.

**⚠️ CRITICAL**: aucune tâche des phases 3 à 6 ne peut commencer avant la fin de cette phase.

- [ ] T002 [P] Ajouter `modifiedFiles: Vec<String>` à `ReviewRecord` dans `src-tauri/src/reviews.rs` (lignes 45–55) avec `#[serde(default, skip_serializing_if = "Vec::is_empty")]`, sans changer `REVIEW_VERSION` (ligne 13). Ajouter le champ optionnel `modifiedFiles?: string[]` à `ReviewData` dans `src/canvas/types.ts` (lignes 53–63).
- [ ] T003 Ajouter le verrou par review dans `src-tauri/src/reviews.rs` : un état géré `ReviewLocks` (`Mutex<HashMap<String, Arc<Mutex<()>>>>`), enregistré dans `setup` de `src-tauri/src/lib.rs`, et un helper `with_review_lock(locks, reviewId, f)`. Le helper encadre `persist_review` (ligne 168) et la réconciliation de `claim_startup_sweep` (lignes 112–116). Test cargo : 20 écritures concurrentes sur la même review (SC-005) ne perdent aucune modification, et `dismissed: true` n'est jamais réinitialisé.
- [ ] T004 Ajouter la commande `record_review_outcome(reviewId, outcome)` dans `src-tauri/src/reviews.rs`. Forme de `outcome` : voir `contracts/tauri-commands.md`. Lecture-modification-écriture sous le verrou de T003, écriture via `write_atomic`, `dismissed` préservé. Enregistrer la commande dans `src-tauri/src/lib.rs` (`generate_handler`), `src-tauri/build.rs` (AppManifest) et `src-tauri/capabilities/default.json` (`allow-record-review-outcome`). Test cargo : un `dismissed: true` survit à `record_review_outcome`.
- [ ] T005 [P] Ajouter le registre `cardId → session` dans `src/canvas/terminal/ptyBridge.ts` : `ptySpawn` publie la session, une fonction `sessionForCard(cardId)` la lit, et la session est retirée au `ptyKill`. Test vitest dans `src/canvas/terminal/ptyBridge.test.ts` (créer le fichier s'il n'existe pas) : la session publiée est retrouvée par `cardId`, et `undefined` après kill.
- [ ] T006 Publier la session et horodater le lancement dans `src/canvas/cards/AgentCard.tsx` (ligne 103 construit `session = ${id}#${++launchCount.current}`, lignes 189–197 auto-lancement) : appeler le registre de T005 et écrire `spawnedAt` (ms) sur la carte au lancement. Ajouter `spawnedAt?: number` et les champs reviewer à `CardData` dans `src/canvas/types.ts` (lignes 65–110). Dépend de T002 (même fichier `src/canvas/types.ts`) et de T005.

**Checkpoint**: fondations prêtes. Le verrou, l'écriture d'issue et le registre existent.

---

## Phase 3: User Story 1 - L'orchestrateur crée l'équipe (Priority: P1) 🎯 MVP

**Goal**: un `plan.json` valide écrit par l'orchestrateur crée une carte reviewer par action `add_reviewer`, chacune avec son brief.

**Independent Test**: sur une review de test, un plan à 2 reviewers donne 2 cartes dans le groupe, chacune avec `briefs/<reviewer>.md` existant. Un nom hors `[A-Za-z0-9_-]` est refusé.

### Tests for User Story 1

- [ ] T007 [P] [US1] Test de `validatePlan` dans `src/canvas/reviews/planValidation.test.ts` : plan valide accepté ; nom hors `^[A-Za-z0-9_-]+$` refusé ; doublon de `reviewer` refusé ; `brief` ≠ `briefs/<reviewer>.md` refusé ; `cli` hors `copilot`, `claude`, `codex`, `shell` refusé ; champ `group` refusé ; JSON invalide refusé ; plus de 4 actions refusé ; action autre que `add_reviewer` refusée ; champs inconnus ignorés. Couvre aussi les garde-fous de US3 (FR-002, FR-004).

### Implementation for User Story 1

- [ ] T008 [P] [US1] Créer `src/canvas/reviews/planValidation.ts` : fonction pure `validatePlan(raw, existingReviewerNames)` qui applique l'ordre de `contracts/plan-json.md` (lecture, forme, doublon de nom parmi `existingReviewerNames`, c'est-à-dire les reviewers déjà sur le board de la même review). L'existence des fichiers est vérifiée par `review_files_exist` (T010), pas ici. Règles verbatim de `data-model.md` : `reviewer` = `[A-Za-z0-9_-]`, unique dans le plan et dans la review ; `title` = titre non vide ; `cli` = `copilot` | `claude` | `codex` | `shell`. Retour : plan validé ou raison en français pour `errorReason`. Tout échec refuse le plan entier.
- [ ] T009 [US1] Ajouter `read_review_plan(reviewId)` dans `src-tauri/src/review_dispatch.rs` (nouveau module) : renvoie le texte brut de `reviews/<reviewId>/plan.json` ou `null`. Valider `reviewId` avec `[A-Za-z0-9_-]`. Déclarer le module dans `src-tauri/src/lib.rs`, enregistrer la commande dans `generate_handler`, `build.rs` et `capabilities/default.json`.
- [ ] T010 [US1] Ajouter `review_files_exist(reviewId, paths)` dans `src-tauri/src/review_dispatch.rs` : renvoie, pour chaque chemin, s'il existe. Refuser tout chemin absolu ou contenant `..`, et tout chemin qui sortirait de `reviews/<reviewId>/`. Enregistrer dans `lib.rs`, `build.rs`, `capabilities/default.json`. Dépend de T009 (même fichier).
- [ ] T011 [US1] Enregistrer la commande `add_reviewer` dans `src/chat/commands.ts` via le `register` idempotent (même modèle que `create_agent`, lignes 46–52). Le groupe est injecté depuis `review.groupId`, jamais depuis le plan. Refuser un nom déjà utilisé par un reviewer de même `reviewId` sur le board, sans écraser `briefs/<reviewer>.md`. La carte reçoit `terminal.startCommand` pointant vers `briefs/<reviewer>.md` (`data-model.md`, FR-006). Fichier partagé avec 010 : ne pas exécuter en parallèle avec une tâche 010.
- [ ] T012 [P] [US1] Test dans `src/chat/commands.test.ts` (créer s'il n'existe pas) : enregistrer `add_reviewer` deux fois ne lève pas d'erreur (le `register` de `src/chat/registry.ts:35` lève sur doublon). Le groupe injecté est celui de la review. Un second `add_reviewer` de même nom sur la même review est refusé, et le brief existant reste inchangé.
- [ ] T013 [US1] Créer `src/canvas/reviews/reviewDispatch.ts` avec `startReviewDispatch(reviewId, orchestratorCardId)`. Phase `awaiting_plan` : envoie le message d'orchestrateur (`contracts/orchestrator-messages.md`, une ligne, chemins absolus) via `ptyWrite` sur la session trouvée par `sessionForCard` (T005). Sondage de `read_review_plan` toutes les 2 s : fichier absent = attendre sans délai ; JSON invalide = relire au sondage suivant, passage en `error` après 5 lectures invalides consécutives (FR-014). Plan refusé : raison en français dans `errorReason` ET renvoyée une fois à l'orchestrateur sur une ligne (message 3 de `contracts/orchestrator-messages.md`). Plan validé : `review_files_exist` (T010) confirme les briefs, puis `planLot` et `runLot` (`src/chat/executor.ts` ligne 83 et 132) pour les `add_reviewer`, puis phase `dispatched`. Dépend de T005, T008, T009, T010, T011.
- [ ] T014 [US1] Test dans `src/canvas/reviews/reviewDispatch.test.ts` avec `invoke` et `ptyWrite` mockés : plan valide à 2 reviewers → 2 cartes créées, chacune avec son brief. Test de l'independent test US1. Ajouter : un second plan après dispatch est refusé sans créer de carte ; un plan refusé est renvoyé une fois à l'orchestrateur sur une ligne ; un JSON invalide relu 5 fois de suite passe la review en `error`. Dépend de T013.

**Checkpoint**: US1 fonctionnel et testable seul.

---

## Phase 4: User Story 2 - Reviewers en lecture seule sur un worktree isolé (Priority: P1)

**Goal**: tous les reviewers d'une review travaillent sur un worktree isolé à la tête de la PR, et les modifications suivies sont signalées sur la review.

**Independent Test**: une review de test crée `reviews/<reviewId>/worktree/` à `headRefOid` ; une modification suivie faite par un reviewer apparaît dans `modifiedFiles` sans rien changer dans le dépôt de l'utilisateur ni sur la branche de la PR.

### Implementation for User Story 2

- [ ] T015 [US2] Ajouter `prepare_review_worktree(reviewId, owner, repo, number)` dans `src-tauri/src/review_dispatch.rs` : `gh pr view` pour `headRefName`, `headRefOid`, `headRepositoryOwner`, `isCrossRepository` ; PR de fork → erreur ; `headRefName` absent ou vide → erreur ; créer ou réutiliser le cache bare `workspaces/<workspaceId>/repos/<owner>/<repo>.git` (sérialisé par `CACHE_LOCK`, clone `.partial` puis renommage, `remote set-url` avant fetch) ; `git fetch origin <headRefName>` dans le cache ; `git worktree add --detach reviews/<reviewId>/worktree <headRefOid>` depuis le cache. Ne jamais lire ni écrire dans le clone de l'utilisateur (R-I). Réutiliser le helper `Command::new("git")` de `src-tauri/src/github.rs` (ligne 92). Enregistrer dans `lib.rs`, `build.rs`, `capabilities/default.json`. Test cargo sur la fonction pure de parsing du JSON `gh` : PR de fork refusée, champs manquants ou `headRefName` vide refusés. Dépend de T009 (même fichier).
- [ ] T016 [US2] Ajouter `check_review_worktree(reviewId)` dans `src-tauri/src/review_dispatch.rs` : `git -C <worktree> status --porcelain --untracked-files=no`, chemins lus à partir de la colonne 4. Écrit `modifiedFiles` sous le verrou de T003 ; ne change pas `state` et n'écrit jamais dans le dépôt ni sur la branche de la PR (SC-004). Enregistrer dans `lib.rs`, `build.rs`, `capabilities/default.json`. Test cargo sur le parsing des lignes porcelain (fichiers non suivis ignorés). Dépend de T015.
- [ ] T017 [US2] Dans `src/canvas/reviews/reviewDispatch.ts`, appeler `prepare_review_worktree` avant le message d'orchestrateur. Échec → `record_review_outcome` en `error` avec la raison. Le message d'orchestrateur transmet le chemin du worktree et les règles de brief (FR-009 à FR-011, voir `contracts/orchestrator-messages.md`) : un seul build ou test à la fois entre reviewers de la même review. Dépend de T004, T013, T015.
- [ ] T018 [US2] Ajouter dans `src/canvas/reviews/reviewDispatch.test.ts` les cas : échec de worktree → `error` sans dispatch ; `modifiedFiles` reçu de `check_review_worktree` est recopié sur la review sans changer `state`. Dépend de T014, T016, T017 (même fichier de test).

**Checkpoint**: US1 et US2 fonctionnent ensemble. MVP = US1 + US2.

---

## Phase 5: User Story 3 - Garde-fous et fin d'un reviewer en échec (Priority: P2)

**Goal**: un reviewer est considéré terminé seulement avec un signal Stop postérieur à son lancement et son `findings/<reviewer>.md`. Un échec d'un reviewer met la review en `error`.

**Independent Test**: un reviewer qui passe en idle sans `findings/<reviewer>.md` fait passer la review en `error` avec la liste des reviewers en échec, sans demande de rapport.

### Tests and implementation for User Story 3

- [ ] T019 [P] [US3] Créer `src/canvas/reviews/reviewerTracking.ts` : `reviewerStatus(card, signals, findingsExist)` renvoie `running`, `finished` ou `error`. `finished` seulement si un signal Stop `idle` a `at >= spawnedAt` ET `findings/<reviewer>.md` existe (FR-013). Idle sans findings → `error` immédiat. Les signaux viennent de `read_card_signals` (`src-tauri/src/hooks.rs` ligne 141, `read_signals` ligne 117).
- [ ] T020 [P] [US3] Test dans `src/canvas/reviews/reviewerTracking.test.ts` : signal antérieur à `spawnedAt` ignoré ; idle sans findings → `error` ; findings sans signal → `running`.
- [ ] T021 [US3] Brancher `reviewerStatus` dans `src/canvas/reviews/reviewDispatch.ts` : un reviewer en `error` → `record_review_outcome` en `error` avec `failedReviewers` (FR-015), sans demande de rapport. Dépend de T013, T019.

**Checkpoint**: US3 fonctionnel. Un reviewer défaillant ne laisse jamais une review bloquée en `running`, sauf pour un plan qui n'arrive pas (géré par Clore, US4).

---

## Phase 6: User Story 4 - Fin propre de la review (Priority: P2)

**Goal**: quand tous les reviewers ont fini, l'orchestrateur est invité à écrire `rapport.md`. La review passe en `done` seulement avec un rapport valide. « Clore » arrête le suivi.

**Independent Test**: reviewers finis → message de demande de rapport ; un `rapport.md` mal formé laisse la review en `running` ; un rapport valide donne `done` avec `endedAt` ; « Clore » sur une review `running` donne `error` « annulée par l'utilisateur ».

### Implementation for User Story 4

- [ ] T022 [US4] Dans `src/canvas/reviews/reviewDispatch.ts`, quand tous les reviewers sont `finished` : appeler `check_review_worktree`, envoyer une seule fois le message de demande de rapport (`contracts/orchestrator-messages.md`), puis sonder `read_review_report`. `kind: "ok"` → `record_review_outcome` en `done` avec `endedAt`. `malformed`, `missing` ou `unreadable` → reste `running` (FR-017). Dépend de T016, T021.
- [ ] T023 [US4] Ajouter à `src/canvas/reviews/reviewDispatch.test.ts` les cas : rapport `malformed` → reste `running` ; rapport valide → `done` avec `endedAt` ; `dismissed: true` conservé à la fin ; reviewer en échec → `error` avec `failedReviewers` et sans demande de rapport (FR-015) ; 4 reviewers finis → une seule demande de rapport (SC-006) ; cartes reviewers conservées après `done` et `error` (FR-016). Dépend de T018, T022 (même fichier de test).
- [ ] T024 [US4] Ajouter `close_review(reviewId)` dans `src-tauri/src/reviews.rs` : sous le verrou de T003, si `state` est `running`, écrire `error` avec `errorReason` « annulée par l'utilisateur ». Ne stoppe pas les reviewers déjà créés (O-2), n'écrit pas de `rapport.md`. Enregistrer dans `lib.rs`, `build.rs`, `capabilities/default.json`. Test cargo : une review `done` n'est pas modifiée ; `dismissed` est préservé. Dépend de T004.
- [ ] T025 [US4] Ajouter le bouton « Clore » dans `src/canvas/reports/PrReportCard.tsx` (FR-021), visible quand `state` vaut `running`. Il appelle `close_review` puis met à jour la carte. Dépend de T024.

**Checkpoint**: les quatre stories fonctionnent indépendamment.

---

## Final Phase: Polish & Cross-Cutting Concerns

**Purpose**: vérifications transverses et docs.

- [ ] T026 [P] Mettre à jour `docs/programs/pr-review.md` : statut de 009, décisions O-1, O-2, O-4 tranchées (section « Décisions validées »).
- [ ] T027 Lancer les vérifications automatisées du quickstart §1 : `npm test`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`. Comparer avec la base de T001.
- [ ] T028 Vérifier qu'un redémarrage pendant le dispatch passe la review en `error` via `claim_startup_sweep` sous verrou, et que les cartes reviewers déjà créées restent (cas de bord de spec.md, ligne 99). Test cargo ciblé dans `src-tauri/src/reviews.rs`.
- [ ] T029 Ajouter un déclencheur de dev temporaire dans `src/canvas/reviews/devTrigger.ts` : une fonction exposée sur `window` (`__swarmifyStartReview(reviewId, orchestratorCardId)`) qui appelle `startReviewDispatch`. Le retirer en 010 au profit du drop. Puis exécuter le scénario manuel du quickstart §2 avec `npm run tauri dev` : vérifier que le message d'orchestrateur tient sur une ligne et que la session est retrouvée par le registre (O-3), et que le dépôt de l'utilisateur et la branche de la PR sont inchangés (SC-004). Gate de O-3 (`research.md`). Dépend de T013 et T017.
- [ ] T030 Passe impeccable obligatoire sur les fichiers UI touchés par 009 (`src/canvas/reviews/`, `src/canvas/reports/PrReportCard.tsx`, `src/canvas/cards/AgentCard.tsx`) : vérifier la carte reviewer, la carte orchestrateur et le bouton « Clore » avant la revue de code (constitution.md, section UI). Dépend de T025 et T029.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)** : aucune dépendance.
- **Foundational (Phase 2)** : dépend de Setup. BLOQUE toutes les stories.
- **US1 (Phase 3)** et **US2 (Phase 4)** : P1, dépendent de Foundational. US2 dépend de T013 (le dispatch doit exister pour y brancher le worktree).
- **US3 (Phase 5)** : dépend de T013 (branchement dans le dispatch).
- **US4 (Phase 6)** : dépend de US3 (tous les reviewers doivent pouvoir être `finished`).
- **Polish (Final Phase)** : dépend des stories souhaitées. T030 dépend de T025 et T029.

### Story Dependencies

- **US1** : indépendant après Foundational.
- **US2** : dépend de US1 pour le dispatch (T013, T017).
- **US3** : dépend de US1 (dispatch).
- **US4** : dépend de US3 (fin de reviewers).

### Within Each Story

- Tests avant ou avec l'implementation, et doivent échouer sans elle.
- Fonctions pures (planValidation, reviewerStatus, parsing) avant les branchements (reviewDispatch).
- Commandes Rust : implémentation puis enregistrement dans `lib.rs`, `build.rs`, `capabilities/default.json`, en séquence.

### Parallel Opportunities

- Phase 2 : T002 et T005 en parallèle (fichiers différents). T003, T004, T006 en séquence.
- US1 : T007 et T008 en parallèle. T012 en parallèle de T011 (fichiers différents).
- US3 : T019 et T020 en parallèle.
- Polish : T026 en parallèle.
- Ne jamais paralléliser les tâches qui touchent `lib.rs`, `build.rs`, `capabilities/default.json`, `src/chat/commands.ts` ou `reviewDispatch.ts`.

---

## Parallel Example: User Story 1

```text
# En parallèle, fichiers différents :
T007 Test de validatePlan dans src/canvas/reviews/planValidation.test.ts
T008 Créer src/canvas/reviews/planValidation.ts

# Après T008 et T009/T010 :
T013 Créer src/canvas/reviews/reviewDispatch.ts
```

---

## Implementation Strategy

### MVP First (US1 + US2)

1. Phase 1 : Setup.
2. Phase 2 : Foundational (bloquant).
3. Phase 3 : US1.
4. Phase 4 : US2.
5. **STOP et VALIDER** : US1 + US2 seuls, avec un plan de test et un worktree réel.

### Incremental Delivery

1. Foundational prêt.
2. US1 : l'équipe est créée depuis un plan valide.
3. US2 : les reviewers travaillent sur un worktree isolé.
4. US3 : les échecs et les faux « terminé » sont gérés.
5. US4 : fin propre, rapport, Clore.

---

## Notes

- Total : 30 tâches. US1 : 8 (T007–T014). US2 : 4 (T015–T018). US3 : 3 (T019–T021). US4 : 4 (T022–T025). Foundational : 5 (T002–T006). Setup : 1 (T001). Polish : 5 (T026–T030).
- MVP = US1 + US2 (les deux P1).
- **Décision** : le drag-and-drop de PR est en 010 (`research.md` ligne 21). Pour valider 009 à la main, T029 ajoute un déclencheur de dev temporaire, retiré en 010. `quickstart.md` §2 étape 1 doit être lu comme « déclencher via `__swarmifyStartReview` ».
- Fichiers partagés avec 010 : `src/chat/commands.ts` (T011) et le store du board. Ne pas exécuter ces tâches en parallèle avec une tâche 010.
- Chaque tâche suit le format `- [ ] T### [P?] [US#?] description avec chemin`.
