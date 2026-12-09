# Implementation Plan: Tableau de bord des actions PR

**Branch**: `013-dashboard-actions` | **Date**: 2026-12-08 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/013-dashboard-actions/spec.md`

## Summary

Panneau latéral « Tableau de bord » qui liste les actions PR (review, correction, contrôle, merge) en cours et terminées, avec leur détail, leur progression GitHub et leur historique filtrable, en lecture seule, animé avec anime.js. Il remplace les cartes « Rapport PR » et « Avancement PR » du canvas.

Approche technique (détail dans [research.md](./research.md)) : aucune nouvelle commande de lecture. Le panneau s'appuie sur `list_review_reports` (liste de toutes les reviews du workspace, indépendante du canvas) et `read_correction` (détail de correction). Le suivi n'est plus dérivé des cartes, ce qui permet de les retirer sans perte de visibilité. Le seul ajout côté Rust est un champ optionnel `mergeOutcome` dans `CorrectionRecord`, décidé par l'utilisateur pour FR-003.

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: TypeScript (strict, `tsc`) et React 19 côté frontend ; Rust (Tauri 2) côté backend, modifié seulement pour `mergeOutcome`.

**Primary Dependencies**: React 19, zustand 5 (store `dashboardStore.ts`), animejs ^4.5.0 (animations), @tauri-apps/api (IPC), @xyflow/react 13 (canvas hôte).

**Storage**: aucun nouveau stockage. Lecture des enregistrements de review et de correction existants ; `mergeOutcome` ajouté au `CorrectionRecord` existant.

**Testing**: vitest 5 + jsdom 31 (`npm test`) : tests ciblés du modèle (`actionModel.test.ts`), du panneau (`DashboardPanel.test.tsx`) et de `hideRetiredReportNodes` ; pas de test d'animation ni de store, conformément à la politique de tests du dépôt ; `cargo test` pour `mergeOutcome`.

**Target Platform**: application de bureau Tauri (Windows en priorité).

**Project Type**: desktop-app (Tauri + React).

**Performance Goals**: panneau ouvert et détail affiché en moins d'1 s (SC-004) ; changement d'étape visible en moins de 2 s (SC-002), soit le cadencement `REVIEW_POLL_MS = 2000` existant ; pas de saccade pendant les animations.

**Constraints**: lecture seule (FR-014) ; réduction des mouvements respectée (FR-010) ; aucune donnée supprimée (FR-012) ; polling actif seulement quand le panneau est ouvert ; pas de nouvelle commande IPC de lecture.

**Scale/Scope**: plusieurs centaines d'actions au maximum (edge case) ; une vingtaine de fichiers touchés dans `src/canvas/` et `src-tauri/src/`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Cadrage avant code** (principe 1) : PASS. Spec créée, clarifiée (FR-001 et FR-013 tranchés), checklist validée, plan en cours.
- **Calibrage** : PASS. Plus de 2 h et multi-composants (panneau, persistance, retrait des cartes, Rust) : cadre complet appliqué.
- **Brainstorming et writing-plans Superpowers** (principe 2) : PASS. Aucun de ces skills n'est utilisé ; le plan est produit par `/speckit-plan`.
- **Exécution** (principes 3 et 4) : PASS. L'exécution passera par `subagent-driven-development` ou `executing-plans` sur `tasks.md`, sans `/speckit-implement`.
- **La spec suit le code** (principe 5) : PASS. Les décisions de [research.md](./research.md) sont ancrées dans le code (`ReviewRecord.started_at`, `list_review_reports`, `CorrectionRecord.createdAt/updatedAt`). Les trois points ouverts sont tranchés avant les tâches : forme de `read_review_thread_counts` (`review_comments.rs:1290`, tâche T019), point d'écriture de `mergeOutcome` (`review_correction.rs`, branche `GateStep::Decide`, tâche T004) et fin d'une review sans correction (`durationMs` nul, tâche T007).
- **Passe front impeccable** (section « Passe front ») : planifiée. Elle aura lieu après l'exécution et avant la revue de code.

Résultat : aucune violation, pas de justification à consigner.

## Project Structure

### Documentation (this feature)

```text
specs/013-dashboard-actions/
├── plan.md              # Ce fichier (sortie de /speckit-plan)
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── checklists/
│   └── requirements.md  # Checklist de qualité de la spec
└── tasks.md             # Phase 2 (sortie de /speckit-tasks, PAS créée ici)
```

Pas de `contracts/` : aucune nouvelle commande IPC ni événement. Le seul changement de schéma est le champ optionnel `mergeOutcome`, documenté dans [data-model.md](./data-model.md).

### Source Code (repository root)

```text
src/canvas/dashboard/                       # NOUVEAU
├── actionModel.ts          # Fonction pure : enregistrements -> DashboardAction (états, progression, filtres)
├── dashboardStore.ts       # Store zustand : sélection, filtres, ouverture, données chargées
├── useDashboardData.ts     # Hook : lecture list_review_reports + read_correction, polling tant que le panneau est ouvert
├── DashboardPanel.tsx      # Panneau latéral (FR-001) : en-tête, filtres, deux listes
├── ActionList.tsx          # Liste « En cours » et « Historique », tri du plus récent
├── ActionDetail.tsx        # Détail : constats, cycles, fils, erreurs, liens GitHub
├── ActionFilters.tsx       # Filtres d'état et de dépôt
├── dashboardMotion.ts      # Animations anime.js (entrée, transitions, progression) + garde réduction des mouvements
└── *.test.ts(x)            # Tests colocalisés

src/canvas/Board.tsx                        # MODIFIÉ : entrée « Tableau de bord » dans le menu radial, montage du panneau, filtre de rendu des types pr-report/pr-progress
src/canvas/persistence.ts                   # MODIFIÉ : plus de création ni de réajout de cartes rapport/avancement (addReportCards, pruneProgressCards, readNewReports, attachReviewDiscovery)
src/canvas/supervision/useCorrectionRecords.ts  # MODIFIÉ : suivi généralisé à toutes les reviews du workspace, plus seulement celles des cartes
src/canvas/reviews/correction/types.ts      # MODIFIÉ : champ optionnel mergeOutcome sur CorrectionRecord
src-tauri/src/review_correction.rs          # MODIFIÉ : champ mergeOutcome (Option) sur CorrectionRecord, écrit dans le flux de merge (GateStep::Decide), sérialisation camelCase

# SUPPRIMÉ (FR-011)
src/canvas/reports/PrReportCard.tsx
src/canvas/reports/PrProgressCard.tsx
src/canvas/reports/reportOps.ts             # retirer createReportCard, createProgressCard, reportEdgesOf ; garder le reste utilisé ailleurs
src/canvas/reports/PrReportCard.test.tsx
src/canvas/reports/PrProgressCard.test.tsx
src/canvas/reports/reportOps.test.ts        # retirer les cas des cartes
```

**Structure Decision**: un dossier `src/canvas/dashboard/` autonome, à côté des autres modules du canvas. Le modèle (`actionModel.ts`) est une fonction pure pour être testé sans React ni Tauri. Le store et le hook séparent l'état d'affichage et la lecture IPC. Le retrait des cartes est limité au rendu et à la création : les fichiers de canvas existants ne sont pas réécrits (FR-011). Les chemins Rust sont ceux relevés pendant la recherche ; les points à confirmer sont dans research.md.

## Complexity Tracking

Aucune violation de la Constitution Check : rien à justifier.
