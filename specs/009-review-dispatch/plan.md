# Implementation Plan: 009 Briefs et dispatch

**Branch**: `agents/pr-review-orchestrator-009` | **Date**: 2026-12-03 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/009-review-dispatch/spec.md`

## Summary

Quand l'utilisateur dépose une PR sur l'orchestrateur, Swarmify crée un worktree détaché à la tête de la PR, lit le `plan.json` que l'orchestrateur écrit, valide le plan en entier, puis crée les cartes reviewers dans le groupe de la review (au plus 4). Chaque reviewer reçoit son brief par `startCommand`, travaille en lecture seule, et écrit `findings/<reviewer>.md`. Quand tous ont fini, Swarmify lance un check des fichiers suivis modifiés, demande à l'orchestrateur d'écrire `rapport.md`, et passe la review à `done` si le rapport est valide.

Approche technique (détail dans [research.md](./research.md)) : le canal vers l'orchestrateur est `ptyWrite` sur sa session PTY, via un registre `cardId → session` ajouté à `ptyBridge.ts`. Le plan est lu par Rust sans parse, puis validé en TypeScript. Les créations passent par `planLot` / `runLot` comme les autres actions du chat. Les écritures de `review.json` sont sérialisées par un verrou par review et atomiques.

## Technical Context

**Language/Version**: TypeScript (strict) avec React 19 côté interface ; Rust côté backend Tauri 2

**Primary Dependencies**: Tauri 2, zustand (stores du board), exécuteur de chat existant (`planLot` / `runLot`), `gh` CLI et `git` (appelés depuis Rust, comme `github.rs`)

**Storage**: fichiers JSON et Markdown dans `reviews/<reviewId>/` sous le dossier de données du workspace (contrat 008). Aucune base de données.

**Testing**: vitest (`npm test`), `cargo test --manifest-path src-tauri/Cargo.toml`, scénario manuel de [quickstart.md](./quickstart.md)

**Target Platform**: application de bureau Tauri ; usage actuel sous Windows

**Project Type**: desktop-app (frontend React + backend Rust)

**Performance Goals**: pas d'objectif chiffré. Le plan est relu toutes les 2 s tant qu'il est attendu. La détection de fin de reviewer réagit au signal hook sans délai ajouté.

**Constraints**: au plus 4 reviewers par review (FR-004). Reviewers en lecture seule (FR-011). Une seule commande de build ou de test à la fois (FR-010, règle dans le brief). Écritures de `review.json` atomiques et sérialisées (FR-018, FR-020). Pas de timeout (clarification Q5). PR de fork hors périmètre.

**Scale/Scope**: une review par dépôt de PR à la fois ; un worktree par review, partagé par ses reviewers ; quatre cartes au maximum par review.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principe | Évaluation | Verdict |
|---|---|---|
| 1. Cadrage avant code | spec, clarify (5 questions), plan et research faits ; checklist 16/16 | PASS |
| 2. Brainstorming en conversation | pas de skill `brainstorming` dans ce repo | PASS |
| 3. Exécution confiée à Superpowers | exécution prévue via `subagent-driven-development` ou `executing-plans` sur `tasks.md`, sans re-planifier | PASS (à réaliser) |
| 4. Le plan est tasks.md | `tasks.md` produit (30 tâches) ; `plan.md` ne porte pas de liste de tâches | PASS |
| 5. La spec suit le code | le spec 009 doit être corrigé si l'implémentation diverge (ex. O-4, décision reviewer en échec) | PASS (à surveiller) |
| Passe impeccable (UI) | T030 planifiée après T025 et T029, avant la revue de code (constitution, lignes 20–22) | PASS (T030 planifiée) |
| Calibrage | multi-composant (Rust, pty, chat, canvas) et plus de 2 h : cadre complet | PASS |

Aucune violation. Pas d'entrée dans Complexity Tracking.

Re-check après design : même verdict. Les contrats et le modèle n'ajoutent aucun principe en tension.

## Project Structure

### Documentation (this feature)

```text
specs/009-review-dispatch/
├── plan.md                  # ce fichier
├── research.md              # décisions et questions ouvertes O-1 à O-4
├── data-model.md            # Review, plan, reviewer, brief, worktree, check final
├── quickstart.md            # validation automatisée et scénario manuel
├── contracts/
│   ├── plan-json.md         # format et règles de plan.json
│   ├── orchestrator-messages.md  # messages envoyés à l'orchestrateur
│   └── tauri-commands.md    # six commandes Rust
├── checklists/requirements.md
└── tasks.md                 # produit par /speckit-tasks (pas par /speckit-plan)
```

Contrat de dossier de review : [008 review-folder.md](../008-pr-report-card/contracts/review-folder.md), référencé et non copié.

### Source Code (repository root)

```text
src-tauri/src/
├── reviews.rs               # MODIFIÉ : champ modifiedFiles, verrou par review,
│                            #   record_review_outcome, close_review
├── review_dispatch.rs       # NOUVEAU : prepare_review_worktree, read_review_plan,
│                            #   review_files_exist, check_review_worktree
│                            #   (module séparé : reviews.rs fait ~20 KB)
└── lib.rs                   # MODIFIÉ : mod + enregistrement des commandes
src-tauri/build.rs           # MODIFIÉ : AppManifest, six commandes
src-tauri/capabilities/default.json  # MODIFIÉ : allow-<kebab> pour chaque commande

src/canvas/reviews/                    # NOUVEAU dossier
├── planValidation.ts        # validation pure de plan.json (+ .test.ts)
├── reviewerTracking.ts      # fin d'un reviewer : signal Stop + findings (+ .test.ts)
└── reviewDispatch.ts        # machine de phases, lecture 2 s, appels Tauri (+ .test.ts)
├── devTrigger.ts            # TEMPORAIRE : window.__swarmifyStartReview (retiré en 010)

src/canvas/terminal/ptyBridge.ts     # MODIFIÉ : registre cardId -> session PTY (+ ptyBridge.test.ts)
src/canvas/cards/AgentCard.tsx       # MODIFIÉ : publie la session, horodate spawnedAt
src/canvas/reports/PrReportCard.tsx  # MODIFIÉ : bouton « Clore » (FR-021)
src/canvas/types.ts                  # MODIFIÉ : champs reviewer sur la carte
src/chat/commands.ts                 # MODIFIÉ : commande add_reviewer (idempotent, + commands.test.ts)
```

Fichiers partagés avec 010 : `src/chat/commands.ts` et le store du board. Les tâches qui les touchent ne doivent pas tourner en parallèle.

**Structure Decision**: structure existante Swarmify (frontend `src/canvas/` par domaine, comme `reports/` et `groups/` ; backend Rust par module dans `src-tauri/src/`). Ajout de deux éléments seulement : un dossier `src/canvas/reviews/` pour la logique de dispatch, et un module Rust `review_dispatch.rs` séparé de `reviews.rs`. Aucun nouveau paquet npm ni crate.

## Complexity Tracking

Aucune violation de la constitution à justifier.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| — | — | — |
