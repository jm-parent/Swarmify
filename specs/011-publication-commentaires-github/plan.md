# Implementation Plan: 011 Publication des commentaires GitHub

**Branch**: `agents/pr-review-affecter-equipe` | **Date**: 2026-12-04 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/011-publication-commentaires-github/spec.md`

## Summary

Ajouter la publication automatique des propositions de commentaires que l'orchestrateur écrit dans `commentaires.json` pendant une review. À la fin de la review, chaque proposition valide devient un commentaire inline sur la ligne du commit relu, ou un commentaire général si la ligne est hors diff. Les états (`en attente`, `en cours`, `publiée`, `rejetée`, `échec`) sont persistés dans un fichier propre à Swarmify, `publications.json`, pour survivre au redémarrage et empêcher toute double publication. Le rapport n'affiche que les `rejetée` et les `échec`.

Approche technique (détail dans [research.md](./research.md)) : la validation (lignes du diff, champs, états) et la publication vivent en Rust, dans un module `review_comments.rs`, qui réutilise `pr.diff` déjà écrit au démarrage de la review et le helper `gh`. Aucune dépendance nouvelle : l'appel passe par `gh api --input -`. Le frontend n'affiche que les états et déclenche la publication de fin de review ainsi que les reprises manuelles. Le commit relu est enregistré dans `review.json` au moment où le worktree est créé.

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: Rust 2024 (Tauri 2, `src-tauri`) ; TypeScript ~6.0 / React ^19.1 (frontend)

**Primary Dependencies**: Aucune nouvelle dépendance. `gh` CLI 2.x (déjà requis par 007/009), serde / serde_json, `write_atomic` (`src-tauri/src/hooks.rs`)

**Storage**: Fichiers dans le dossier de la review (`reviews/<reviewId>/`) : `commentaires.json` (écrit par l'orchestrateur), `publications.json` (écrit par Swarmify), `review.json` (champ `reviewedCommit` ajouté)

**Testing**: `cargo test` (validation des lignes du diff, validation des entrées, transitions d'état, double clic) ; Vitest (affichage des états et des boutons)

**Target Platform**: Application desktop Tauri 2 (Windows en priorité, macOS/Linux compatibles)

**Project Type**: desktop-app (Tauri + React)

**Performance Goals**: Une publication visible sur GitHub en moins de 10 s en réseau normal (SC-002). Validation d'une proposition en moins de 50 ms (lecture de `pr.diff` déjà en mémoire ou sur disque).

**Constraints**: Une seule écriture GitHub autorisée : un commentaire inline ou général par proposition valide, publié automatiquement à la fin de la review (FR-014, Clarifications). Pas de stockage de credential (FR-009). Le verrou par review n'est pas tenu pendant l'appel `gh` (un double déclenchement renvoie `en cours` immédiatement). Retry : 3 tentatives, 2 s puis 4 s (Q5). Corps limité à 65 536 caractères (R10). `commentaires.json` absent n'est pas une erreur (FR-001).

**Scale/Scope**: Quelques dizaines de propositions par review, publiées à la fin de chaque review. Pas de publication groupée (FR-007 : un commentaire par proposition).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principe | Évaluation | Verdict |
|----------|------------|---------|
| 1. Cadrage avant code | Spec 011 cadrée et clarifiée (Q1 à Q3), checklist qualité cochée, plan et recherche écrits avant tout code. | PASS |
| 2. Brainstorming en conversation | Aucune skill `brainstorming` ni `writing-plans` utilisée : les clarifications ont été faites en conversation et notées dans la spec. | PASS |
| 3. Exécution confiée à Superpowers | L'exécution se fera avec `subagent-driven-development` ou `executing-plans` sur `tasks.md`. `/speckit-implement` ne sera pas lancé. | PASS |
| 4. Le plan est tasks.md | Ce plan décrit l'architecture. Le détail des étapes ira dans `tasks.md` (étape suivante). | PASS |
| 5. La spec suit le code | La spec 007 reçoit une note d'exception à FR-014 (`specs/007-github-issues-prs/spec.md`) par la tâche T002a, avant la première écriture GitHub (T015). Le code ne diverge donc jamais de la spec 007. | PASS (corrigé, C1) |
| Passe front (impeccable) | Feature avec UI (liste de propositions, boutons, avertissements sur `PrReportCard`). Passe impeccable prévue après exécution et avant revue de code. | PASS |
| Calibrage | Multi-composants (Rust, commandes Tauri, frontend, orchestrateur). Cadrage SpecKit complet justifié. | PASS |

**Re-check post-design** (vérifié après `data-model.md` et `contracts/`) : aucune nouvelle dépendance (FNV-1a écrit à la main), une seule écriture GitHub nouvelle (`publish_review_comment`, FR-014), la spec 007 ne reçoit qu'une note d'exception (T002a, avant T015). Verdicts inchangés.

## Project Structure

### Documentation (this feature)

```text
specs/[###-feature]/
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
specs/011-publication-commentaires-github/
├── plan.md              # Ce fichier (/speckit-plan)
├── research.md          # Phase 0 : décisions R1 à R11
├── data-model.md        # Phase 1 : proposition, états, publications.json
├── quickstart.md        # Phase 1 : scénario de validation
├── contracts/
│   ├── commentaires-json.md   # Format écrit par l'orchestrateur
│   └── tauri-commands.md      # Commandes Tauri de la publication
├── checklists/
│   └── requirements.md
└── tasks.md             # Généré par /speckit-tasks (pas par /speckit-plan)
```

### Source Code (repository root)

```text
src-tauri/src/
├── review_comments.rs   # NOUVEAU : lecture et validation de commentaires.json,
│                        #   parsing des lignes du côté nouveau de pr.diff,
│                        #   transitions d'état, publication (gh api), tests unitaires
├── github.rs            # MODIFIÉ : helper run_gh_stdin (corps JSON sur stdin)
├── reviews.rs           # MODIFIÉ : champ reviewedCommit (serde default) dans ReviewRecord
├── review_dispatch.rs   # MODIFIÉ : écriture de reviewedCommit après head.oid
└── lib.rs               # MODIFIÉ : mod review_comments, enregistrement des commandes

src-tauri/build.rs                 # MODIFIÉ : quatre commandes déclarées
src-tauri/capabilities/default.json # MODIFIÉ : quatre allow-*

src/canvas/reviews/
├── commentsApi.ts       # NOUVEAU : wrappers invoke et types partagés avec le Rust
├── reviewDispatch.ts    # MODIFIÉ : instruction d'écrire commentaires.json dans le message du rapport
└── assignReview.ts      # inchangé (reviewedCommit posé par prepare_review_worktree)

src/canvas/reports/
├── PublicationList.tsx  # NOUVEAU : propositions rejetées et en échec, bouton Réessayer manuel, avertissement de tête
└── PrReportCard.tsx     # MODIFIÉ : affiche PublicationList sous le rapport

docs/programs/pr-review.md         # MODIFIÉ : ligne 011 pointe vers specs/011-...
specs/007-github-issues-prs/spec.md # MODIFIÉ : note d'exception FR-014 (tâche T002a, avant toute écriture GitHub)
```

**Structure Decision** : le code de validation et de publication reste en Rust, au plus près de `pr.diff` et de `gh`, et il est testé avec `cargo test`. Le frontend ne contient aucune règle de validation : il affiche l'état renvoyé par Rust. `publications.json` est séparé de `commentaires.json` (écrit par l'orchestrateur) et de `review.json` (cycle de vie de la review), pour éviter les écritures concurrentes sur un même fichier.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| — | — | — |
