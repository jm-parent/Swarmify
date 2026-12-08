# Tasks: Correction et merge des PR après review

**Input**: Design documents from `/specs/012-correction-merge-pr/`

**Prerequisites**: plan.md (requis), spec.md (requis pour les user stories), research.md, data-model.md, contracts/, quickstart.md

**Tests**: Inclus seulement pour la logique pure (triage, décision de merge, zones sensibles, rebase, fils ciblés), comme le plan le prévoit (`cargo test` et `vitest`). Les scénarios de bout en bout sont couverts par `quickstart.md`.

**Organization**: Tâches groupées par user story, pour que chacune soit livrable et testable seule.

## Format: `[ID] [P?] [Story] Description`

- **[P]** : peut tourner en parallèle (fichiers différents, pas de dépendance)
- **[Story]** : user story concernée (US1 à US5)
- Chemins exacts dans chaque description. Les dépendances sont écrites en fin de ligne.

## Path Conventions

- Backend : `src-tauri/src/`
- Frontend : `src/canvas/`
- Specs : `specs/012-correction-merge-pr/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Créer les modules et dossiers vides qui accueillent la feature.

- [x] T001 Créer `src-tauri/src/review_correction.rs` et `src-tauri/src/review_merge.rs` (avec un commentaire `//!` de module), et les déclarer dans `src-tauri/src/lib.rs` (liste `mod`, lignes 1 à 10, par ordre alphabétique)
- [x] T002 [P] Créer le dossier `src/canvas/reviews/correction/` (accueillera le rapport de correction et son client)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Infrastructure commune. Aucune user story ne peut commencer avant la fin de cette phase.

**⚠️ CRITICAL**: Aucune tâche US ne démarre avant T011.

- [x] T003 [P] Étendre le contrat de constat avec la gravité (`bloquant`, `majeur`, `mineur`, `information`, FR-002) et l'identifiant optionnel `commentId` du commentaire publié, dans `src-tauri/src/reviews.rs` et `src-tauri/src/review_comments.rs`. Les rapports existants restent lisibles.
- [x] T004 Définir `CorrectionRecord`, `Tache`, `ConstatEcarte`, `Alerte` et la machine d'états dans `src-tauri/src/review_correction.rs`, d'après `specs/012-correction-merge-pr/data-model.md`
- [x] T005 Lire et écrire `correction.json` (`version: 1`, camelCase, états en français) avec `write_atomic` de `src-tauri/src/hooks.rs`, dans `src-tauri/src/review_correction.rs`. Refuser une autre version à la lecture, comme `review.json` (`src-tauri/src/reviews.rs:440`) (FR-029). Dépend de T004
- [x] T006 Verrou par PR sur le modèle de `ReviewLocks` (`src-tauri/src/reviews.rs:199-201`), dans `src-tauri/src/review_correction.rs` : une seule correction par PR, la suivante attend (FR-033). Dépend de T004
- [x] T007 Faire passer toutes les écritures de `review.json` faites par la correction par le verrou existant de `src-tauri/src/reviews.rs` (FR-030, 009 FR-018). Dépend de T006
- [x] T008 [P] Lire `.swarmify/correction.json` depuis la branche de base avec `git show <base>:.swarmify/correction.json`, et détecter les commandes build et tests par défaut, dans `src-tauri/src/review_correction.rs` (FR-008, research.md section 1). Fichier absent = détection seule
- [x] T009 [P] Ajouter le helper de délai et de retry unique (`retryDelayMs` = 2000, un seul retry) dans `src-tauri/src/review_correction.rs`, sur le modèle de `RETRY_DELAYS_MS` et `publish_with_retry` (`src-tauri/src/review_comments.rs:779-782`) (FR-035, research.md section 2)
- [x] T010 Déclarer les trois commandes `start_correction`, `read_correction`, `resume_correction` dans `src-tauri/src/review_correction.rs`, selon `contracts/tauri-commands.md`, et les enregistrer dans `tauri::generate_handler!` de `src-tauri/src/lib.rs` (ligne 34). Dépend de T005, T006
- [x] T011 [P] Ajouter les types TypeScript `CorrectionRecord`, `Alerte` (avec `question`, `options`, `reponse` pour `decision`), et les payloads de `correction://updated` et `correction://alert` dans `src/canvas/reviews/correction/types.ts`, selon `contracts/tauri-commands.md`. Dépend de T002

**Checkpoint**: Fondations prêtes. Les user stories peuvent démarrer.

---

## Phase 3: User Story 1 - Corriger les constats bloquants et majeurs sans action humaine (Priority: P1) 🎯 MVP

**Goal**: Une review passée à `done` déclenche la correction. L'orchestrateur trie les constats, les agents de dev corrigent dans un worktree dédié, et le rapport est écrit.

**Independent Test**: Sur une PR de test avec un constat bloquant et un constat mineur, la correction démarre seule, traite les deux, et produit une branche de correction contenant les correctifs.

### Tests for User Story 1

- [x] T012 [P] [US1] Test inline dans `src-tauri/src/review_correction.rs` : le triage ne retient que bloquant et majeur, et un constat écarté sans justification est refusé (FR-003). Dépend de T004
- [x] T013 [US1] Test inline dans `src-tauri/src/review_correction.rs` : l'ordonnancement met en séquence les tâches qui touchent un même fichier, et laisse les autres en parallèle (FR-007). Dépend de T004

### Implementation for User Story 1

- [x] T014 [US1] Déclencher `start_correction` automatiquement quand une review passe à `done` (FR-001), au point de passage d'état dans `src-tauri/src/reviews.rs`. Dépend de T010
- [x] T015 [US1] Dispatcher l'orchestrateur de dev et l'Architecte consultatif via `src/canvas/reviews/correction/correctionDispatch.ts` et `src-tauri/src/review_correction.rs`, avec au plus 4 agents actifs hors orchestrateur, dont 3 agents de dev (FR-004, FR-005), dans `src-tauri/src/review_correction.rs`. Dépend de T010
- [x] T016 [US1] Trier les constats : une tâche par constat bloquant ou majeur retenu, et les constats écartés listés avec leur justification dans `src-tauri/src/review_correction.rs` (FR-003). Dépend de T012, T015
- [x] T017 [US1] Créer le worktree de correction depuis le head de la PR au moment de la review, en réutilisant `prepare_worktree` de `src-tauri/src/review_dispatch.rs:103` (FR-006). Dépend de T016
- [x] T018 [US1] Ordonnancer les tâches selon T013 dans `src-tauri/src/review_correction.rs` (FR-007). Dépend de T013, T016
- [x] T019 [US1] Faire travailler les agents de dev dans le worktree, avec un commit par tour de dev au format `[dev: <agent>] <résumé>` (FR-034, research.md section 6), dans `src-tauri/src/review_correction.rs`. Dépend de T017, T018
- [x] T020 [US1] Écrire le rapport de correction (triage, tâches, résultats) dans `correction.json` du dossier de review, dans `src-tauri/src/review_correction.rs` (FR-023). Dépend de T005, T019
- [x] T021 [US1] Émettre `correction://updated` à chaque changement d'état ou de tâche, dans `src-tauri/src/review_correction.rs`. Dépend de T020
- [x] T022 [P] [US1] Client de lecture dans `src/canvas/reviews/correction/correctionApi.ts`, qui appelle `read_correction` et écoute `correction://updated`, sur le modèle de `src/canvas/reviews/commentsApi.ts`. Dépend de T010, T011
- [x] T023 [US1] Afficher le rapport de correction sur la carte PR : composant `src/canvas/reviews/correction/CorrectionReport.tsx`, monté dans `src/canvas/reports/PrReportCard.tsx` (FR-024). Dépend de T021, T022

**Checkpoint**: La correction tourne seule et produit son rapport, sans merge. US1 est livrable seule.

---

## Phase 4: User Story 2 - Vérifier le code corrigé avant tout merge (Priority: P1)

**Goal**: Build, tests, zones sensibles et review de contrôle passent avant le merge. Le merge est un fast-forward, et un cycle de correction est limité à deux.

**Independent Test**: Une correction qui casse un test n'atteint jamais la PR. Une correction verte sans bloquant est fusionnée.

### Tests for User Story 2

- [x] T024 [P] [US2] Test inline dans `src-tauri/src/review_merge.rs` : `should_merge` n'autorise le merge que si build et tests sont verts, qu'aucune zone sensible n'est touchée et qu'aucun bloquant ne reste à la review de contrôle (FR-012). Dépend de T001
- [x] T025 [P] [US2] Test inline dans `src-tauri/src/review_merge.rs` : la détection des zones sensibles couvre workflows CI, manifests de dépendances, fichiers de configuration et de secrets, et suppression ou désactivation de tests (FR-010). Dépend de T001

### Implementation for User Story 2

- [x] T026 [US2] Exécuter build et tests détectés (T008) dans le worktree de correction, dans `src-tauri/src/review_merge.rs` (FR-008, FR-011). Dépend de T008, T019
- [x] T027 [US2] Arrêter et signaler si aucun test n'est détecté, sans merge, dans `src-tauri/src/review_merge.rs` (FR-009). Dépend de T026
- [x] T028 [US2] Détecter les zones sensibles dans le diff de la branche de correction, arrêter si elles sont touchées, et lister les fichiers concernés dans `src-tauri/src/review_merge.rs` (FR-010). Dépend de T025, T019
- [x] T029 [US2] Lancer la review de contrôle sur la branche corrigée via `src/canvas/reviews/reviewDispatch.ts` (pilotée par l'événement `correction://control-review` émis par `src-tauri/src/review_correction.rs`) (FR-011). Dépend de T026
- [x] T030 [US2] Appliquer `should_merge` dans `src-tauri/src/review_merge.rs` (FR-012). Dépend de T024, T026, T028, T029
- [x] T031 [US2] Publier les commentaires de la review de contrôle selon la règle de 011 (`src-tauri/src/review_comments.rs`), qu'il y ait merge ou arrêt (FR-013). Dépend de T029
- [x] T045 [US2] Vérifier avant merge que la PR est ouverte, n'est pas issue d'un fork, et que la branche de correction se fonde sur le head actuel, via `src-tauri/src/github.rs` et `src-tauri/src/review_merge.rs` (FR-015). Dépend de T030
- [x] T032 [US2] Fast-forward de la branche de la PR avec le compte Git de l'utilisateur, sans force-push. Si Git refuse, arrêter et signaler sans tenter une autre méthode, dans `src-tauri/src/review_merge.rs` (FR-018, FR-019). Dépend de T030, T045
- [x] T033 [US2] Limiter la correction à deux cycles par tête de branche, avec remise à zéro sur nouveau push. Relancer un cycle si la review de contrôle remonte un bloquant au premier cycle, et arrêter après le second, dans `src-tauri/src/review_correction.rs` (FR-014, FR-032). Dépend de T030

**Checkpoint**: Aucun merge sans les trois conditions de FR-012. US1 et US2 fonctionnent ensemble.

---

## Phase 5: User Story 3 - Signaler à l'humain les arrêts et les besoins de décision (Priority: P1)

**Goal**: Chaque arrêt et chaque besoin de décision apparaît dans le bandeau de supervision, avec la raison et l'action attendue. Les succès n'alertent pas.

**Independent Test**: Chaque cas d'arrêt produit une alerte dans le bandeau et une raison dans le rapport.

### Tests for User Story 3

- [x] T034 [P] [US3] Test dans `src/canvas/supervision/deriveSupervision.test.ts` : une alerte `blocage` ou `decision` produit une entrée en attente, et un succès n'en produit aucune (FR-025, FR-027). Dépend de T011

### Implementation for User Story 3

- [x] T035 [US3] Créer une alerte `blocage` et émettre `correction://alert` à chaque arrêt, avec la raison, l'action attendue et le nom de l'agent qui s'en occupe, dans `src-tauri/src/review_correction.rs` (FR-025, FR-034). Dépend de T010, T033
- [x] T036 [US3] Permettre à un agent de dev de signaler un besoin de décision en écrivant `results/<tâche>.json` avec `state: "décision"` et un objet `decision` (question, explication, options `{ id, libelle }`, au moins deux, `id` uniques). À la fin du tour, Swarmify crée une alerte `decision`, arrête les cartes de dev vivantes de la correction, et laisse la tâche `en cours` (FR-026, research.md section 8). Tests : validation du bloc et `raise_task_decision` dans `src-tauri/src/review_correction.rs`, cartes dans `src/canvas/reviews/correction/devCards.test.ts`. Dépend de T035
- [x] T037 [US3] Avant de créer une alerte de blocage pour un arrêt, attendre le délai et retenter une fois via le helper de T009, pour les agents de dev, les exécutions de build et tests, et la review de contrôle, dans `src-tauri/src/review_correction.rs` (FR-035). Une alerte `decision` est créée immédiatement, sans délai ni retry. Dépend de T009, T036
- [x] T038 [US3] Ne créer aucune alerte en cas de succès : le résultat reste dans le rapport, dans `src-tauri/src/review_correction.rs` (FR-027). Dépend de T035
- [x] T039 [US3] Garder l'alerte `blocage` active jusqu'à une relance humaine ou une fermeture de la review, sans commande dédiée à son retrait ; dans `src-tauri/src/review_correction.rs` (FR-028). Dépend de T010, T035
- [x] T040 [US3] Au démarrage, passer une correction `en cours` à `interrompue`, créer une alerte `blocage`, conserver l'état complet, et ne jamais relancer seul. Suivre le patron de `active_review_ids()` (`src-tauri/src/reviews.rs:139`), dans `src-tauri/src/review_correction.rs` (FR-031, research.md section 5). Dépend de T005, T035
- [x] T041 [US3] Implémenter `resume_correction` : relance humaine seule, refusée si l'état n'est ni `arrêtée`, ni `alerte`, ni `interrompue`, et refusée tant qu'une alerte `decision` est ouverte (FR-026, FR-031, contracts/tauri-commands.md), dans `src-tauri/src/review_correction.rs`. Dépend de T040
- [x] T042 [US3] Afficher les alertes `decision` et `blocage` dans le bandeau, en étendant `src/canvas/supervision/deriveSupervision.ts` (FR-025, FR-026). Dépend de T034, T035
- [x] T043 [US3] Ajouter le bouton « Relancer » au rapport de correction, dans `src/canvas/reviews/correction/CorrectionReport.tsx`, qui appelle `resume_correction`. Le bouton n'apparaît pas tant qu'une alerte `decision` est ouverte (la réponse à la décision la ferme). Le même bouton « Relancer l'orchestrateur » figure sur chaque alerte `blocage` du bandeau de supervision (`src/canvas/supervision/SupervisionBanner.tsx`), pour une correction relançable. Dépend de T023, T041
- [x] T056 [US3] Implémenter `answer_decision` : valider `optionId` contre les options de l'alerte ouverte, refuser une seconde réponse, enregistrer `reponse`, émettre `correction://updated`, dans `src-tauri/src/review_correction.rs` (FR-026, contracts/tauri-commands.md). Test inline : option inconnue refusée, réponse unique. Dépend de T036
- [x] T057 [US3] Reprise par l'orchestrateur : après une réponse, relancer l'agent concerné avec le choix et repasser la correction à `en cours`, dans `src-tauri/src/review_correction.rs` (FR-026). Dépend de T056
- [x] T058 [P] [US3] Composant popup `src/canvas/reviews/correction/DecisionPopup.tsx` : question, explication et un bouton par option, qui appelle `answer_decision`. Une fermeture sans choix laisse l'alerte dans le bandeau (FR-028). Dépend de T011, T056
- [x] T059 [US3] Monter `DecisionPopup` dans le flux des alertes `decision` reçues via `correction://alert`, dans `src/canvas/reviews/correction/correctionApi.ts` et `src/canvas/reports/PrReportCard.tsx` (FR-026). Dépend de T022, T058

**Checkpoint**: Tous les arrêts sont visibles dans Swarmify. US1 à US3 forment le MVP complet (toutes P1).

---

## Phase 6: User Story 4 - Suivre les mouvements de la PR pendant la correction (Priority: P2)

**Goal**: Si la PR bouge pendant la correction, rebaser, rejouer les contrôles, puis fusionner. Un conflit arrête le cycle.

**Independent Test**: Un commit pousse sur la PR pendant la correction. Le merge se fait après rebase, ou l'arrêt est signalé en cas de conflit.

### Tests for User Story 4

- [x] T044 [US4] Test inline dans `src-tauri/src/review_merge.rs` sur un dépôt temporaire : un rebase en conflit est annulé, rien n'est poussé, et aucune résolution automatique n'est tentée (FR-017). Dépend de T001

### Implementation for User Story 4

- [x] T046 [US4] Si le head a bougé, rebaser sur le nouveau head, rejouer build, tests et review de contrôle sans consommer de cycle. Si le head bouge encore pendant cette passe, arrêter et signaler, dans `src-tauri/src/review_merge.rs` (FR-016). Dépend de T045
- [x] T047 [US4] En cas de conflit de rebase, lancer `git rebase --abort`, arrêter et créer une alerte `blocage`, sans résolution automatique, dans `src-tauri/src/review_merge.rs` (FR-017). Dépend de T044, T046

---

## Phase 7: User Story 5 - Répondre aux fils GitHub après correction (Priority: P2)

**Goal**: Après le push vérifié d'un dev, répondre et résoudre le fil de chaque constat corrigé par ce commit. Les autres fils restent intacts.

**Independent Test**: Chaque fil lié à un constat corrigé porte une réponse et est résolu ; les fils hors périmètre restent ouverts.

### Tests for User Story 5

- [x] T048 [P] [US5] Test inline dans `src-tauri/src/review_merge.rs` : seuls les constats corrigés ciblent un fil, et un constat écarté ou sans `commentId` n'en cible aucun (FR-021). Dépend de T003

### Implementation for User Story 5

- [x] T049 [US5] Répondre puis résoudre le fil de chaque constat corrigé par un push vérifié, identifié par `commentId`, via `src-tauri/src/review_comments.rs`, dans `src-tauri/src/review_merge.rs` (FR-021). Dépend de T048, T032
- [x] T050 [US5] Si la réponse ou la résolution échoue après trois tentatives (politique de 011), écrire l'échec dans le rapport. Au push d'un dev, ouvrir une décision à l'orchestrateur (repli : alerte `blocage` qui nomme le fil) ; au merge, une alerte `blocage`. La correction continue, dans `src-tauri/src/review_correction.rs` (FR-022). Dépend de T049, T035

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Documentation, validation et revue.

- [x] T051 [P] Documenter l'exception FR-020 (fast-forward de merge) dans `specs/009-review-dispatch/spec.md` (FR-012, SC-004) et `specs/007-github-issues-prs/spec.md` (FR-014)
- [x] T052 [P] Mettre à jour la ligne 012 de `docs/programs/pr-review.md` avec l'état d'avancement de la feature
- [x] T053 Passe `impeccable` sur `src/canvas/reviews/correction/`, `src/canvas/reports/PrReportCard.tsx` et `src/canvas/supervision/`, après exécution et avant la revue de code (constitution)
- [x] T054 Lancer `npm run build`, `npm test` et `cargo test` dans `src-tauri/`, et corriger les échecs liés à cette feature
- [ ] T055 Jouer les cinq scénarios de `specs/012-correction-merge-pr/quickstart.md` et consigner le résultat
- [x] T056 Boucle de re-revue : la passe de contrôle compte les constats mineurs bloquants, réimporte les constats de contrôle avec un suffixe `-r{n}`, et relance le cycle jusqu'à résolution complète, plafonné à 2 tours (`review_correction.rs`, `review_comments.rs`, `review_merge.rs`)
- [x] T057 Premier cycle : recycler les constats en échec vers le tri, dédoublonner les constats de contrôle sur chemin et ligne, et résoudre au merge les fils dupliqués (`review_correction.rs`, `review_merge.rs`)
- [x] T058 Card « Avancement PR » : nombre de commentaires, de réponses et de résolutions lu en direct sur GitHub (`review_comments.rs`, `reports/PrProgressCard.tsx`)
- [x] T059 Dev : utiliser ponytail et superpowers, tester, faire un commit `[dev: <nom>]`, pousser vers la branche de la PR (`rtk proxy git push origin HEAD:refs/heads/<head>`), puis renvoyer `Fait` avec le sha, dans `src/chat/commands.ts` (FR-018, FR-021)
- [x] T060 Vérifier le push avant d'enregistrer un `Fait` : le sha doit être un ancêtre de la tête de la PR, sinon la tâche passe en échec, dans `src-tauri/src/review_correction.rs` (`checked_task_result`, `verify_task_commit_pushed`)
- [x] T061 Répondre puis résoudre les fils des constats corrigés par le push vérifié, dans `record_task_result` ; une panne de fil ouvre une décision à l'orchestrateur sans arrêter la correction, repli en alerte `blocage` (`review_correction.rs`, `review_merge.rs`)
- [x] T062 Gate : `sticky_merge_applies` ne court-circuite que la PR fusionnée ; une tête égale à la tête de correction est acceptée sans rebase (`review_correction.rs`, `gate_head_step`)
- [x] T063 Orchestrateur : nombre de devs suivant la recommandation de l'architecte, plafonné à 3 ; les tâches d'un même fichier vont à un seul dev (`review_correction.rs`, `orchestrator_brief`)
- [x] T059 Teinte des cards placées dans un groupe : fond de la couleur du rôle du groupe parent (`cards/CardFrame.tsx`, `App.css`)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)** : aucune dépendance
- **Foundational (Phase 2)** : dépend de Setup, bloque toutes les user stories
- **US1 (P1)** : après Foundational. C'est le MVP avec US2 et US3
- **US2 (P1)** : après US1 (rapport et worktree), et T045 pour le fast-forward
- **US3 (P1)** : après US2 (les arrêts viennent des contrôles et du cycle)
- **US4 (P2)** : après US2 (le merge doit exister)
- **US5 (P2)** : après US2 (le merge doit exister) et T003
- **Polish (Phase 8)** : après toutes les user stories retenues

### User Story Dependencies

- **US1** : indépendante après Foundational
- **US2** : s'appuie sur US1 pour le worktree et le rapport
- **US3** : s'appuie sur les arrêts de US1 et US2
- **US4** et **US5** : s'appuient sur le merge de US2

### Within Each User Story

- Tests (quand présents) avant l'implementation
- Logique pure avant les appels Git et GitHub
- Backend avant frontend

### Parallel Opportunities

- T002, T003, T011 touchent des fichiers différents, en parallèle
- T008 et T009 partagent `review_correction.rs` : à enchaîner
- T022 (`correctionApi.ts`) et T034 (`deriveSupervision.test.ts`) peuvent tourner en parallèle de la logique Rust
- T048 peut démarrer dès T003, sans attendre US2

---

## Implementation Strategy

### MVP First (US1 + US2 + US3)

1. Phase 1 et Phase 2
2. Phase 3 (US1) : la correction tourne et produit son rapport
3. Phase 4 (US2) : aucun merge sans contrôle
4. Phase 5 (US3) : tous les arrêts sont visibles
5. **STOP et VALIDER** : quickstart scénarios 1 à 3

### Incremental Delivery

1. Foundational prêt
2. US1, US2, US3 : MVP, toutes P1
3. US4 et US5 : P2, livrables après le MVP

---

## Notes

- `[P]` = fichiers différents, sans dépendance
- `[Story]` relie chaque tâche à sa user story
- Chaque user story peut se valider seule, au checkpoint de sa phase
- Commit après chaque tâche ou groupe logique, avec le compte `jm-parent` (AGENTS.md)
- Ne pas lancer `/speckit-implement` : exécution via Superpowers (constitution)
