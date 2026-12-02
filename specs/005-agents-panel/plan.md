# Implementation Plan: Panneau de gestion des agents

**Branch**: `005-agents-panel` (worktree `feature/supervision`) | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/005-agents-panel/spec.md`

## Summary

Ajouter un nouveau type de carte du canevas, « Gestion des Agents », qui liste tous les agents du canevas courant, groupés par groupe du canevas (« Sans groupe » en dernier), avec un filtre Tous / Actifs / En attente, une ligne par agent (initiales, nom, libellé de preset, pastille d'état) et un clic qui centre la caméra sur la carte.

Approche technique : tout reste côté frontend, sans changement Rust. Le panneau lit le store du board, qui reçoit déjà les signaux des agents (`useCardSignals`, `Board.tsx`). La classification d'état est extraite de `deriveSupervision` pour inclure les agents inactifs, que le bandeau ignore. Le regroupement par section et le centrage caméra sont extraits du bandeau pour être partagés. Le bandeau ne change pas (FR-012).

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: TypeScript (mode strict) pour le frontend React ; Rust (Tauri 2) inchangé

**Primary Dependencies**: React 19, `@xyflow/react` (cartes du canevas), zustand (store du board), `CardFrame` (cadre commun des cartes)

**Storage**: fichier de board existant via `boardFile.ts`. Ajout d'une valeur de type de carte, aucune nouvelle persistance. Le filtre sélectionné reste en état local (non persisté, spec Assumptions)

**Testing**: Vitest, avec le motif existant `react-dom/client` + `act` (sans testing-library)

**Target Platform**: application de bureau Tauri 2 (Windows en priorité)

**Project Type**: desktop-app (Tauri + frontend React)

**Performance Goals**: un changement d'état apparaît dans le panneau en moins de 2 s (SC-002) ; le flux de signaux existant suffit, sans polling ajouté

**Constraints**: frontend uniquement. Le bandeau de supervision reste inchangé (FR-012). La ligne d'agent est dans un nœud React Flow : les zones interactives doivent porter `nodrag` et `nowheel` pour ne pas déplacer ou zoomer la carte

**Scale/Scope**: quelques dizaines d'agents par canevas au plus (SC-001 vise 9). Une seule carte panneau par canevas est le cas courant, plusieurs restent supportés (spec edge cases)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principe / règle | Évaluation | Statut |
|---|---|---|
| 1. Cadrage avant code | Spec 005 faite, clarifiée (4 questions), plan en cours. Tasks et analyze viendront avant tout code | PASS |
| 2. Brainstorming en conversation | Le cadrage a été mené en conversation, puis reporté dans la spec | PASS |
| 3. Exécution confiée à Superpowers | L'exécution passera par `subagent-driven-development` ou `executing-plans` sur `tasks.md`. Pas de `/speckit-implement` | PASS |
| 4. Le plan est tasks.md | Ce plan ne sera pas revu à l'exécution. Les écarts passent par la spec | PASS |
| 5. La spec suit le code | Pas d'écart prévu. Les écarts de nommage (type de carte) sont documentés dans research.md | PASS |
| Passe front (impeccable) | Feature d'interface : passe impeccable après exécution, avant revue de code | PASS (à faire) |
| Calibrage | Plus de 2 h et plusieurs composants (carte, store, supervision, tests) : cadre complet | PASS |

**Gate result**: PASS. Aucune clarification restante. Re-vérifié après Phase 1 : le design ne crée pas de nouvelle persistance ni de dépendance, et ne change pas le bandeau.

## Project Structure

### Documentation (this feature)

```text
specs/005-agents-panel/
├── plan.md              # Ce fichier (/speckit-plan)
├── research.md          # Phase 0 (/speckit-plan)
├── data-model.md        # Phase 1 (/speckit-plan)
├── quickstart.md        # Phase 1 (/speckit-plan)
├── contracts/           # Non créé : aucune interface externe (voir research.md, R10)
└── tasks.md             # Phase 2 (/speckit-tasks), pas créé par /speckit-plan
```

### Source Code (repository root)

```text
src/canvas/
├── types.ts                       # + "agents-panel" dans CardType
├── boardFile.ts                   # + "agents-panel" dans CARD_TYPES
├── boardStore.ts                  # createCard : cas "agents-panel" (titre « Gestion des Agents »)
├── Board.tsx                      # entrée nodeTypes + entrée du menu radial
├── AddBar.tsx                     # bouton « Ajouter le panneau des agents »
├── supervision/
│   ├── deriveSupervision.ts       # exporte agentSupervisionState (classification par carte, idle inclus)
│   ├── deriveSupervision.test.ts  # teste agentSupervisionState (idle, hooks désactivés)
│   ├── groupSections.ts           # sectionsOf extrait de SupervisionBanner.tsx (rendu générique)
│   ├── useJumpToCard.ts           # jumpToCard extrait de SupervisionBanner.tsx
│   └── SupervisionBanner.tsx      # consomme les modules partagés, rendu et comportement inchangés
└── agentsPanel/
    ├── agentsPanelModel.ts        # fonctions pures : lignes, sections, compteurs, filtres
    ├── agentsPanelModel.test.ts   # tests unitaires du modèle
    ├── AgentsPanelCard.tsx        # carte React Flow (CardFrame), filtres, liste
    └── AgentsPanelCard.test.tsx   # test de rendu, filtres et clic

src/App.css                        # styles .agents-panel-* (à côté des styles du bandeau)
```

**Structure Decision**: un dossier `src/canvas/agentsPanel/` pour la carte et son modèle, comme `src/canvas/supervision/` pour le bandeau. Les deux dépendent des mêmes briques (classification, sections, centrage), extraites dans `supervision/` plutôt que dupliquées. Aucun fichier Rust ni nouveau paquet npm.

## Complexity Tracking

> Aucune violation à justifier. Le design reste frontend, sans nouvelle dépendance ni nouvelle persistance.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| — | — | — |
