# Tasks : Roster d'agents recrutés

**Input** : [plan.md](./plan.md), [spec.md](./spec.md), [data-model.md](./data-model.md), [research.md](./research.md), [contracts/file-contracts.md](./contracts/file-contracts.md), [quickstart.md](./quickstart.md)

**Exécution** : `superpowers:subagent-driven-development` ou `superpowers:executing-plans`, sans `/speckit-implement`. Subagents en `claude-haiku-5.5`, consultation de l'Advisor selon [advisor-rules.md](../../docs/superpowers/advisor-rules.md).

**Tests** : non demandés dans la spec. Seuls quelques tests ciblés sont prévus (T036 et T037), pour les trois comportements les plus faciles à casser : plafond du journal, suffixe de prénom, identifiant ASCII. Ils peuvent être retirés sans toucher au reste.

**Organisation** : par user story. US1 et US2 sont P1 (MVP = US1). US3 et US4 sont P2. FR-017 à FR-020 n'ont pas de scénario dans les user stories ; ils sont rattachés à US3 (voir la note en fin de fichier).

## Format : `[ID] [P?] [Story] Description`

- **[P]** : parallélisable (fichiers différents, pas de dépendance non terminée)
- **[Story]** : US1 à US4, uniquement dans les phases de user story

---

## Phase 1 : Setup

**Objectif** : préparer les fichiers vides nécessaires aux phases suivantes.

- [ ] T001 Créer `src-tauri/src/agent_log.rs` (module vide, avec `pub fn append_capped` et `pub fn read_log` en signature) et le déclarer par `mod agent_log;` dans `src-tauri/src/lib.rs` (à côté de `mod pty;`, l.6)

---

## Phase 2 : Fondations (bloquant pour toutes les stories)

**Objectif** : modèle de personne, journal plafonné et commandes Tauri. Aucune story ne démarre avant la fin de cette phase.

- [ ] T002 [P] Ajouter les champs de personne à `CardData` dans `src/canvas/types.ts`, conformément à [data-model.md](./data-model.md) :
  - `personId` : string, `[a-z0-9-]+`, généré une fois, jamais modifié
  - `displayName` : string libre, accents et suffixe « 2 » permis, peut changer, jamais dans un chemin
  - `assignment` : `"libre" | "en mission"`
  - `status` : déjà présent (`CardStatus`, `src/canvas/types.ts:15`), réutilisé pour l'axe terminal de FR-018. Ne pas ajouter de champ `terminal` : il existe déjà pour la configuration du terminal
  - `role` : `"orchestrateur" | "architecte" | "reviewer" | "dev"`, vide quand libre
  - `statusLine` : string optionnelle, absente tant qu'aucune ligne d'état n'existe
- [ ] T003 [P] Implémenter dans `src-tauri/src/agent_log.rs` `append_capped` : conserve 1 Mio, réécrit le fichier dès qu'il dépasse 2 Mio en supprimant les lignes les plus anciennes, crée le dossier `logs/` si absent (FR-020, [research.md](./research.md))
- [ ] T004 Exposer dans `src-tauri/src/agent_log.rs` et enregistrer dans `generate_handler!` (`src-tauri/src/lib.rs`, l.40) les commandes `append_agent_log`, `read_agent_log` et `delete_agent_log` décrites dans [contracts/file-contracts.md](./contracts/file-contracts.md). Refuser tout `personId` qui ne passe pas `is_valid_id` (`src-tauri/src/reviews.rs`, l.76). Dépend de T003.
- [ ] T005 Ajouter un paramètre optionnel `logPath` à `pty_spawn` dans `src-tauri/src/pty.rs` (l.60). Dans le thread lecteur (l.112), copier chaque chunk vers `logPath` via `append_capped` **après** l'émission de `pty-output`, pour ne pas retarder l'affichage. Dépend de T003.
- [ ] T006 [P] Ajouter dans `src/canvas/agentNames.ts` la génération de `personId` : slug ASCII du prénom (accents retirés, minuscules, tirets), suffixe numérique si collision avec les `personId` déjà présents dans le board. Le `personId` ne change jamais après création.

**Checkpoint** : `append_capped` et les commandes de journal fonctionnent seuls. Les champs de `CardData` compilent.

---

## Phase 3 : User Story 1 - Recruter des personnes nommées pour chaque rôle (P1) 🎯 MVP

**Objectif** : chaque agent créé dans une revue ou une correction porte un prénom du pool.

**Test indépendant** : lancer une revue sur une PR. Chaque carte d'agent porte un prénom distinct. Orchestrateur et architecte ont un logo de rôle, relecteurs et devs n'en ont pas.

- [ ] T007 [US1] Recruter avec un nom à la création de carte dans `src/canvas/boardStore.ts` (appel de `pickAgentName` l.46) : renseigner `personId`, `displayName` et `assignment: "libre"`. Dépend de T002, T006.
- [ ] T008 [US1] Passer les créations de `create_agent` (`src/chat/commands.ts`, l.73) et `add_reviewer` (l.346 à 388) par le même chemin de recrutement que T007.
- [ ] T009 [US1] Passer les créations de devs (`devStartCommand`, `src/chat/commands.ts` l.417) et de l'orchestrateur de correction (`add_correction_agent`, l.390 à 477) par le chemin de recrutement de T007.
- [ ] T010 [US1] Remplacer les noms fixes dans `initial_dispatch_plan` (`src-tauri/src/review_correction.rs`, l.658 à 669) : `"orchestrateur"` (l.668) et `"architecte"` (l.669) deviennent le `displayName` recruté. Les briefs restent écrits sous `briefs/<personId>.md` par `dispatch_agent` (l.645).
- [ ] T011 [US1] Mettre à jour le prompt de plan dans `src/canvas/reviews/reviewDispatch.ts` (l.94) : l'orchestrateur reçoit les prénoms du pool pour ses relecteurs, et les fichiers sont référencés par `personId`.
- [ ] T012 [US1] Afficher le `displayName` et le logo de rôle dans `src/canvas/cards/AgentCard.tsx` : logo uniquement pour `orchestrateur` et `architecte` (FR-005). Point de couleur conservé. Dépend de T007.

**Checkpoint** : une revue complète crée des agents nommés, avec logo seulement pour l'orchestrateur et l'architecte.

---

## Phase 4 : User Story 2 - Réutiliser une personne libre au lieu de recruter (P1)

**Objectif** : un cycle (contrôle, correction, relance) réutilise une personne libre du rôle requis.

**Test indépendant** : terminer une revue avec deux relecteurs libres, lancer un contrôle. Aucune carte n'est ajoutée, et une personne libre reprend la mission.

- [ ] T013 [US2] Réutiliser un relecteur libre dans `src/canvas/reviews/assignReview.ts` avant tout recrutement (FR-006). Un relecteur libre peut être réaffecté même s'il a déjà relu la PR (FR-007). Le plafond de 4 compte seulement les relecteurs `en mission` de la revue en cours (FR-011). Dépend de T002.
- [ ] T014 [US2] Relancer la personne réaffectée sur sa carte existante, sans nouvelle carte : `pendingLaunch` dans `src/canvas/types.ts` pour le relancement, nouveau brief dans `briefs/<personId>.md`, conversation CLI reprise via `terminal.sessionId` de la carte, déjà persisté dans le board (`src/canvas/boardFile.ts`, l.91) et relancé par `src/canvas/terminal/launch.ts` (l.57 à 64, `claude --resume` / `copilot --resume=`) (FR-008). Aucun nouveau mécanisme. Dépend de T013.
- [ ] T015 [US2] Réutiliser un dev libre dans `src/canvas/reviews/correction/devCards.ts` (`trackDevCard`, l.38) : un dev `en mission` n'est jamais réutilisé (sa carte est liée à un `cardId`, pas à une personne). Dépend de T002.
- [ ] T016 [US2] Réutiliser l'orchestrateur libre entre cycles dans `src-tauri/src/review_correction.rs` (`dispatch_plan_for`, l.687 ; `cycle_folder`, l.679). Conserver la limite de deux cycles et le dossier propre du contrôle (FR-016). Dépend de T010.
- [ ] T017 [US2] Utiliser `personId` pour les dossiers et fichiers de contrat par relecteur (`findings/<personId>/`, FR-015) dans `src-tauri/src/review_dispatch.rs` (`read_review_plan`, `record_review_reviewers`) et `src/canvas/reviews/reviewerTracking.ts`. Dépend de T002.

**Checkpoint** : un contrôle après une revue ne crée aucune carte supplémentaire quand des relecteurs libres existent.

---

## Phase 5 : User Story 3 - Libérer les personnes en fin de mission et tenir le registre (P2)

**Objectif** : fin de mission → personne libre, carte conservée. Registre complet, avec retrait à la suppression de carte.

**Test indépendant** : terminer une mission de relecteur, vérifier « libre » et la carte encore visible. Supprimer une carte et vérifier que la personne disparaît du registre.

### Affectation et journal

- [ ] T018 [US3] Passer en « en mission » au dispatch du brief, et en « libre » à la fin de mission (finding remis pour un relecteur ; commit ou échec pour un dev) dans `src/canvas/reviews/reviewerTracking.ts` et `src/canvas/reviews/correction/devCards.ts`. Chaque changement écrit une ligne dans `logs/<personId>.log` via `append_agent_log` (FR-009). Dépend de T004, T013, T015.
- [ ] T019 [US3] Renseigner `status` (`running`, `waiting`, `idle`, `error`) à partir de `pty-exit` (`src-tauri/src/pty.rs`, l.155) et des fichiers de résultat dans `src/canvas/reviews/reviewerTracking.ts`. Dépend de T002, T005.
- [ ] T020 [US3] Conserver la carte après la fin de mission dans `src/canvas/boardStore.ts` : aucune suppression sur passage à « libre » (FR-010).
- [ ] T021 [US3] Ajouter au registre toute carte d'agent créée à la main, via le même chemin que T007 (FR-013). Le registre est dérivé des cartes agent du board (voir [research.md](./research.md), point 1), donc aucun stockage à part.
- [ ] T022 [US3] Supprimer la personne quand sa carte est retirée dans `src/canvas/boardStore.ts` (FR-014). Appeler `delete_agent_log` pour `logs/<personId>.log` et supprimer `status/<personId>.md`. Dépend de T004.

## Phase 6 : User Story 4 - Recycler les prénoms quand le pool est épuisé (P2)

**Objectif** : pool épuisé → prénom du pool suivi d'un chiffre (« Léo 2 »), distinct de tous les noms du registre.

**Test indépendant** : remplir le pool, recruter une personne de plus. Elle reçoit « <prénom> 2 », et aucun nom du registre n'est dupliqué.

- [ ] T023 [US4] Ajouter le suffixe dans `pickAgentName` (`src/canvas/agentNames.ts`, l.23 à 26) : quand le pool est épuisé, retourner le premier prénom libre suivi de « 2 », puis « 3 », etc., en vérifiant `taken` à chaque essai (FR-012).
- [ ] T024 [US4] Passer les noms du registre (`takenTitles`) depuis `src/canvas/boardStore.ts` (l.46) à `pickAgentName` pour que le suffixe tienne compte des personnes existantes. Dépend de T023.

---

## Phase 7 : User Story 5 - Suivre le statut et l'historique de chaque personne (P2)

**Objectif** : chaque personne a un statut lisible sur sa carte, un brief consultable et un historique CLI en direct, accessibles par clic droit.

**Test indépendant** : lancer une personne, vérifier la ligne de statut sur la carte, ouvrir le brief et l'historique CLI par clic droit, et vérifier que l'historique reste lisible après fermeture de la carte.

### Statut et carte

- [ ] T025 [US5] Lire `status/<personId>.md` dans `src/canvas/reviews/reviewerTracking.ts` et `src/canvas/reviews/correction/devCards.ts` pour renseigner `statusLine` (FR-017). Absent : ligne neutre, sans texte inventé (FR-018). Dépend de T002.
- [ ] T026 [US5] Demander au CLI, dans les prompts de `src/chat/commands.ts` et `src/canvas/reviews/reviewDispatch.ts`, de tenir `status/<personId>.md` à jour à chaque étape (une ligne d'état, heure de la dernière mise à jour) (FR-017). Dépend de T011, T025.
- [ ] T027 [US5] Afficher dans `src/canvas/cards/AgentCard.tsx` deux informations distinctes : affectation et statut terminal, plus `statusLine` pour une personne en mission (FR-018). Dépend de T012, T019, T025.

### Menus et modales

- [ ] T028 [US5] Ajouter un clic droit sur `src/canvas/cards/AgentCard.tsx` ouvrant un menu radial, avec `src/canvas/RadialMenu.tsx` et `src/canvas/radialLayout.ts`, comme le clic droit du workspace (`src/canvas/Board.tsx`, l.461). Actions : « Voir le brief » (orchestrateur de review ou de correction, relecteur, dev, architecte) et « Voir l'historique CLI » (toutes les personnes) (FR-019, FR-020). Dépend de T027, T029, T030.
- [ ] T029 [P] [US5] Créer `src/canvas/modals/BriefModal.tsx` (nouveau dossier) : modale en lecture seule du contenu de `briefs/<personId>.md` (FR-019).
- [ ] T030 [P] [US5] Créer `src/canvas/modals/CliHistoryModal.tsx` : affiche `logs/<personId>.log` via `read_agent_log`, se met à jour en direct pendant que le CLI tourne, et reste disponible après fermeture de la carte (FR-020). Les codes ANSI sont retirés à l'affichage seulement, le fichier garde les octets bruts ([research.md](./research.md)). Dépend de T004.
- [ ] T031 [US5] Étendre la carte existante `src/canvas/agentsPanel/AgentsPanelCard.tsx` (`agents-panel`, pas de nouveau type de carte) en registre des personnes (FR-018) : chaque ligne affiche le rôle et l'affectation, et une légende des statuts construite depuis `cardStateView` apparaît en pied de panneau. C'est le seul endroit où la légende des couleurs apparaît (décision utilisateur). Le workspace n'affiche que la couleur de statut. Les filtres et l'ordre ne changent pas. Dépend de T021.

---

## Phase 8 : Polish et transverse

- [ ] T032 [P] Mettre à jour [plan.md](./plan.md) (Project Structure) avec les fichiers ajoutés en cours de tâches qui n'y figurent pas : `src/canvas/modals/` (déjà noté comme nouveau). Le registre des personnes est porté par `src/canvas/agentsPanel/AgentsPanelCard.tsx` (pas de `RosterCard.tsx`).
- [ ] T033 [P] Mettre à jour [docs/programs/pr-review.md](../../docs/programs/pr-review.md) si le comportement final diverge du contrat `personId` ou des chemins `status/` et `logs/`.
- [ ] T034 Passe `impeccable` sur les composants canvas modifiés (`AgentCard.tsx`, `RadialMenu` utilisé sur les cartes, `BriefModal.tsx`, `CliHistoryModal.tsx`, `AgentsPanelCard.tsx`) avant la revue de code (exigence de `AGENTS.md`).
- [ ] T035 Mesurer sur Windows la longueur maximale du `startCommand` avec le prompt de plan (point ouvert de [research.md](./research.md)). Si la limite est dépassée, déplacer le contenu dans le brief.
- [ ] T036 [P] Test ciblé Rust : `append_capped` garde 1 Mio, réécrit au-delà de 2 Mio et supprime les lignes les plus anciennes (`src-tauri/src/agent_log.rs`).
- [ ] T037 [P] Test ciblé Vitest dans le nouveau fichier `src/canvas/agentNames.test.ts` (les tests du projet sont co-localisés, ex. `src/canvas/boardStore.test.ts`) : `pickAgentName` ajoute « 2 » quand le pool est épuisé, sans doublon avec `taken` ; la génération de `personId` ne produit que `[a-z0-9-]+` pour un prénom accentué.
- [ ] T038 Exécuter les scénarios de [quickstart.md](./quickstart.md) (dont le scénario 6 sur la fiabilité de `status/<personId>.md`) et les commandes automatisées : `npm run test`, `npm run build`, `cargo test` dans `src-tauri`.

---

## Dépendances

### Ordre entre phases

- **Phase 1 (Setup)** : aucune dépendance.
- **Phase 2 (Fondations)** : dépend de la Phase 1. **Bloque toutes les stories.**
- **US1 et US2** (P1) : dépendent de la Phase 2. US2 dépend de T007 et T010 pour le recrutement et le nom de l'orchestrateur.
- **US3** (P2) : dépend de US2 pour la libération (T018 utilise T013 et T015).
- **US4** (P2) : dépend de T006 et T007. Indépendant de US2 et US3.
- **US5** (P2) : dépend de T002 et T007 (statut, carte, menus). Les commandes de journal de T004 sont requises pour les modales.
- **Polish** : après toutes les stories.

### Dans chaque story

- Modèle (Phase 2) avant services et composants.
- Affectation (T018) avant statut (T025) et menus (T028).
- Commandes de journal (T004) avant les modales (T030) et la suppression (T022).

## Exemple de parallélisme

```text
Phase 2 : T002 et T003 en parallèle (fichiers différents), puis T004 et T005.
US1 : T008 et T009 sont séquentiels (même fichier `src/chat/commands.ts`) ; T010 et T011 sont indépendants (fichiers différents).
US5 : T029 et T030 en parallèle (deux modales distinctes).
Polish : T036, T037 en parallèle.
```

## Stratégie de livraison

1. **MVP** : Phases 1 à 3 (US1). Une revue crée des agents nommés avec logo de rôle.
2. **Réutilisation** : Phase 4 (US2). Les contrôles réutilisent les personnes libres.
3. **Registre et libération** : Phase 5 (US3) et suffixe des prénoms : Phase 6 (US4).
4. **Statut et historique** : Phase 7 (US5).
5. **Finition** : Phase 8.

---

## Notes

- **Couverture** : FR-017 à FR-020 (statut, menus radiaux, brief, historique CLI) sont couverts par la User Story 5, ajoutée dans `spec.md` directement (et non via `/speckit-specify`, qui aurait créé un nouveau numéro de feature).
- **Note sur les décisions** : le journal garde les octets bruts et le retrait des codes ANSI se fait à l'affichage (décision du plan, pas confirmée par l'utilisateur).
- **Note sur les chemins** : `status/` et `logs/` sont décrits dans [contracts/file-contracts.md](./contracts/file-contracts.md). Un chemin absent du code aujourd'hui est une création, pas une modification.
