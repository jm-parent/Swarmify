# Plan d'implémentation : archivage des corrections depuis le tableau de bord

**Branch**: `014-archive-corrections` | **Date**: 2026-12-08 | **Spec**: [spec.md](./spec.md)

**Input**: Spécification de [spec.md](./spec.md), clarifiée sur 4 points (session du 2026-12-08).

## Summary

Permettre à l'utilisateur d'archiver une correction depuis le tableau de bord (feature 013). L'archivage déplace le dossier complet de la revue hors de `reviews/` vers un dossier d'archive configurable (par défaut `Bureau\swarmify-archive\`). Il est refusé pour les actions `en attente` et `en cours`. La méthode est copie, vérification, puis suppression de la source, jamais une suppression seule. L'archivage prend le verrou `CorrectionLocks` existant et revalide l'état côté backend. Le réglage du dossier est stocké dans une table `app_settings`. Les nœuds du canvas de la correction archivée sont retirés. Le démarrage ignore les dossiers archivés par construction.

Détails et alternatives : [research.md](./research.md).

## Technical Context

**Language/Version**: Rust (édition 2024) côté backend ; TypeScript et React 19 côté interface

**Primary Dependencies**: Tauri 2 (`PathResolver::desktop_dir()`), zustand 5 (`boardStore`), SQLite (`board.sqlite` via `persistence.rs`)

**Storage**: SQLite pour le réglage `archive_dir` (table `app_settings`) ; système de fichiers pour les dossiers de revue et d'archive

**Testing**: `cargo test` (backend), vitest via `npm test` (frontend), `npx tsc --noEmit`

**Target Platform**: application de bureau Windows (Tauri 2)

**Project Type**: application de bureau (Tauri + React)

**Performance Goals**: l'action archivée disparaît du tableau de bord en moins de 2 secondes (SC-004, intervalle de rafraîchissement existant de 2 s)

**Constraints**: aucune perte de données (FR-004, FR-007) ; pas d'archivage d'une correction `Pending` ou `Running` (FR-002) ; pas de restauration dans cette version (FR-010)

**Scale/Scope**: une correction à la fois ; un dossier d'archive global à l'application

## Constitution Check

*GATE : à passer avant la recherche en Phase 0. À revérifier après la conception en Phase 1.*

| Principe | État | Commentaire |
|---|---|---|
| 1. Cadrage SpecKit au-dessus du seuil | PASS | Feature multi-composants (Rust, persistance, canvas, paramètres) : `specify` puis `clarify` faits. |
| 2. Brainstorming en conversation | PASS | Les choix ouverts (Q1 à Q4) ont été tranchés avec l'utilisateur via `ask_user`. |
| 3. Exécution via Superpowers uniquement | PASS | Exécution prévue par `superpowers:subagent-driven-development` sur `tasks.md`. `/speckit-implement` non utilisé. |
| 4. `tasks.md` est le plan d'exécution | PASS | `tasks.md` à produire par `/speckit-tasks`. Pas de re-planification pendant l'exécution. |
| 5. La spec suit le code | PASS | La spec sera relue après exécution, avant merge. |
| Passe impeccable (UI) | PASS (à exécuter) | Obligatoire après exécution, sur `ActionDetail.tsx` et les paramètres, avant la revue de code. |
| Sous-agents en `claude-haiku-5.5` | PASS | Règle utilisateur appliquée à toute exécution. |

**Gate résultat** : aucune violation. Pas de justification à consigner dans Complexity Tracking.

**Post-Phase 1** : re-vérifié. Le design reste dans le périmètre de la spec. Aucune dépendance ajoutée.

## Project Structure

### Documentation (this feature)

```text
specs/014-archive-corrections/
├── plan.md              # Ce fichier (/speckit-plan)
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   └── archive-commands.md   # Phase 1
├── checklists/
│   └── requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks, pas créé par /speckit-plan)
```

### Source Code (repository root)

```text
src-tauri/src/
├── correction_archive.rs      # NOUVEAU : archive_correction, get_archive_dir, set_archive_dir, archive_in (pur)
├── persistence.rs             # MODIFIÉ : table app_settings dans SCHEMA (l.12–33)
├── lib.rs                     # MODIFIÉ : mod correction_archive, generate_handler! (l.39)
└── review_correction.rs       # MODIFIÉ (visibilité seule) : CorrectionState, CorrectionLocks, correction_path utilisables

src/canvas/dashboard/
├── actionModel.ts             # MODIFIÉ : champ archivable (l.16–42), calcul dans buildDashboardActions (l.95–135)
├── ActionDetail.tsx           # MODIFIÉ : bouton « Archiver », confirmation, message de chemin (l.73, l.80)
└── archiveAction.ts           # NOUVEAU : appel IPC, retrait des nœuds du canvas après succès

src/canvas/
└── boardStore.ts              # UTILISÉ tel quel : removeCard (l.320–328)

src/settings/
├── SettingsScreen.tsx         # MODIFIÉ : champ « Dossier d'archive »
└── SettingsScreen.test.tsx    # MODIFIÉ : tests du champ

tests (co-localisés)
├── src-tauri/src/correction_archive.rs   # tests unitaires : archive_in, refus, copie, sweep
├── src/canvas/dashboard/actionModel.test.ts  # tests : archivable par statut
└── src/canvas/dashboard/archiveAction.test.ts  # tests : retrait des nœuds après succès
```

**Structure Decision** : nouveau module Rust isolé pour l'archivage, car `review_correction.rs` est trop volumineux pour y ajouter des commandes. La logique d'éligibilité reste dans `actionModel.ts`, à côté du modèle existant. Le retrait du canvas réutilise `removeCard` sans nouvel état persisté.

## Complexity Tracking

> Rempli uniquement en cas de violation de la Constitution Check. Aucune violation à ce stade.

| Violation | Pourquoi nécessaire | Alternative plus simple rejetée parce que |
|-----------|--------------------|-----------------------------------------|
| — | — | — |

## Décisions à valider

1. **Correction en cours sur une PR fermée** : une correction `Running` sur une PR fermée affiche « PR fermée » (`actionModel.ts` l.106–107). FR-001 la rendrait archivable, mais le backend refuse `Running`. Décision retenue (option A, confirmée par l'utilisateur) : `archivable = false`, avec l'indication « arrêter d'abord ».
   - **Correction au statut `alerte`** : affichée « en cours » et non archivable en v1 (confirmé par l'utilisateur). `ensure_archivable` la refuse, comme `Pending` et `Running`.
2. **Dossier par défaut** : `desktop_dir()` de Tauri doit donner `Bureau\swarmify-archive\` sur la machine de l'utilisateur (redirection OneDrive possible). À vérifier à l'exécution.
3. **Checklist** : `checklists/requirements.md` mentionne encore la note du canvas (sans changement de périmètre). Mise à jour non bloquante.
