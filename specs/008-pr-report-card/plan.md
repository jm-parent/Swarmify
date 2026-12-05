# Implementation Plan: Carte « rapport de PR » (feature 008)

**Branch**: `agents/pr-review-orchestrator-feature` | **Date**: 2026-12-03 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/008-pr-report-card/spec.md`

## Summary

Ajouter au canvas une carte « rapport de PR » en lecture seule. Elle est créée quand l'orchestrateur signale le début d'une review, suit le groupe reviewers auquel elle appartient, reliée à sa sortie par une flèche animée pendant « en cours », passe de « en cours » à « terminée » (ou « terminée avec erreur »), et affiche le rapport lu depuis le dossier de review sur disque. Le dossier `reviews/<reviewId>/` est la seule interface entre cette feature et les features 009 et 010, qui écrivent les fichiers. La carte ne fait que lire : elle n'écrit que le drapeau `dismissed`.

Approche technique : un type de nœud `pr-report` hors `board.json` (jamais sérialisé, recréé au chargement depuis le disque), un parseur pur de rapport (`rapportParser`), une carte React qui interroge le backend toutes les 2 s tant que la review tourne, et trois commandes Tauri dans un nouveau module `reviews.rs`. Les décisions sont dans [research.md](./research.md).

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: TypeScript ~6.0.3 (front, React 19) ; Rust (édition Tauri 2, `src-tauri/`)

**Primary Dependencies**: React 19, `@xyflow/react` 13, `react-markdown` 10 (déjà présent, utilisé par `src/canvas/cards/NoteCard.tsx`), Tauri 2. Aucune nouvelle dépendance.

**Storage**: fichiers dans le dossier de données du workspace : `reviews/<reviewId>/review.json` et `rapport.md` (contrat : [contracts/review-folder.md](./contracts/review-folder.md)). `board.json` n'enregistre pas les cartes de rapport.

**Testing**: Vitest 5 (`npm test` = `vitest run`, ou `npx vitest run src/canvas/reports`) ; `cargo test` dans `src-tauri/` (tests `#[cfg(test)]` existants, par exemple `src-tauri/src/hooks.rs:611`).

**Target Platform**: application de bureau Tauri 2 (poste de développement de l'utilisateur).

**Project Type**: desktop-app (front React du canvas + backend Rust Tauri).

**Performance Goals**: rapport affiché dans les 5 s après la fin de la review (SC-001) ; interrogation du disque toutes les 2 s pendant `running` ; rapport de 100 constats défilable sans bloquer le canvas (SC-003).

**Constraints**: la carte ne modifie jamais le rapport (FR-009) ; écritures atomiques (fichier temporaire puis renommage) ; identifiants `reviewId` et `<reviewer>` limités à `[A-Za-z0-9_-]` (pas de traversée de chemin) ; un rapport absent ou mal formé ne doit ni fermer ni figer l'application (SC-004) ; le format de `board.json` ne change pas.

**Scale/Scope**: quelques reviews par workspace, chacune avec une carte ; quatre niveaux de sévérité fixes ; 100 constats au maximum par rapport (cible de SC-003).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principe / gate | Vérification | Résultat |
|---|---|---|
| 1. Cadrage avant code | Spec clarifiée (`/speckit-clarify`, session 2026-12-03). Checklist 16/16, revalidée après l'édition de FR-002. Aucun code avant `tasks.md` et `/speckit-analyze`. | PASS |
| 2. Brainstorming en conversation | Le cadrage s'est fait en conversation et ses résultats sont dans spec.md (section Clarifications). Aucun skill `brainstorming` ni `writing-plans`. | PASS |
| 3. Exécution via Superpowers | Exécution prévue avec `superpowers:subagent-driven-development` ou `superpowers:executing-plans` sur `tasks.md`. Pas de `/speckit-implement`. | PASS (à respecter à l'exécution) |
| 4. Le plan est tasks.md | Ce plan décrit l'architecture. `tasks.md` sera le plan d'exécution (`/speckit-tasks`). | PASS |
| 5. La spec suit le code | Aucun écart pour l'instant. Une divergence pendant l'exécution relancera `/speckit-specify` sur la zone concernée. | PASS |
| Passe front (impeccable) | Feature UI : `src/canvas/reports/PrReportCard.tsx`. Passe `impeccable` après l'exécution, avant la revue de code. | À FAIRE à l'exécution |
| Calibrage | Multi-composants (types, boardFile, persistence, groupOps, Board, module reports, reviews.rs) : cadre complet. | PASS |

**Re-check après Phase 1 (design)** : le design n'utilise que des mécanismes existants (commandes Tauri, modules purs, `react-markdown` déjà présent). Aucune nouvelle dépendance, aucun contournement de principe. **PASS**.


## Project Structure

### Documentation (this feature)

```text
specs/008-pr-report-card/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)
<!--
  ACTION REQUIRED: Replace the placeholder tree below with the concrete layout
  for this feature. Delete unused options and expand the chosen structure with
  real paths (e.g., apps/admin, packages/something). The delivered plan must
  not include Option labels.
-->

```text
src/canvas/
├── types.ts                  # MODIFIÉ : "pr-report" dans CardType (ligne 4) ; data.review dans CardData (ligne 51)
├── boardFile.ts              # MODIFIÉ : serializeBoard exclut les cartes pr-report (ligne 60)
├── boardFile.test.ts         # MODIFIÉ : cas d'exclusion de pr-report
├── persistence.ts            # MODIFIÉ : loadWorkspaceNodes recrée les cartes depuis list_review_reports (ligne 77)
├── Board.tsx                 # MODIFIÉ : nodeTypes (ligne 71) ; onNodeDragStop fait suivre les cartes quand un groupe bouge (ligne 366)
├── groups/
│   ├── groupOps.ts           # MODIFIÉ : deleteGroup (ligne 151) retire les cartes du groupe supprimé
│   └── groupOps.test.ts      # MODIFIÉ : cas de suppression avec cartes de rapport
└── reports/                  # NOUVEAU
    ├── rapportParser.ts      # texte de rapport.md -> Report (fonction pure)
    ├── rapportParser.test.ts
    ├── reportOps.ts          # createReportCard, followReportCards, removeReportCards, createReportEdge (fonctions pures)
    ├── reportOps.test.ts
    └── PrReportCard.tsx      # carte : en-tête, état, rapport, interrogation toutes les 2 s

src-tauri/src/
├── reviews.rs                # NOUVEAU : list_review_reports, read_review_report, dismiss_review_report ;
│                             #         validation des identifiants ; marquage « review interrompue » ; tests #[cfg(test)]
├── workspaces.rs             # MODIFIÉ : workspace_dir (ligne 127) passe en pub(crate)
├── hooks.rs                  # MODIFIÉ : write_atomic (ligne 596) passe en pub(crate) (T007)
└── lib.rs                    # MODIFIÉ : mod reviews (après la ligne 7) ; generate_handler (ligne 30)
```

**Structure Decision** : architecture déjà en place, à deux couches. Le front React vit dans `src/canvas/` : les règles pures sont testées sous Vitest et le rendu reste dans les composants. Le back Rust vit dans `src-tauri/src/` : il gère le disque et la validation des identifiants. La review vit sur disque, hors de `board.json`. Ainsi les features 009 et 010 écrivent les fichiers sans toucher au canvas, et la carte se recrée au démarrage sans dépendre du canvas sauvegardé (FR-003).

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

Aucune violation à justifier. Le cadre complet est appliqué sans écart.
