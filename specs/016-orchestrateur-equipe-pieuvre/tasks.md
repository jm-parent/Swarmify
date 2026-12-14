# Tâches : Orchestrateur unique et équipe en pieuvre

**Entrées** : `plan.md`, `spec.md`, `data-model.md`, `contracts/dispatch-plan.md`, `research.md`, `quickstart.md`

**Tests** : la spec ne demande pas de suite de tests dédiée. Des tests ciblés sont prévus : T031 (regroupement de la vue), T044 et T045 (cas de bord), T046 (machine d'état `read_test_result`), T047 (SC-002) et T048 (SC-004, dérivation des statuts). La validation de bout en bout passe par `quickstart.md` (T042).

**Organisation** : tâches groupées par user story (US1 à US7, priorités de `spec.md`). MVP = US1 à US4 (tous P1).

## Format : `[ID] [P?] [Story] Description`

- **[P]** : peut être fait en parallèle (fichiers différents, pas de dépendance)
- **[Story]** : user story concernée (US1 à US7)
- Chemins exacts relatifs à la racine du dépôt

---

## Phase 1 : Setup

**Objectif** : partir d'un état connu

- [ ] T001 Vérifier que la branche `agents/orchestrator-team-octopus` est active et que `git status` ne contient que les fichiers de la spec 016 ; `src/canvas/cards/AgentCard.tsx` (log `[DIAG-INACTIF]`) reste hors commit
- [ ] T002 [P] Lancer la base avant tout changement : `npx vitest run` et `cargo check --locked` dans `src-tauri/`

---

## Phase 2 : Fondations (bloquant)

**Objectif** : types et contrats partagés par toutes les user stories. Aucune story ne démarre avant la fin de cette phase.

- [ ] T003 [P] Étendre `PersonRole` avec `"testeur"` et `"autre"` dans `src/canvas/types.ts` (l.17). Valeurs exactes : `orchestrateur`, `architecte`, `reviewer`, `dev`, `testeur`, `autre` (data-model.md, Personne recrutée)
- [ ] T004 [P] Étendre `DispatchRole` à `"orchestrateur" | "dev" | "architecte" | "reviewer" | "testeur" | "autre"` dans `src/canvas/reviews/correction/types.ts` (l.106). Un plan sans `testeur` ni `autre` reste valide (contracts/dispatch-plan.md, Compatibilité)
- [ ] T005 Accepter les mêmes rôles dans la lecture de `plan.json` côté Rust, dans `src-tauri/src/review_correction.rs`. Un plan ne contenant que `orchestrateur`, `dev` et `architecte` doit toujours passer (le cerveau n'est pas recruté : il est pris en charge par le frontend)
- [ ] T006 Ajouter le champ `occurrence` (horodatage ISO 8601) à l'écriture de `blocage.json` et le lire dans `read_control_block_motif` (`src-tauri/src/review_correction.rs`, ~l.4550). Un fichier sans `occurrence` reste lisible (contracts/dispatch-plan.md, Blocage)
- [ ] T007 Étendre la clé d'alerte `cleAlerte` dans `src/canvas/reviews/correction/types.ts` (l.75) : `<reviewId>:blocage:<occurrence>` pour un blocage, `<reviewId>:<kind>:<id>` inchangé pour les décisions (data-model.md, Blocage et acquittement)
- [ ] T008 Créer une fonction pure qui dérive l'équipe d'une PR depuis les cartes du board : filtre par `reviewId`, un seul orchestrateur, recrues = le reste (data-model.md, Équipe de PR). Placer la fonction dans `src/canvas/reviews/reviewDispatch.ts`, près de `freeReviewers` (l.223). Réutilisée par US1, US2 et US6

**Checkpoint** : types et dérivation d'équipe prêts ; les stories peuvent commencer.

---

## Phase 3 : User Story 1 - Un orchestrateur pour tout le cycle (P1) 🎯 MVP

**Objectif** : une PR garde le même orchestrateur, nommé, du début à la fin.

**Test indépendant** : `quickstart.md`, scénario 1.

- [ ] T009 [US1] Ajouter le réglage « modèle de l'orchestrateur » (Haiku 5.5, Sonnet 5.5, Opus 5.5 ; défaut `claude-sonnet-5.5`) dans `src/settings/SettingsScreen.tsx`, en suivant le réglage d'archive : wrapper `invoke` comme dans `src/settings/archiveDirConfig.ts`, et enregistrement comme `saveArchiveDir` dans `SettingsScreen.tsx` (l.76), avec son test (research.md, R7)
- [ ] T010 [US1] Passer ce modèle à la commande de lancement de l'orchestrateur dans `src/canvas/terminal/launch.ts` (l.62–64). `DEFAULT_AGENT_MODEL` (l.18, Haiku 5.5) reste le modèle des recrues
- [ ] T011 [US1] Ne pas modifier `ORCHESTRATOR_PRESET` (`src/canvas/reviews/assignReview.ts` l.12) : il désigne le preset, pas le modèle
- [ ] T012 [US1] Garder l'orchestrateur en mission jusqu'à son `verdict-final.json` (data-model.md, Verdict final ; FR-001, A1). Dans `src/canvas/reviews/reviewDispatch.ts`, retirer la libération en fin de revue (`releaseOrchestrator`, l.238–242, appels l.446 et l.497). Ne le libérer que si `verdict-final.json` existe et que le résultat de test n'est ni `echec` ni `non_execute` (FR-020)
- [ ] T013 [US1] Empêcher la création d'un second orchestrateur pour une PR déjà dotée d'un orchestrateur dans `startReviewDispatch` (`src/canvas/reviews/reviewDispatch.ts`, l.694–725) : réutiliser celui que T008 retrouve dans l'équipe

**Checkpoint** : un seul orchestrateur par PR, du début à la fin du cycle.

---

## Phase 4 : User Story 2 - Reviewers recrutés puis réutilisés (P1)

**Objectif** : les reviewers restent dans l'équipe après leur analyse et sont réaffectés au contrôle.

**Test indépendant** : `quickstart.md`, scénario 2.

- [ ] T014 [US2] Au verdict d'un reviewer, passer `assignment` à `libre` sans retirer la carte, dans `src/canvas/reviews/reviewDispatch.ts` (près de `freeReviewers`, l.223). Transitions dans data-model.md : `libre` → `en mission` → `libre` → `en mission`
- [ ] T015 [US2] Donner à chaque recrue un prénom unique dans l'équipe (FR-005) : choisir le prénom via `src/canvas/agentNames.ts` en excluant les prénoms déjà présents dans l'équipe retournée par T008
- [ ] T016 [US2] Rattacher chaque reviewer recruté au `reviewId` de la PR (`CardData.reviewId`, FR-017) lors de la création de sa carte dans `src/canvas/reviews/reviewDispatch.ts`
- [ ] T017 [US2] Réaffecter un reviewer libre avant d'en recruter un nouveau : dans `src/canvas/reviews/reviewDispatch.ts`, parcourir `freeReviewers` (l.223) avant tout recrutement. Recruter seulement si aucun reviewer n'est libre (FR-008, FR-009)

**Checkpoint** : les reviewers gardent leur prénom et sont réutilisés au contrôle.

---

## Phase 5 : User Story 3 - Devs recrutés et tâches données (P1)

**Objectif** : l'orchestrateur recrute des devs et leur donne une consigne.

**Test indépendant** : `quickstart.md`, scénario 3 (recrutement uniquement).

- [ ] T018 [US3] Recruter les devs depuis le plan de correction : dans `src/canvas/reviews/correction/correctionDispatch.ts`, la création se fait au spawn (l.67–70) avec le nom de l'équipe `DEV_TEAM_NAME` (l.139) et un prénom unique (FR-005)
- [ ] T019 [US3] Donner à chaque dev sa consigne (`brief`) issue du plan de l'orchestrateur, dans `src/canvas/reviews/correction/correctionDispatch.ts` (contracts/dispatch-plan.md, `DispatchAgent`)
- [ ] T020 [US3] Garder les devs dans l'équipe de la PR à la fin du cycle : `endCycle` (`src/canvas/reviews/correction/correctionDispatch.ts`, l.103) ne doit pas retirer la carte d'un dev

**Checkpoint** : un dev recruté reçoit sa tâche et reste rattaché à la PR.

---

## Phase 6 : User Story 4 - Contrôle réaffecté à l'équipe existante (P1)

**Objectif** : après la correction, le contrôle reprend avec l'orchestrateur et les reviewers déjà recrutés, sans nouvelle carte.

**Test indépendant** : `quickstart.md`, scénarios 1 (étape 4) et 7.

- [ ] T021 [US4] Lancer le contrôle avec l'orchestrateur existant dans `src/canvas/reviews/correction/controlReview.ts` (`launch`, l.20–36) : reprendre l'orchestrateur de la PR source, ne créer aucune carte
- [ ] T022 [US4] Vérifier que le contrôle `<source>-control-<n>` ne crée ni `review.json` ni carte séparée (correctif de `8dc7144` dans `src/canvas/reviews/reviewDispatch.ts`, l.711). L'équipe reste rattachée au `reviewId` source (FR-003, SC-003)
- [ ] T023 [US4] Vérifier la reprise côté Rust dans `src-tauri/src/review_correction.rs` : `emit_control_review` émet `correction://control-review` et réaffecte les reviewers libres (FR-008)
- [ ] T024 [US4] Acquitter un blocage par occurrence : dans `src/canvas/reviews/correction/correctionApi.ts` et le calcul « en attente » de `src/canvas/dashboard/useDashboardData.ts`, la clé est `<reviewId>:blocage:<occurrence>`. Une nouvelle occurrence n'est pas acquittée (FR-019, clarification `reapparait_toujours`)

**Checkpoint** : le contrôle reprend avec l'équipe existante ; une seule carte par PR.

---

## Phase 7 : User Story 5 - Testeurs qui exécutent la suite (P2)

**Objectif** : un testeur lance la suite du dépôt (ou la commande de l'orchestrateur) et rapporte l'échec sans le masquer.

**Test indépendant** : `quickstart.md`, scénario 4.

- [ ] T025 [US5] Donner au testeur sa consigne : suite de tests du dépôt par défaut, ou commande donnée par l'orchestrateur, dans `src/canvas/reviews/correction/correctionDispatch.ts` (même mécanisme que T019). Permettre à l'orchestrateur de recruter un testeur ou un `autre` (FR-004), et de réutiliser en priorité un testeur libre (FR-006)
- [ ] T026 [US5] Lire `test-result.json` (`{ etat, commande, motif }`, contracts/dispatch-plan.md) par une nouvelle commande Tauri `read_test_result` dans `src-tauri/src/review_correction.rs`, enregistrée dans `generate_handler!` (`src-tauri/src/lib.rs`, l.41)
- [ ] T027 [US5] Synchroniser les permissions de `read_test_result` : ajouter la commande dans `src-tauri/build.rs` (`AppManifest::commands`) et `allow-read-test-result` dans `src-tauri/capabilities/default.json`. Sans cela : « not allowed ». Dépend de T026
- [ ] T028 [US5] Un `etat` `echec` ou `non_execute` bloque le verdict : l'orchestrateur reprend la main et peut recruter un dev (FR-012, FR-020). `motif` est requis pour `echec` et `non_execute` (data-model.md, Résultat de test). Dans `src-tauri/src/review_correction.rs` (machine d'état) et `src/canvas/reviews/reviewDispatch.ts`. Dépend de T026
- [ ] T029 [US5] Afficher `non_execute` comme « non exécuté », jamais comme « réussi » (SC-005), dans `src/canvas/statusFile.ts` et l'affichage de statut de `src/canvas/cards/AgentCard.tsx`, sans toucher au log `[DIAG-INACTIF]`

**Checkpoint** : un échec de test bloque le verdict ; une impossibilité n'est jamais un succès.

---

## Phase 8 : User Story 6 - Vue pieuvre (P2)

**Objectif** : afficher l'équipe autour de l'orchestrateur, avec statut en direct et liens animés.

**Test indépendant** : `quickstart.md`, scénario 5.

- [ ] T030 [P] [US6] Écrire la fonction pure de regroupement dans `src/canvas/groups/groupOps.ts` (`GROUP_ROLES`, l.5) : orchestrateur au centre, un groupe par rôle présent, aucun groupe vide (FR-016). Utilise la dérivation de T008
- [ ] T031 [P] [US6] Compléter le fichier existant `src/canvas/groups/groupOps.test.ts` avec des cas ciblés sur T030 : pas de groupe vide, un orchestrateur seul ne produit aucun groupe
- [ ] T032 [US6] Créer le composant `src/canvas/PieuvreView.tsx` avec `@xyflow/react` (déjà utilisé par `src/canvas/cards/AgentCard.tsx`, l.3) : orchestrateur au centre, groupes autour, mise à jour sans rechargement (FR-013, FR-014)
- [ ] T033 [US6] Animer les liens entre l'orchestrateur et le groupe actif pendant un échange, dans `src/canvas/PieuvreView.tsx` (FR-015)
- [ ] T034 [US6] Afficher le statut en direct de chaque recrue, lu depuis `status/<personId>.md` via `src/canvas/statusFile.ts`, sur son nœud (FR-014, SC-004 : repérage en moins de 10 s). Quatre statuts : `libre`, `en mission`, `en attente`, `bloquée`. `bloquée` est dérivé d'un `blocage.json` non acquitté (FR-019)
- [ ] T035 [US6] Monter `PieuvreView` dans `src/canvas/Board.tsx` et la rendre accessible depuis le canvas
- [ ] T036 [US6] Passe `impeccable` sur toute l'interface modifiée par cette feature, et non seulement la vue pieuvre : T009 (`SettingsScreen.tsx`), T029 (`AgentCard.tsx`), T032 à T035, et T037 si `devCards.ts` change l'affichage. À faire après l'exécution et avant la revue de code (constitution, « Passe front »). Porte bloquante

**Checkpoint** : la pieuvre montre l'équipe en direct.

---

## Phase 9 : User Story 7 - Devs réutilisables et recrutables (P2)

**Objectif** : un dev libéré à sa remise reste dans l'équipe, avec son prénom, et peut être réemployé.

**Test indépendant** : `quickstart.md`, scénario 3 (complet).

- [ ] T037 [US7] Libérer un dev à sa remise : dans `src/canvas/reviews/correction/devCards.ts` (l.200), passer `assignment` à `libre` à la remise (`apres_remise`) sans retirer la carte (FR-010)
- [ ] T038 [US7] Réutiliser un dev libre avant d'en recruter un nouveau pour une nouvelle correction, dans `src/canvas/reviews/correction/correctionDispatch.ts` (spawn, l.67–70) (FR-006). Dépend de T018 (même fichier)

**Checkpoint** : les devs sont réutilisés d'une correction à l'autre.

---

## Phase finale : Polish et transversal

**Objectif** : validation, documentation et nettoyage avant commit.

- [ ] T039 [P] Mettre à jour la documentation liée si elle décrit le workflow des agents : `docs/dev-workflow.md` et `docs/superpowers/advisor-rules.md` (si la règle de modèle change)
- [ ] T040 [P] Retirer le log `[DIAG-INACTIF]` de `src/canvas/cards/AgentCard.tsx` (~l.292) **après accord de l'utilisateur**, pour qu'il ne parte pas dans un commit
- [ ] T041 Lancer les vérifications ciblées : `npx vitest run` sur les fichiers modifiés, `npx tsc --noEmit` (2 à 3 min), `cargo check --locked` et `cargo test` ciblé dans `src-tauri/`
- [ ] T042 Exécuter les scénarios 1 à 7 de `specs/016-orchestrateur-equipe-pieuvre/quickstart.md` sur la PR de test (PR #40), en lançant l'application avec `npm run tauri dev`
- [ ] T043 Commit et push sous le compte `jm-parent`, **après accord de l'utilisateur**. Ne pas pousser ni fusionner sans accord
- [ ] T044 [US1] Refuser une nouvelle revue sur une PR terminée (cas de bord de spec.md, clarification E1) : dans `assignPrToReviewTeam` (`src/canvas/reviews/assignReview.ts`, l.41–50), refuser si une revue de la workspace pour ce `prRef` a un `verdict-final.json`, avec un message explicite (« PR déjà terminée, aucun nouveau cycle »). Ne rien créer côté Rust. Test dans `assignReview.test.ts`
- [ ] T045 [US1] Signaler la panne d'un orchestrateur en plein cycle (cas de bord de spec.md, clarification E2) : dans `src/canvas/reviews/reviewDispatch.ts`, quand la session de l'orchestrateur d'une revue ouverte est absente ou que son processus est terminé sans `verdict-final.json`, signaler la panne sur la carte de la PR et proposer à l'utilisateur de recréer un orchestrateur. Son briefing est construit depuis `reviews/<reviewId>/` (plan, statuts, remises, verdicts), jamais depuis une mémoire de session. Test dans `reviewDispatch.test.ts`
- [ ] T046 [US5] Tester la machine d'état de `read_test_result` (T026) : `reussi`, `echec` et `non_execute` ; `motif` requis pour `echec` et `non_execute`, et un `etat` inconnu n'est jamais lu comme réussi. Module `#[cfg(test)]` dans `src-tauri/src/review_correction.rs` (le créer s'il n'existe pas). Dépend de T026
- [ ] T047 [US4] Tester la reprise du contrôle par les reviewers libres (SC-002) : un reviewer déjà recruté est choisi avant tout nouveau recrutement, et aucune carte n'est créée pour `<source>-control-<n>`. Test dans `src/canvas/reviews/correction/controlReview.test.ts` (le créer s'il n'existe pas). Dépend de T021 et T023
- [ ] T048 [US6] Tester la dérivation du statut affiché sur chaque recrue (SC-004) : `libre`, `en mission`, `en attente` et `bloquée` à partir de `status/<personId>.md` et de `blocage.json` non acquitté. Test dans `src/canvas/statusFile.test.ts` (le créer s'il n'existe pas). Le repérage en moins de 10 s reste une vérification manuelle. Dépend de T034

---

## Dépendances et ordre d'exécution

### Dépendances entre phases

- **Setup (Phase 1)** : aucune dépendance
- **Fondations (Phase 2)** : dépend de Setup ; bloque toutes les stories
- **User stories (Phases 3 à 9)** : dépendent des Fondations
  - US1 puis US2 et US3 (recrutement) ; US4 dépend de US2 et US3 (réutilisation au contrôle)
  - US5 dépend de US3 (le testeur passe par le plan de correction)
  - US6 dépend de T008 (dérivation d'équipe) et est indépendante des autres stories
  - US7 dépend de US3 (même fichier de correction)
- **Polish (phase finale)** : dépend des stories souhaitées

### Dépendances entre tâches (points clés)

- T008 bloque T013, T015, T030
- T006 bloque T024
- T026 bloque T027 et T028
- T009, T029, T032 à T035 et T037 (si UI modifiée) bloquent T036 (passe impeccable)
- T026 bloque T012 (la libération de l'orchestrateur lit le résultat de test)
- T008 bloque T034 (dérivation des statuts d'équipe)
- T018 bloque T038
- T041 et T042 bloquent T043
- T044 à T048 bloquent T041 (vérifications ciblées)

### Opportunités de parallélisme

- Fondations : T003, T004 et T005 en parallèle (fichiers différents)
- US6 : T030 et T031 en parallèle
- Polish : T039 et T040 en parallèle
- Les stories US2 et US3 peuvent avancer en parallèle après US1 (fichiers différents : `reviewDispatch.ts` pour US2, `correctionDispatch.ts` pour US3)

---

## Exemple parallèle : Fondations

```text
Tâche : T003 Étendre PersonRole dans src/canvas/types.ts
Tâche : T004 Étendre DispatchRole dans src/canvas/reviews/correction/types.ts
Tâche : T005 Accepter les rôles dans src-tauri/src/review_correction.rs
```

---

## Stratégie d'implémentation

### MVP (US1 à US4)

1. Phase 1 : Setup
2. Phase 2 : Fondations (bloquant)
3. Phase 3 : US1 (un orchestrateur par PR)
4. Phase 4 et 5 : US2 et US3 (recrutement)
5. Phase 6 : US4 (contrôle réaffecté)
6. **STOP et VALIDER** : scénarios 1, 2, 3 et 7 de `quickstart.md`

### Livraison incrémentale

1. MVP ci-dessus
2. US5 (testeurs) : valider le scénario 4
3. US6 (pieuvre) : passe impeccable, puis scénario 5
4. US7 (réutilisation des devs) : scénario 3 complet
5. Polish : scénario 6 (blocage réapparaissant) et validation finale

---

## Notes

- `[P]` = fichiers différents, sans dépendance
- `[USn]` relie chaque tâche à sa user story
- Une story doit pouvoir se valider seule via sa section « Test indépendant »
- Les contrôles Tauri (`build.rs`, `capabilities/default.json`, `generate_handler!`) doivent être synchronisés à chaque nouvelle commande (T026, T027)
- Ne pas lancer `/speckit-implement` ni `specify workflow run` : l'exécution passe par Superpowers (constitution, principe 3)
