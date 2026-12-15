# Implementation Plan: Correction et fusion de PR (spec 012)

**Branch**: `agents/spec-012-correction-merge-pr` | **Date**: 2026-12-05 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/012-correction-merge-pr/spec.md`

## Summary

Après la review (008, 009, 011), une équipe de dev dirigée par un orchestrateur trie les constats bloquants et majeurs, corrige dans un worktree isolé, rejoue build, tests et une review de contrôle, puis fait un fast-forward de la PR avec le compte de l'utilisateur. Approche technique : la logique de correction vit côté Rust (`src-tauri`), à côté de `reviews.rs` et `review_comments.rs`, avec un verrou par PR et un compteur de quatre cycles. L'UI (bandeau de supervision, carte PR) reste en React, dans les dossiers existants `src/canvas/reviews/` et `src/canvas/supervision/`.

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: Rust édition 2024 (`src-tauri/Cargo.toml`) pour la logique ; TypeScript 6 pour l'UI

**Primary Dependencies**: Tauri 2, serde (camelCase), React 19, zustand. Modules existants réutilisés : `reviews.rs` (verrous par review), `review_comments.rs` (modèle du retry, sans modification), `review_dispatch.rs`, `github.rs`, `hooks.rs` (`write_atomic`)

**Storage**: Fichiers JSON dans le dossier de review (`review.json`, `publications.json`, et un nouveau `correction.json`), écrits de façon atomique

**Testing**: `cargo test` (Rust, tests inline comme dans `reviews.rs`), `vitest run` (front)

**Target Platform**: Application desktop Tauri (Windows, macOS, Linux)

**Project Type**: desktop-app

**Performance Goals**: Pas d'objectif au-delà de SC-001 à SC-006 de la spec

**Constraints**: Fast-forward uniquement, jamais de force-push (FR-018). Compte Git `jm-parent` (AGENTS.md). Config build/tests lue depuis la branche de base (FR-008). Une correction à la fois par PR (FR-033). Au plus 4 agents hors orchestrateur, dont 3 de dev (FR-005).

**Scale/Scope**: Une PR corrigée à la fois par verrou ; quatre cycles max par tête de branche (FR-032) ; 3 agents de dev max.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Cadrage avant code** (principe 1) : spec, clarify et plan faits avant tout code. PASS.
- **Exécution via Superpowers** (principe 3) : `tasks.md` puis `superpowers:subagent-driven-development` ou `executing-plans`. Pas de `speckit-implement`. PASS.
- **Calibrage** : multi-composants (Rust, React, Git), plus de 2 h. Cadre complet. PASS.
- **Passe front impeccable** : requise après exécution, car la feature modifie l'UI sous `src/` (bandeau, carte PR). Notée pour la phase tasks.
- **Spec suit le code** (principe 5) : à relancer si l'implémentation diverge.

Re-check après design : PASS, aucune violation.

## Project Structure

### Documentation (this feature)

```text
specs/012-correction-merge-pr/
├── plan.md              # Ce fichier (sortie de /speckit-plan)
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/           # Phase 1 : commandes Tauri et événements
└── tasks.md             # Phase 2 (/speckit-tasks, pas créé ici)
```

### Source Code (repository root)

```text
src-tauri/src/
├── review_correction.rs     # NOUVEAU : triage, cycles (max 2), verrou par PR, correction.json, alertes
├── review_merge.rs          # NOUVEAU : contrôles avant merge, rebase, fast-forward, réponse aux fils
├── reviews.rs               # existant : review.json, ReviewLocks, transitoires réessayés
├── review_comments.rs       # existant : publications, fils GitHub (011)
├── review_dispatch.rs       # existant : dispatch des reviewers
└── github.rs                # existant : appels GitHub

src/canvas/reviews/
├── correction/              # NOUVEAU : rapport de correction affiché sur la carte PR (008)
└── assignReview.ts          # existant

src/canvas/supervision/
└── deriveSupervision.ts     # existant : alertes de décision et de blocage (FR-025, FR-026)
# Popup de décision (FR-026) : src/canvas/reviews/correction/DecisionPopup.tsx
```

**Structure Decision** : Logique métier en Rust, dans deux modules qui suivent le découpage de 009 et 011. L'UI ne fait que lire `correction.json` et les alertes de supervision. Les tests Rust restent inline, comme dans `reviews.rs`. Les tests front suivent le modèle `*.test.ts` existant.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

Aucune violation de la constitution à justifier.
