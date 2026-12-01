# Implementation Plan: Bandeau de supervision et états des cartes agent

**Branch**: `feature/supervision` (branche réelle ; le script de setup affiche `004-supervision-status`, à ignorer) | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/004-supervision-status/spec.md`

## Summary

Ajouter un bandeau en haut à droite du board qui compte les agents **actifs** et **en attente**, avec un clic qui centre la caméra sur la carte. Chaque carte agent affiche son état (inactif, actif, en attente, erreur) et peut être repliée.

Approche technique :

- **État « en attente » via hooks** (FR-007) : un binaire de hook, qui est l'application elle-même lancée avec un argument dédié, est inscrit dans `~/.claude/settings.json` et `~/.codex/hooks.json`. À chaque événement, il lit le JSON sur stdin et écrit l'état de la carte dans un fichier de signal. Les hooks ne font rien quand la variable `SWARMIFY_CARD_ID` est absente, donc les sessions CLI lancées hors Swarmify ne sont pas touchées.
- **Lecture côté app** : un petit polling (1 s) de ce dossier de signaux, côté Rust, exposé par une commande Tauri. Pas de nouvelle dépendance.
- **État « actif »** : dérivé de l'état `running`, avec ou sans focus du terminal. Le bandeau est une vue dérivée, il ne stocke rien.
- **Repli** : un booléen `collapsed` sur `CardData`, persisté avec le board.
- **Ajustement** : `fitView` de React Flow sur la seule carte cliquée, avec la marge `FIT_PADDING_PX`.

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: TypeScript 5 / React 19 (front), Rust édition Tauri 2 (back)

**Primary Dependencies**: `@xyflow/react` 13 (caméra, `setCenter`), `@xterm/xterm` 6 (focus du terminal), `portable-pty` 0.9 (env des processus enfants, à ajouter), Tauri 2 (commandes et événements)

**Storage**: board dans SQLite (`persistence.rs`, `save_board`) pour `collapsed`. Signaux des hooks dans un dossier `hooks/` sous `app_data_dir`, effacé au démarrage. Config CLI modifiée : `~/.claude/settings.json` et `~/.codex/hooks.json`, sauvegardées en `*.swarmify-backup` avant la première écriture.

**Testing**: Vitest (`npm test`) pour la logique de dérivation et la config ; `cargo test` pour le parsing des événements, la fusion de config et le binaire de hook

**Target Platform**: application Tauri de bureau, Windows en priorité (utilisateur sur Windows), macOS et Linux sans régression

**Project Type**: desktop-app (Tauri 2 + front React)

**Performance Goals**: bandeau à jour sous 2 s après un changement d'état (SC-003) ; polling des signaux à 1 s, coût négligeable

**Constraints**: aucune nouvelle dépendance Rust ou npm ; la config CLI d'origine doit toujours être restaurable ; le hook ne doit jamais bloquer le CLI (sortie immédiate, code 0)

**Scale/Scope**: jusqu'à une dizaine d'agents par board (SC-004), un workspace actif à la fois

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Cadrage avant code** : PASS. Spec 004 écrite avec `/speckit-specify`, clarification faite (FR-007), plan en cours. `/speckit-tasks` et `/speckit-analyze` suivront.
- **Brainstorming en conversation, pas de skills Superpowers de planification** : PASS. Aucun `writing-plans` ni `brainstorming` utilisé.
- **Exécution via Superpowers uniquement** : PASS à planifier. L'exécution se fera avec `subagent-driven-development` ou `executing-plans` sur `tasks.md`, jamais `/speckit-implement`.
- **Le plan est tasks.md** : PASS. Ce plan ne sert qu'à produire `tasks.md`.
- **Calibrage** : feature multi-composants (Rust, hooks, store, UI). Cadre complet : PASS.
- **Passe front (impeccable)** : à faire après exécution et avant revue, car le bandeau et les cartes sont modifiés sous `src/`. Noté dans les tâches.
- **Spec suit le code** : PASS. Les trois divergences de research.md §7 sont corrigées dans la spec (edge case « autre workspace » supprimé, FR-002 en trois groupes disjoints, FR-005 avec le repli comme drapeau).

Re-contrôle après conception (Phase 1) : PASS. La conception n'ajoute aucune dépendance (le canal est un fichier JSON, le polling est fait avec l'API existante). Elle ne change pas la règle « un seul binaire » : le hook est `swarmify.exe --swarmify-hook`. La seule réserve reste la vérification du format Codex, notée dans research.md §1 et quickstart.md.

Aucune violation : la section Complexity Tracking reste vide.

## Project Structure

### Documentation (this feature)

```text
specs/004-supervision-status/
├── plan.md              # Ce fichier (sortie de /speckit-plan)
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   └── hooks-and-banner.md   # Phase 1 : config CLI, binaire de hook, signaux, PTY, bandeau, carte
└── tasks.md             # Phase 2 (/speckit-tasks, PAS créé par /speckit-plan)
```

### Source Code (repository root)

```text
src/canvas/
├── types.ts                      # + CardData.collapsed ; CardStatus inchangé
├── boardFile.ts                  # persistance de collapsed ; reset des états au chargement (existant)
├── boardStore.ts                 # + focusedCardId transitoire ; action setCollapsed ; centrage
├── cards/
│   ├── AgentCard.tsx             # transitions d'état via signaux hooks + focus ; bouton replier
│   └── CardFrame.tsx             # indicateur d'état textuel + forme (FR-005, FR-006) ; corps replié
├── terminal/
│   ├── ptyBridge.ts              # ptySpawn passe SWARMIFY_CARD_ID en env
│   └── launch.ts                 # inchangé
└── supervision/                  # NOUVEAU
    ├── deriveSupervision.ts      # fonction pure : cartes -> compteurs et entrées du bandeau
    ├── useCardSignals.ts         # polling de read_card_signals (1 s) -> état « en attente »
    ├── hookConfig.ts             # invoke install/uninstall des hooks, état activé/désactivé
    └── SupervisionBanner.tsx     # bandeau haut droite, clic -> fitView

src-tauri/src/
├── hooks.rs                      # NOUVEAU : parsing événements, fichiers de signal,
│                                 #   fusion/retrait dans settings.json et hooks.json, sauvegarde
├── pty.rs                        # pty_spawn accepte env: HashMap<String, String>
├── main.rs                       # si argument --swarmify-hook : traiter stdin et quitter avant la fenêtre
└── lib.rs                        # enregistrement des commandes

src/App.css                       # styles bandeau, états, carte repliée (.status-waiting déjà présent)

Tests Vitest colocalisés (`*.test.ts(x)`, convention existante). Tests Rust dans `hooks.rs` (`#[cfg(test)]`).
```

**Structure Decision**: le code reste dans les dossiers existants `src/canvas/` et `src-tauri/src/`. Un seul nouveau dossier front (`supervision/`) regroupe la logique propre à la feature, pour qu'elle reste testable sans React Flow. Un seul nouveau module Rust (`hooks.rs`). Le binaire de hook est l'application elle-même, lancée avec `--swarmify-hook` : aucune dépendance à Node ni à PowerShell sur la machine de l'utilisateur, et le chemin de l'exécutable est résolu par `std::env::current_exe()` au moment de l'installation des hooks.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

Aucune violation à justifier.

