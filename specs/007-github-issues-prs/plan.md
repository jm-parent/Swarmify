# Implementation Plan: Modules GitHub (issues et pull requests)

**Branch**: `007-github-issues-prs` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/007-github-issues-prs/spec.md`

## Summary

Ajouter deux types de module au canvas : **Issues** et **Pull requests** (cartes Git de la V2). Chaque module liste les éléments d'un repo GitHub, en lecture seule, avec filtre d'état, actualisation manuelle, auto-refresh toutes les 5 minutes et ouverture dans le navigateur au clic. Un seul module de chaque type par workspace.

Approche technique (détails dans [research.md](./research.md)) : le backend Rust exécute `gh` comme sous-processus (le token reste dans `gh`, jamais dans le front, FR-011). Le repo est déduit du remote `origin` du dossier du workspace, avec saisie manuelle en repli. Les deux types partagent un seul composant React paramétré par `kind`. Les données sont stockées dans le fichier de board existant, sans nouveau mécanisme de persistance.

## Technical Context

**Language/Version**: TypeScript ~6.0 / React 19 (front), Rust edition 2024 (back)

**Primary Dependencies**: Tauri 2 (`tauri`, `tauri-plugin-opener` 2 pour `openUrl`), Zustand 5, @xyflow/react 13. Aucune nouvelle dépendance : le `gh` CLI est un prérequis externe, comme `claude` et `codex` pour les agents.

**Storage**: Board du workspace actif (`CardData.github`, table `workspace_board`, voir [data-model.md](./data-model.md)). `BOARD_FILE_VERSION` reste à 1 (ajout compatible). Pas de cache de réponses GitHub.

**Testing**: Vitest (`npm test`) pour la logique front pure et le parsing de board ; `cargo test` pour le parsing `gh`, la détection de repo et la classification d'erreurs.

**Target Platform**: Windows (application desktop Tauri), GitHub github.com uniquement en V1.

**Project Type**: desktop-app (Tauri 2 + React)

**Performance Goals**: Liste affichée en moins de 3 s pour un repo de taille courante (SC-001 / SC-002 de la spec) ; timeout `gh` de 15 s.

**Constraints**: Lecture seule (pas d'écriture sur GitHub). Pas de token dans le front. Pas de fenêtre console qui s'ouvre sur Windows (`CREATE_NO_WINDOW`). Un `gh` absent ou non connecté ne doit pas bloquer le reste du board.

**Scale/Scope**: 2 types de module, 1 instance par type et par workspace, 30 éléments affichés par liste, 2 commandes Tauri.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Gate | Statut | Notes |
|------|--------|-------|
| Cadrage SpecKit (specify, clarify, plan avant code) | PASS | spec, clarify et plan sont faits. tasks et analyze restent à faire. |
| Pas de `/speckit-implement` ni `specify workflow run` | PASS | Exécution prévue via `superpowers:subagent-driven-development` sur `tasks.md`. |
| Calibrage : multi-composant = cadre complet | PASS | Rust (commandes, sous-processus), board (type de carte, persistance), canvas (menus, composant). |
| Passe `impeccable` pour l'UI sous `src/` | PLANNED | À faire après l'exécution, avant la revue de code. |
| Spec suit le code | PASS | Les écarts éventuels seront reportés dans la spec à la fin. |
| Comptes Git (`jm-parent`) | PLANNED | Commit et PR avec le compte `jm-parent`. |
| Dépendance workspaces | PASS | Workspaces livrés : `Workspace.folder` sert à détecter le repo, le board de chaque workspace porte l'unicité (voir [research.md](./research.md) R9, R10). |

**Re-check après design** : PASS sur tous les gates.

## Points ouverts

- **Messages `gh`** : les stderr « rate limit » et « hors ligne » ne sont pas encore capturés (R5). À confirmer pendant l'implémentation.
- **Version du fichier de board** : reste à 1 (ajout compatible). Une version antérieure de l'app rejettera un board contenant des modules GitHub.
- **Migration** : rien à migrer, les modules GitHub sont nouveaux. Ils vivent dans le board de chaque workspace.


## Project Structure

### Documentation (this feature)

```text
specs/007-github-issues-prs/
├── plan.md              # Ce fichier (/speckit-plan)
├── spec.md              # Spécification (/speckit-specify, /speckit-clarify)
├── research.md          # Décisions R1 à R10
├── data-model.md        # CardData.github, validation, erreurs
├── quickstart.md        # Scénarios de validation manuelle
├── contracts/
│   └── tauri-commands.md
├── checklists/
│   └── requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks) — NON créé par /speckit-plan
```

### Source Code (repository root)

```text
src-tauri/src/
├── github.rs            # NOUVEAU : github_detect_repo, github_list_items, parsing gh, classification d'erreurs, tests
├── lib.rs               # mod github ; enregistrement des commandes dans generate_handler!
├── pty.rs / images.rs   # inchangés (précédents de process et de commandes)
src-tauri/build.rs       # AppManifest::commands : ajouter les deux commandes
src-tauri/capabilities/default.json   # allow-github-detect-repo, allow-github-list-items

src/canvas/
├── types.ts             # CardType += "issues" | "pulls" ; CardData.github?: GithubModuleData
├── boardStore.ts        # addGithubCard(kind, folder) : null si déjà présent (unicité)
├── boardFile.ts         # validation des nœuds github ; rejet de deux nœuds du même type
├── Board.tsx            # nodeTypes : issues, pulls ; entrées du menu d'ajout
├── AddBar.tsx           # entrées Issues / Pull requests (désactivées si déjà présentes)
├── github/
│   ├── GithubListCard.tsx   # NOUVEAU : composant unique, prop kind = "issues" | "pulls"
│   ├── githubList.ts        # NOUVEAU : logique pure (libellés de filtre, messages d'erreur, décision de refresh)
│   ├── githubList.test.ts   # NOUVEAU : Vitest
│   └── githubApi.ts         # NOUVEAU : wrappers invoke() vers les deux commandes
```

Les tests d'unicité et de validation s'ajoutent à [boardStore.test.ts](../../src/canvas/boardStore.test.ts) et [boardFile.test.ts](../../src/canvas/boardFile.test.ts), sans nouveau fichier.

**Structure Decision**: Les deux modules sont un seul composant, branché sur deux types de nœud React Flow (`issues`, `pulls`), ce qui évite de dupliquer le rendu. Le backend reste dans un module Rust dédié, sur le modèle de `images.rs`. La logique pure est séparée du composant pour être testable sous Vitest, sans rendu React.


## Testing

Tests ajoutés uniquement pour le comportement introduit :

- **Rust (`cargo test`, dans `github.rs`)** : parsing JSON de `gh issue list` / `gh pr list` ; regex de remote (https, ssh, avec ou sans `.git`, remote non GitHub) ; validation des paramètres (`owner`, `repo`, `kind`, `state`) ; classification des stderr `gh` en `GithubError`.
- **Vitest (`githubList.test.ts`)** : libellés et valeurs de filtre ; messages d'erreur en français ; décision de refresh (suspension sur `rate_limited`, reprise sur refresh manuel) ; rejet des requêtes obsolètes.
- **Vitest (tests de board existants)** : `addGithubCard` renvoie `null` pour un doublon ; `parseBoard` rejette deux nœuds du même type ; aller-retour `serializeBoard` / `parseBoard` avec `CardData.github`.
- **Manuel** : [quickstart.md](./quickstart.md).

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

Aucune violation. Le composant unique avec une prop `kind` évite de dupliquer le rendu et la logique de refresh ; il n'introduit pas de nouvelle abstraction.

