# Implementation Plan: Navigation retour et réorganisation du workspace

**Branch**: `feature/workspace-layout` (worktree `.worktrees/workspace-layout`) | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/006-workspace-layout/spec.md`

**Prérequis**: branche empilée sur `feature/supervision` (clarification Q1, A). La branche actuelle part de `origin/main` et doit être rebasée sur `feature/supervision` avant l'implémentation (action Git, accord utilisateur requis, compte `jm-parent`).

## Summary

Trois ajouts sur le canevas React Flow du workspace :

1. **Retour** : une vue mémorisée (position + zoom) capturée juste avant chaque zoom (clic agent, panneau des agents, contrôles de zoom). Un bouton « Retour » la restaure. Un seul niveau, non persisté.
2. **Réorganiser** : un placement en grille de chaque groupe de canevas (bloc) et des cartes hors groupe (bloc à part), en blocs sans chevauchement, enregistré dans le board persistant, suivi d'un cadrage global.
3. **Commande du chat** : `reorganize` dans le registre du chat, qui appelle la même action que le bouton.

Approche : une logique pure de mise en page (testable sans React), un store de vue mémorisée minimal, et une seule fonction de réorganisation partagée par le bouton et la commande du chat.

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: TypeScript (strict, `tsc`), React 19

**Primary Dependencies**: @xyflow/react (React Flow), zustand (stores du board), Tauri 2 (shell desktop), xterm.js (terminaux des agents)

**Storage**: fichier de board local via `boardFile.ts` ; sauvegarde automatique dans `persistence.ts` (abonnement à `nodes`, debounce). La vue mémorisée n'est pas persistée.

**Testing**: vitest (`npm test` = `vitest run`), tests co-localisés `*.test.ts` (ex. `src/canvas/groups/groupOps.test.ts`, `src/chat/registry.test.ts`)

**Target Platform**: application desktop Tauri (Windows en priorité)

**Project Type**: desktop-app (Tauri + React)

**Performance Goals**: réorganisation d'un board de 4 groupes et 10 cartes hors groupe en moins de 2 s (SC-002) ; cartes déplacées en séquence (décalage de 110 ms, plafond de 2 s pour la séquence) ; cadrages de 200 ms

**Constraints**: aucune interruption des processus terminaux (FR-007) ; la réorganisation ne change ni la taille ni le contenu des cartes ; pas de persistance de la vue mémorisée ; pas d'exposition au shell des agents ni à la CLI (FR-012)

**Scale/Scope**: quelques groupes (≈ 1 à 10) et quelques dizaines de cartes par workspace ; 3 fichiers de logique nouveaux au plus, 6 à 8 fichiers modifiés

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Cadrage SpecKit au-dessus du seuil** : PASS. La feature touche plusieurs composants (canevas, store, barre de zoom, chat) et dépasse le seuil « prompt direct » de `docs/dev-workflow.md`. Le cadrage complet (spec, clarify, plan, tasks, analyze) est suivi.
- **Exécution via Superpowers, pas `/speckit-implement`** : PASS. L'exécution se fera sur `specs/006-workspace-layout/tasks.md` avec `superpowers:subagent-driven-development` ou `superpowers:executing-plans`.
- **Pas de re-planification pendant l'exécution** : PASS. Le plan et `tasks.md` font référence.
- **Passe impeccable pour les changements d'interface** : À FAIRE après l'implémentation (boutons Retour et Réorganiser, cadrage), avant la revue de code.
- **Le spec suit le code** : PASS. Les décisions de clarification sont reportées dans la spec (section Clarifications).
- **Périmètre** : PASS. Pas de changement hors FR-001 à FR-012. La suppression du repli (`CardData.collapsed`) reste un suivi séparé.
- **Subagents** : `claude-haiku-5.5` par défaut (instructions du dépôt).

Résultat : aucune violation, pas de justification à consigner.

## Project Structure

### Documentation (this feature)

```text
specs/006-workspace-layout/
├── spec.md              # Spécification clarifiée (session 2026-12-01)
├── plan.md              # Ce fichier (/speckit-plan)
├── research.md          # Phase 0 : décisions et alternatives
├── data-model.md        # Phase 1 : vue mémorisée, blocs de réorganisation
├── quickstart.md        # Phase 1 : scénarios de validation manuelle
├── contracts/
│   └── chat-reorganize-command.md   # Commande « reorganize » du chat
├── checklists/
│   └── requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks, non créé ici)
```

### Source Code (repository root)

```text
src/canvas/
├── viewHistory.ts            # NOUVEAU : store zustand de la vue mémorisée (un niveau, non persisté)
├── viewHistory.test.ts       # NOUVEAU
├── groups/
│   ├── groupOps.ts           # MODIFIÉ : grille par groupe (colonnes ceil(√n)), fitGroup réutilisé
│   ├── workspaceLayout.ts    # NOUVEAU : mise en page pure de tous les blocs (groupes + hors groupe), sans React
│   └── workspaceLayout.test.ts  # NOUVEAU
├── boardStore.ts             # MODIFIÉ : action reorganizeWorkspace (checkpoint + set nodes)
├── Board.tsx                 # MODIFIÉ : hook partagé useReorganizeWorkspace, fitView, passage à ZoomBar et ChatBar
├── ZoomBar.tsx               # MODIFIÉ : boutons « Retour » (conditionnel) et « Réorganiser »
├── zoom.ts                   # RÉUTILISÉ : FIT_PADDING_PX, RESET_ZOOM
└── supervision/              # (branche feature/supervision) useJumpToCard : capture de la vue avant fitView

src/chat/
├── commands.ts               # MODIFIÉ : commande « reorganize » et champ reorganize dans ChatContext
├── commands.test.ts          # MODIFIÉ si présent, sinon cas ajoutés dans registry.test.ts
├── ChatBar.tsx               # MODIFIÉ : passe reorganize dans setChatContext
└── registry.ts               # RÉUTILISÉ (non exposé au shell ni à la CLI, FR-012)

specs/006-workspace-layout/   # documents ci-dessus
```

**Structure Decision**: les nouvelles logiques vivent dans des modules purs (`viewHistory.ts`, `workspaceLayout.ts`) pour être testés sans React. Les composants (`ZoomBar`, `Board`, `ChatBar`) ne font que câbler. Un seul point d'entrée de réorganisation sert le bouton et la commande du chat (FR-011).

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

Aucune violation de la Constitution Check : rien à justifier.
