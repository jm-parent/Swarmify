# Tasks: Navigation retour et réorganisation du workspace

**Input**: Documents de conception dans `/specs/006-workspace-layout/`

**Prerequisites**: plan.md (requis), spec.md (requis pour les user stories), research.md, data-model.md, contracts/, quickstart.md

**Tests**: inclus pour la logique pure (`viewHistory`, `workspaceLayout`, commande du chat), car `plan.md` (Testing), `research.md` (R8) et `quickstart.md` définissent cette couverture. Pas de test React Flow : la validation de l'interface passe par `quickstart.md` et la passe impeccable.

**Organization**: tâches regroupées par user story. Chaque story reste testable seule, sauf US3 qui réutilise la fonction `useReorganizeWorkspace()` de US2 (voir Dependencies).

## Format: `[ID] [P?] [Story] Description`

- **[P]** : peut tourner en parallèle (fichiers différents, pas de dépendance non terminée ; pour les tests, écrits avant l'implémentation)
- **[Story]** : US1 (Retour, P1), US2 (bouton Réorganiser, P2), US3 (commande du chat, P3)

## Path Conventions

Racine du worktree : `C:\Devs\Swarmify\.worktrees\workspace-layout`. Chemins relatifs à `src/`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: établir une baseline avant toute modification

- [ ] T001 Lancer `npm test` puis `npm run build` dans le worktree `workspace-layout` et noter les échecs préexistants, pour ne pas les attribuer à cette feature

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: store de vue mémorisée, utilisé par US1 (capture et Retour) et US2 (capture avant cadrage, FR-009)

**⚠️ CRITICAL**: aucune tâche US1 ou US2 ne peut démarrer avant la fin de cette phase

- [ ] T002 [P] Créer `src/canvas/viewHistory.ts` : store zustand exposant `remember(viewport)` (écrase la vue précédente, un seul niveau, FR-003), `take()` (renvoie la vue puis la vide, FR-002) et `clear()`. L'état est `Viewport | null`, non persisté : il ne doit pas entrer dans `nodes` (sinon autosave, `persistence.ts:59`)
- [ ] T003 [P] Créer `src/canvas/viewHistory.test.ts` : `remember` écrase la vue précédente, `take` renvoie puis vide, `clear` remet à `null`

**Checkpoint**: le store de vue est disponible et testé ; US1 et US2 peuvent démarrer

---

## Phase 3: User Story 1 - Revenir à la vue précédente après un zoom (Priority: P1) 🎯 MVP

**Goal**: après un zoom déclenché par les contrôles de zoom ou un clic sur un agent, un bouton « Retour » restaure la vue précédente.

**Independent Test**: ouvrir une vue du workspace, cliquer sur « Ajuster » (ou sur un agent dans le panneau), vérifier que « Retour » apparaît, cliquer dessus et vérifier que la vue initiale est restaurée à l'identique. Le bouton disparaît après usage. Un second zoom écrase la vue mémorisée.

- [ ] T004 [US1] Dans `src/canvas/ZoomBar.tsx`, appeler `remember(getViewport())` avant `resetZoom` (« 100 % ») et avant `fitView` (« Ajuster ») (FR-001)
- [ ] T005 [US1] Dans `src/canvas/ZoomBar.tsx`, ajouter le bouton « Retour », visible seulement si `viewHistory` contient une vue. Au clic : `setViewport(saved, { duration: 200 })` puis `take()` (FR-002, FR-003)
- [ ] T006 [P] [US1] Dans `src/canvas/Board.tsx` (`BoardCanvas`), appeler `clear()` quand `workspaceId` change, pour qu'une vue d'un autre workspace ne soit jamais restaurée (choix à confirmer, voir Notes)
- [x] T007 [US1] Dans `src/canvas/supervision/useJumpToCard.ts`, appeler `remember(getViewport())` avant le `fitView` avec `JUMP_PADDING_PX` (FR-001 : clic sur un agent depuis le bandeau ou le panneau). **BLOQUÉ** : ce fichier n'existe que sur `feature/supervision` ; à faire après rebase (voir Dependencies)

**Checkpoint**: User Story 1 fonctionnelle et testable seule (sans T007, « Retour » fonctionne pour « 100 % » et « Ajuster »)

---

## Phase 4: User Story 2 - Réorganiser le workspace par bouton (Priority: P2)

**Goal**: un bouton « Réorganiser » place chaque groupe en bloc en grille, sans chevauchement, et les cartes hors groupe dans un bloc séparé. Chaque groupe est rangé en grille la plus carrée possible (colonnes = ceil(√n)) ; le workspace est cadré en 16:9.

**Independent Test**: créer un board avec deux groupes (3 agents et 5 agents) et deux cartes hors groupe, cliquer sur « Réorganiser ». Vérifier : chaque groupe forme un bloc en grille sans chevauchement, les cartes hors groupe sont dans leur propre bloc, le groupe de 3 forme une grille 2 × 2, le cadrage couvre le workspace, et « Retour » restaure la vue d'avant.

- [ ] T008 [P] [US2] Créer `src/canvas/groups/workspaceLayout.ts` avec `layoutWorkspace(nodes: BoardNode[]): BoardNode[]`, fonction pure. Règles (research.md R3) : un bloc par groupe (`listGroups`, `membersOf`) et un bloc hors groupe ; membres triés par position actuelle (y puis x, clarification Q5, FR-005) ; cellule = max des membres (comme `arrangeGroup`) ; nombre de colonnes `squareColumns(n)` = `ceil(√n)` pour un groupe (FR-006), et `c` minimisant `|c·cellW − ceil(n/c)·cellH|` en pixels pour les cartes hors groupe ; empaquetage en étagères triées par coin haut-gauche actuel, largeur de rangée choisie pour que la boîte englobante du workspace soit la plus proche d'un 16:9 (research R3), espacement `BLOCK_GAP`, aucun chevauchement (FR-007) ; origine = coin haut-gauche de la boîte englobante actuelle ; board vide renvoyé inchangé
- [ ] T009 [P] [US2] Créer `src/canvas/groups/workspaceLayout.test.ts` : pas de chevauchement entre blocs ; groupe de 3 agents en grille 2 × 2 ; carte hors groupe dans un bloc séparé ; board vide inchangé ; idempotence (`layoutWorkspace(layoutWorkspace(x))` égale `layoutWorkspace(x)`)
- [ ] T010 [US2] Dans `src/canvas/groups/groupOps.ts`, `arrangeGroup` utilise `squareColumns(n)` = `ceil(√n)`, exporté et partagé avec `workspaceLayout.ts`, pour que « Réarranger » suive FR-006. Tests : `groupOps.test.ts` (5 agents → 3 × 2)
- [ ] T011 [US2] Dans `src/canvas/boardStore.ts`, ajouter l'action `reorganizeWorkspace()` sur le modèle de `arrangeGroup` (l.347) : calcul via `layoutWorkspace`, sortie sans effet si rien ne change, `checkpoint()`, puis `set({ nodes })` (l'autosave existant couvre FR-008)
- [ ] T012 [US2] Dans `src/canvas/Board.tsx`, ajouter le hook `useReorganizeWorkspace()` qui retourne `reorganize(): boolean`. Ordre : `remember(getViewport())`, `reorganizeWorkspace()`, puis dans `requestAnimationFrame` un `fitView({ padding: FIT_PADDING_PX, duration: 200 })` (FR-009). Si rien ne change, ne rien mémoriser ni cadrer (choix à confirmer)
- [ ] T013 [US2] Dans `src/canvas/ZoomBar.tsx`, ajouter le bouton « Réorganiser » à côté de « 100 % » et « Ajuster » (FR-004). Il appelle `reorganize` fourni par `Board.tsx` (`ZoomBar` monté l.312)

**Checkpoint**: User Story 2 fonctionnelle et testable seule ; US1 et US2 fonctionnent ensemble (« Retour » restaure la vue d'avant la réorganisation)

---

## Phase 5: User Story 3 - Déclencher la réorganisation depuis le chat du workspace (Priority: P3)

**Goal**: la commande `reorganize` du chat du workspace produit le même résultat que le bouton « Réorganiser ». Elle n'est pas exposée au shell des agents ni à la CLI (FR-012).

**Independent Test**: depuis le chat du workspace, taper la commande `reorganize` et vérifier que le workspace se réorganise comme avec le bouton. Vérifier aussi le message de retour : « Workspace réorganisé. » ou « Rien à réorganiser. ».

- [ ] T014 [P] [US3] Dans `src/chat/commands.ts`, ajouter `reorganize: () => boolean` à l'interface `ChatContext` et enregistrer la commande `reorganize` (sans argument, via `register` l.38). Elle renvoie un statut `ok` avec « Workspace réorganisé. » ou « Rien à réorganiser. » selon `ctx.reorganize()` (contrat `contracts/chat-reorganize-command.md`, FR-010, FR-011)
- [ ] T015 [US3] Dans `src/chat/ChatBar.tsx`, passer `reorganize` (issu de `useReorganizeWorkspace()`) à `setChatContext` (FR-011)
- [ ] T016 [P] [US3] Ajouter à `src/chat/registry.test.ts` un cas pour la commande `reorganize` (import de `./commands`, contexte factice) : statut `ok` et message « Workspace réorganisé. » quand `reorganize` renvoie `true`, « Rien à réorganiser. » quand il renvoie `false`, un seul appel de `ctx.reorganize`. Pas de fichier `commands.test.ts` dans le repo

**Checkpoint**: les trois stories sont fonctionnelles ; la commande du chat donne le même résultat que le bouton

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: validation transverse et passe d'interface

- [ ] T017 Lancer `npm test -- src/canvas/groups/workspaceLayout.test.ts src/canvas/viewHistory.test.ts`, puis `npm test -- src/chat`, puis `npm test` complet et `npm run build`
- [ ] T018 [P] Vérifier FR-012 : aucun code de `src-tauri/` ni d'exposition au shell des agents ne lit le registre de commandes ni n'appelle `reorganize`
- [ ] T019 Exécuter les 10 scénarios manuels de `quickstart.md` sur l'app Tauri en mode dev (`npm run tauri dev` ou la commande habituelle du projet)
- [x] T020 Passe impeccable sur les composants modifiés (`ZoomBar.tsx`, `Board.tsx`, `ChatBar.tsx`) après implémentation et avant la revue de code (exigence de `AGENTS.md`) — corrections appliquées : vue Retour vidée au changement de workspace, aria/title du Retour, focus-visible, nowrap, constante FIT_PADDING_PX, prefers-reduced-motion. Point « cadrage après réorganisation » reporté à T019.
- [x] T021 Relire le Constitution Check de `plan.md` après implémentation et consigner tout écart (relu : aucun écart ; périmètre vérifié sur le diff, 3 fichiers de logique nouveaux et 7 fichiers source modifiés)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)** : aucune dépendance
- **Foundational (Phase 2)** : dépend de Setup ; bloque US1 et US2
- **US1 (Phase 3)** : dépend de Foundational. T007 dépend en plus du rebase de `feature/workspace-layout` sur `feature/supervision` (décision utilisateur en attente)
- **US2 (Phase 4)** : dépend de Foundational. T010 et T011 dépendent de T008 ; T012 dépend de T011 ; T013 dépend de T012 et de T005 (même fichier `ZoomBar.tsx`)
- **US3 (Phase 5)** : dépend de T012 (hook `useReorganizeWorkspace`), donc de US2. C'est une dépendance réelle, pas une indépendance de story
- **Polish (Phase 6)** : dépend de toutes les stories souhaitées

### User Story Dependencies

- **US1 (P1)** : indépendante après Foundational (sans T007)
- **US2 (P2)** : indépendante de US1, mais T012 réutilise le store de Foundational pour FR-009
- **US3 (P3)** : dépend de US2 (T012)

### Within Each User Story

- Tests écrits avant l'implémentation (T003, T009, T016)
- Logique pure (`viewHistory`, `workspaceLayout`) avant les composants qui la câblent
- Store (`boardStore`) avant le hook, hook avant les boutons et la commande

### Parallel Opportunities

- Phase 2 : T002 et T003 (fichiers distincts, TDD)
- US2 : T008 et T009 ensemble (TDD)
- US1 : T006 en parallèle de T004 (fichiers distincts)
- US3 : T014 et T016 ensemble
- Polish : T018 en parallèle des autres vérifications

---

## Parallel Example: User Story 2

```bash
# Écrire la logique et ses tests ensemble (TDD) :
Task: "Créer src/canvas/groups/workspaceLayout.ts avec layoutWorkspace"
Task: "Créer src/canvas/groups/workspaceLayout.test.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 : Setup (baseline)
2. Phase 2 : Foundational (`viewHistory`)
3. Phase 3 : US1 sans T007 (« Retour » pour « 100 % » et « Ajuster »)
4. **STOP et valider** : les scénarios 1 à 3 de `quickstart.md`
5. Ajouter T007 après rebase sur `feature/supervision`

### Incremental Delivery

1. Setup + Foundational → store prêt
2. US1 → validation → MVP
3. US2 → validation (bouton et cas 3 agents)
4. US3 → validation (commande du chat)
5. Polish → validation complète, impeccable, revue

---

## Notes

- Choix à confirmer avant ou pendant l'implémentation : T006 (Retour effacé au changement de workspace), T012 (pas de mémorisation ni de cadrage si rien ne change), T010 (« Réarranger » suit la grille ceil(√n) des groupes, choix confirmé par l'utilisateur), placement du bouton (ZoomBar supposé)
- T007 et le rebase sont bloqués par la décision de l'utilisateur sur `feature/supervision` / PR #11
- `move_camera` du chat n'est pas dans FR-001 : non couvert par cette feature
- Ne pas exécuter `/speckit-implement` : exécution via Superpowers (`executing-plans` ou `subagent-driven-development`) sur ce fichier
- [P] = fichiers distincts, sans dépendance non terminée ; [Story] relie chaque tâche à sa user story

---

## Phase 7: Convergence

- [x] T022 Retirer le glissement animé des cartes lors de la réorganisation (`src/canvas/animations/reorganizeMotion.ts` et son test, appelés par `src/canvas/useReorganizeWorkspace.ts`) : ni la spec ni le plan ne le demandent, et sa séquence (jusqu'à ~1,8 s avant le cadrage final) fait dépasser la limite de 1 s. Ne garder que le cadrage unique de 200 ms prévu par le plan — per SC-002 / plan.md Performance Goals (unrequested, conflict). **Rétabli ensuite** : la séquence est remise (validée par le porteur du projet, ~1,8 s), SC-002 passe à moins de 2 s.
