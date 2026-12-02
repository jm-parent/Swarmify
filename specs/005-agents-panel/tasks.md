# Tâches : Panneau de gestion des agents

**Entrée** : `specs/005-agents-panel/` (plan.md, spec.md, research.md, data-model.md, quickstart.md)
**Prérequis** : plan.md (obligatoire), spec.md (obligatoire), research.md, data-model.md, quickstart.md

**Tests** : demandés par research.md R9 (tests de modèle purs et un test de rendu de carte). Ils sont inclus dans les phases des user stories.

**Organisation** : les tâches sont regroupées par user story pour permettre une implémentation et un test indépendants.

## Format

`- [ ] Txxx [P?] [USn?] Description avec chemin de fichier`

- `[P]` : tâche parallélisable (fichiers différents, sans dépendance sur une tâche incomplète)
- `[USn]` : user story concernée (phases 3 à 5 uniquement)

---

## Phase 1 : Setup (vérification de base)

**But** : confirmer que la branche part d'un état vert avant toute modification.

- [x] T001 Exécuter `npx tsc --noEmit` et `npx vitest run src/canvas src/settings` depuis la racine du worktree `C:\Devs\Swarmify\.worktrees\supervision` et noter la base verte

---

## Phase 2 : Fondations (prérequis bloquants)

**But** : extraire les briques partagées avec le bandeau, sans changer son rendu ni son comportement (FR-012), et déclarer le nouveau type de carte.

**⚠️ CRITIQUE** : aucune tâche des phases 3 à 5 ne peut démarrer avant la fin de cette phase.

- [x] T002 [P] Ajouter `"agents-panel"` à l'union `CardType` dans `src/canvas/types.ts` (ligne 4)
- [x] T003 [P] Ajouter `"agents-panel"` au tableau `CARD_TYPES` dans `src/canvas/boardFile.ts` (ligne 6). Contrainte (data-model §1) : « Doit figurer dans `CARD_TYPES`, sinon `parseBoard` ignore le nœud »
- [x] T004 Extraire `agentSupervisionState(card, signal, hooksEnabled)` dans `src/canvas/supervision/deriveSupervision.ts`. Elle retourne `"waiting" | "active" | "error" | "idle"` et reprend la règle de `classify` (ligne 77) et de `usableSignal` (ligne 65). Elle inclut les agents inactifs (`idle`). `deriveSupervision` (ligne 28) l'appelle et ignore toujours les `idle`. Ajouter un test dans `src/canvas/supervision/deriveSupervision.test.ts` : un agent sans signal utilisable retourne `idle`, et `waiting` vaut zéro quand `hooksEnabled` est faux (FR-008)
- [x] T005 [P] Créer `src/canvas/supervision/groupSections.ts` en déplaçant `sectionsOf` de `src/canvas/supervision/SupervisionBanner.tsx` (ligne 36). La fonction doit être générique sur `{ groupId, groupTitle }`. Contrainte (data-model §3) : « Les sections suivent l'ordre des groupes du canevas. « Sans groupe » est toujours en dernier. »
- [x] T006 [P] Créer `src/canvas/supervision/useJumpToCard.ts` en déplaçant `jumpToCard` de `src/canvas/supervision/SupervisionBanner.tsx` (ligne 70), avec son appel à `fitView` sur la carte (`nodes: [{ id }]`, `FIT_PADDING_PX`, durée 300 ms) et le focus du textarea xterm
- [x] T007 Faire consommer `groupSections.ts` et `useJumpToCard.ts` par `src/canvas/supervision/SupervisionBanner.tsx`. Le fichier `SupervisionBanner.test.tsx` doit passer sans modification. Dépend de T004, T005, T006

**Point de contrôle** : `npx vitest run src/canvas/supervision` passe et le bandeau est inchangé.

---

## Phase 3 : User Story 1, voir l'état de tous mes agents, groupés (P1) 🎯 MVP

**Objectif** : un panneau sur le canevas liste tous les agents du workspace, regroupés par groupe de canevas, avec leur état.

**Test indépendant** : ajouter le panneau, créer deux agents dans deux groupes et un agent sans groupe. Vérifier que chacun apparaît dans la bonne section avec son état, et que « Sans groupe » est en dernier.

### Tests de la US1

- [x] T008 [US1] Écrire `src/canvas/agentsPanel/agentsPanelModel.test.ts` avec les cas suivants : initiales, ordre des lignes, regroupement par section, groupe inconnu rangé dans « Sans groupe », et compteur `waiting` à zéro quand les hooks sont désactivés. Dépend de T004, T005

### Implémentation de la US1

- [x] T009 [US1] Créer `src/canvas/agentsPanel/agentsPanelModel.ts` avec les fonctions pures de lignes, sections et compteurs. Contraintes à respecter (data-model §2 et §3) :
  - Initiales : « Première lettre des deux premiers mots, en majuscules. Un seul mot : deux premières lettres. Vide : `?` »
  - Ordre : « en attente, puis actif, puis erreur, puis inactif, puis nom (ordre alphabétique, insensible à la casse) »
  - Compteurs : « `{ total, active, waiting }` calculés sur **toutes** les lignes de la section, avant filtrage »
  - « Un agent dont `groupId` ne correspond à aucun groupe existant tombe dans « Sans groupe » »
  - Dépend de T004, T005
- [x] T010 [P] [US1] Ajouter le cas `"agents-panel"` dans `createCard` de `src/canvas/boardStore.ts` (ligne 18). Titre « Gestion des Agents ». Ce titre ne passe pas par `pickAgentName`. Le nœud n'a pas de `parentId`. Dépend de T002
- [x] T011 [P] [US1] Ajouter un bouton « Ajouter le panneau des agents » dans `src/canvas/AddBar.tsx` (lignes 36 à 51), sur le modèle des boutons existants. Dépend de T002
- [x] T012 [US1] Créer `src/canvas/agentsPanel/AgentsPanelCard.tsx` : une carte `CardFrame` avec `showState` désactivé. Elle s'abonne au store (`nodes`, `signals`, `launchedAt`) via `useBoardStore`, sans polling (R4). Elle affiche les sections puis les lignes (initiales, nom, libellé du preset depuis `PROVIDERS`, pastille via `cardStateView`). Les lignes et la liste portent `nodrag` et `nowheel` (R8). Si aucun agent n'existe, afficher le message « Aucun agent sur ce canevas » (FR-011). Dépend de T004, T009
- [x] T013 [US1] Ajouter les styles `.agents-panel-*` dans `src/App.css`, à côté des styles `.supervision-banner`. Les lignes doivent rester sur une ligne et la liste doit défiler. Pas de nouvelle dépendance npm. Dépend de T012 (classes posées sur son balisage)
- [x] T014 [US1] Brancher `AgentsPanelCard` dans `src/canvas/Board.tsx` : entrée `"agents-panel"` dans `nodeTypes` (ligne 48) et entrée dans le menu radial (lignes 218 à 236). Dépend de T002, T012
- [x] T015 [US1] Écrire `src/canvas/agentsPanel/AgentsPanelCard.test.tsx` : test de rendu avec `react-dom/client` et `act` (R9). Mocker `useReactFlow` et `useHooksEnabled`. Vérifier les sections et les lignes, et le message d'état vide sans agent (FR-011). Dépend de T012

**Point de contrôle** : `npx vitest run src/canvas/agentsPanel` passe. Le scénario S1 de quickstart.md fonctionne.

---

## Phase 4 : User Story 2, filtrer les agents par état (P2)

**Objectif** : trois filtres (Tous, Actifs, En attente) avec leurs compteurs, et une vue sans sections vides.

**Test indépendant** : avec un agent actif et un agent en attente, cliquer sur « Actifs », puis sur « En attente ». Vérifier que seules les lignes correspondantes restent, que les compteurs ne changent pas, et qu'une section vide disparaît.

### Tests de la US2

- [x] T016 [US2] Ajouter à `src/canvas/agentsPanel/agentsPanelModel.test.ts` les cas de filtrage : filtre `all`, filtre `active`, filtre `waiting`, compteurs calculés avant filtrage, section sans ligne visible masquée, et agent en erreur masqué sous `active` et `waiting` (US2, scénario 4). Dépend de T008

### Implémentation de la US2

- [x] T017 [US2] Ajouter à `src/canvas/agentsPanel/agentsPanelModel.ts` la fonction de filtrage et les compteurs des filtres. Contraintes (data-model §4) : « Les compteurs des filtres sont calculés sur l'ensemble des agents, sans filtre appliqué : `Tous (total)`, `Actifs (active)`, `En attente (waiting)` ». Filtres : `"all" | "active" | "waiting"`, valeur initiale `"all"`. Dépend de T009
- [x] T018 [US2] Ajouter la barre de filtres dans `src/canvas/agentsPanel/AgentsPanelCard.tsx`, avec `useState` local (non persisté) et `nodrag`. Masquer les sections sans ligne visible (FR-007). Pas de filtre « Erreur ». Dépend de T012, T017
- [x] T019 [US2] Ajouter à `src/canvas/agentsPanel/AgentsPanelCard.test.tsx` le test du clic sur chaque filtre, de la section masquée, du message « Aucun agent dans ce filtre » quand le filtre ne laisse aucune ligne, du cas de deux panneaux indépendants, et du retour du filtre à « Tous » après un nouveau montage (rechargement). Dépend de T015, T018

**Point de contrôle** : `npx vitest run src/canvas/agentsPanel` passe. Le scénario S2 de quickstart.md fonctionne.

---

## Phase 5 : User Story 3, aller à la carte d'un agent depuis le panneau (P3)

**Objectif** : cliquer sur une ligne centre le canevas sur la carte de l'agent, comme le bandeau.

**Test indépendant** : cliquer sur une ligne et vérifier que la caméra se centre sur la carte cible et que le terminal reçoit le focus.

### Tests de la US3

- [x] T020 [US3] Ajouter à `src/canvas/agentsPanel/AgentsPanelCard.test.tsx` le test : un clic sur une ligne appelle `useJumpToCard` avec l'identifiant de la carte et n'agit pas sur le glisser du nœud. Dépend de T019

### Implémentation de la US3

- [x] T021 [US3] Brancher `useJumpToCard` (T006) sur le clic d'une ligne dans `src/canvas/agentsPanel/AgentsPanelCard.tsx`, avec `stopPropagation` pour ne pas déclencher le glisser du nœud. Dépend de T006, T018

**Point de contrôle** : le scénario S3 de quickstart.md fonctionne et le bandeau centre toujours les cartes comme avant.

---

## Phase finale : Finitions transverses

- [x] T022 Exécuter `npx tsc --noEmit` et `npx vitest run src/canvas src/settings` et vérifier que tout passe (commande de quickstart.md)
- [x] T023 Exécuter manuellement les scénarios S1 à S8 de `specs/005-agents-panel/quickstart.md` dans l'app (`npm run tauri dev`). Ajouter deux contrôles : un canevas de 9 agents, dont des agents en attente, repéré en moins de 5 s sans clic (SC-001) ; un clic sur une ligne après avoir déplacé et zoomé la caméra loin de la carte cible (SC-005)
- [x] T024 Faire une passe `impeccable` sur le panneau et le bandeau après l'implémentation et avant la revue de code (AGENTS.md)

---

## Dépendances

### Ordre entre phases

- Phase 1 (Setup) → Phase 2 (Fondations) → Phases 3, 4, 5 → Phase finale
- Phase 2 bloque toutes les user stories
- US1 (P1) est le MVP. US2 dépend du modèle et de la carte de US1. US3 dépend de la carte de US1 et du filtre de US2 (même fichier `AgentsPanelCard.tsx`)

### Dépendances des tâches clés

- T007 dépend de T004, T005, T006
- T009 dépend de T004, T005
- T012 dépend de T004, T009
- T014 dépend de T002 et T012
- T013 dépend de T012
- T017 dépend de T009 et T018 dépend de T017
- T021 dépend de T006 et T018

### Opportunités de parallélisme

- Phase 2 : T002 et T003 (fichiers différents), puis T005 et T006 en parallèle
- Phase 3 : T010 et T011 en parallèle après T002 et T009. T013 après T012
- Les tests (T008, T015) et les implémentations d'un même fichier ne sont pas parallèles entre eux

---

## Stratégie d'implémentation

### MVP d'abord

1. Phase 1 et Phase 2
2. Phase 3 (US1). Valider le scénario S1
3. Phase 4 (US2), puis Phase 5 (US3)
4. Phase finale

### Notes d'exécution

- Ne pas stager `src-tauri/permissions/autogenerated/*.toml` : ces fichiers sont régénérés par Tauri et restent hors commit
- Les subagents utilisent `claude-haiku-5.5`
- Ne pas relancer `/speckit-implement` ni re-planifier pendant l'exécution

---

## Phase 6 : Convergence

**But** : combler les écarts relevés entre le code et la spec, sans toucher aux tâches existantes.

- [ ] T025 Afficher le libellé du preset en texte visible dans chaque ligne de `src/canvas/agentsPanel/AgentsPanelCard.tsx`. Aujourd'hui le span `.agents-panel-preset` ne contient que le logo (pas de libellé, et rien du tout pour « Shell seul »). Garder le logo et afficher `row.presetLabel` à côté. Ajouter un cas au test de rendu de `AgentsPanelCard.test.tsx` qui vérifie le texte du libellé pour un preset CLI et pour le shell. Source : spec.md FR-005 (gap : partial)
