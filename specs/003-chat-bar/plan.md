# Implementation Plan: Barre de chat IA

**Branch**: `agents/chat-bar-feature-v1-implementation` | **Date**: 2026-11-27 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-chat-bar/spec.md`

## Summary

Une barre de chat en bas du canvas. L'utilisateur écrit ou dicte (push-to-talk). Une demande est envoyée à la Copilot CLI lancée en tâche de fond, en mode non interactif, sans outil. Le moteur répond par un objet JSON listant des actions. Swarmify valide chaque action contre un registre de commandes, demande confirmation pour fermer ou supprimer, puis exécute sur le board du workspace qui a reçu la demande. La dictée est transcrite localement par whisper.cpp (binding `whisper-rs`), en français, dans le backend Rust. Décisions et spikes : [research.md](./research.md). Le modèle de dictée est installé au premier lancement depuis un écran Outils, avec empreinte vérifiée.

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: TypeScript 6 + React 19 (front) ; Rust édition 2024 (backend, Tauri 2)

**Primary Dependencies**: Front existant : zustand 5, `@xyflow/react` 13, `ConfirmDialog`. Backend existant : `tauri` 2, `portable-pty` 0.9, `rusqlite` (bundled). Nouveaux crates backend : `whisper-rs` (whisper.cpp, R4), `cpal` (capture audio, R5), `rubato` (rééchantillonnage 16 kHz, R5), `reqwest` (téléchargement du modèle, R6), `sha2` (empreinte, R6). Aucune nouvelle dépendance front. Externe : Copilot CLI 1.0.117 (R1).

**Storage**: SQLite existante : nouvelle table `workspace_chat` (une ligne par workspace, JSON). Modèle Whisper en fichier `app_data/models/ggml-base.bin`, non versionné.

**Testing**: Vitest pour le registre, le parseur de réponse, la validation, l'exécuteur et le store par workspace. `cargo test` pour `chat.rs` (construction de la commande, mapping des erreurs), `dictation.rs` (états, plafond 60 s, `model_missing`) et l'aller-retour `workspace_chat`. Vérification manuelle par [quickstart.md](./quickstart.md).

**Target Platform**: Windows 10 (21H2+) et 11, WebView2.

**Project Type**: Application de bureau (Tauri 2 + React).

**Performance Goals**: SC-003, résultat visible sur le board en moins de 10 s dans 90 % des cas (à valider par le spike S3). SC-004, dictée de 10 s insérée en moins de 3 s (spike S4). Pan et zoom du canvas sans régression pendant une attente.

**Constraints**: Aucun octet audio hors machine (FR-014). Aucun contenu de carte ni sortie de terminal envoyé à Copilot (FR-019). Moteur sans outil, dossier de travail vide (R1). Actions uniquement via le registre, aucune écriture disque par le moteur. Enregistrement plafonné à 60 s. Ctrl+Espace ne déclenche pas le pan. Une seule requête sortante hors demandes Copilot : le téléchargement du modèle (FR-024). Windows uniquement.

**Scale/Scope**: Un utilisateur. Un workspace en interaction à la fois, jusqu'à 200 messages par fil. Huit commandes V1 dont deux bloquées par la feature 002 (`create_group`, `add_agent_to_group`). Registre extensible (FR-007).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principe de la constitution | Statut | Justification |
|---|---|---|
| 1. Cadrage avant code | PASS | spec, clarify (5 questions), plan. `/speckit-analyze` avant les tâches |
| 2. Brainstorming en conversation | PASS | Aucun skill brainstorming ni writing-plans utilisé |
| 3. Exécution confiée à Superpowers | À VENIR | Exécution via `superpowers:subagent-driven-development` sur `tasks.md`, jamais `/speckit-implement` |
| 4. Le plan est tasks.md | À VENIR | `tasks.md` fera foi au moment de l'exécution |
| 5. La spec suit le code | SURVEILLER | R7 modifie `src/canvas/Board.tsx` : la spec le mentionne déjà (FR-013) |
| Passe front impeccable | PLANIFIÉ | Étape 7b du workflow, décrite dans [quickstart.md](./quickstart.md) |

Calibrage : multi-composants et plus de 2 h, donc cadre complet. Gates : PASS. Aucune clarification de spec restante. Les points encore ouverts sont des spikes (S1 à S5, voir research.md), listés dans la section « Dépendances et points bloquants ».

## Project Structure

### Documentation (this feature)

```text
specs/003-chat-bar/
├── spec.md              # Specification (validée, clarifiée)
├── plan.md              # Ce fichier
├── research.md          # Phase 0 : décisions R1 à R10 et spikes S1 à S5
├── data-model.md        # Phase 1 : entités, transitions, snapshot du board
├── quickstart.md        # Phase 1 : vérification et scénarios manuels
├── contracts/
│   ├── tauri-commands.md   # Commandes Rust exposées (chat, dictée, persistance)
│   └── action-registry.md  # Forme de la réponse du moteur et actions V1
├── checklists/requirements.md
└── tasks.md             # Phase 2 : créé par /speckit-tasks, pas par ce plan
```

### Source Code (repository root)
### Source Code (repository root)

```text
src/
├── chat/                          # NOUVEAU : barre de chat
│   ├── ChatBar.tsx                # Pilule en bas, saisie, bouton micro, états
│   ├── ChatThread.tsx             # Fil des messages et résultats d'action
│   ├── chatStore.ts               # createChatStore(workspaceId) : fil, requête en cours, persistance
│   ├── chatBridge.ts              # invoke chat_send / chat_cancel, écoute de chat-result
│   ├── copilotPrompt.ts           # Assemble le prompt : message, BoardSnapshot, format de réponse
│   ├── parseReply.ts              # Extrait et valide l'objet JSON de la réponse
│   ├── registry.ts                # Type CommandDefinition, enregistrement, recherche par nom
│   ├── executor.ts                # Valide le lot, porte de confirmation, exécution séquentielle
│   ├── dictation.ts               # Front de la dictée : pointeur micro, Ctrl+Espace, états
│   └── commands/                  # Une capacité par fichier
│       ├── index.ts               # Liste d'enregistrement (groupes exclus tant que feature 002 absente)
│       ├── createAgent.ts
│       ├── createCard.ts
│       ├── moveCamera.ts
│       ├── closeAgent.ts          # Confirmation
│       └── deleteCard.ts          # Confirmation
├── tools/                         # NOUVEAU : écran Outils (premier lancement)
│   ├── ToolsScreen.tsx            # Copilot CLI, modèle de dictée, micro ; installation du modèle
│   └── toolsStore.ts              # État des outils, progression, erreurs
├── canvas/
│   ├── Board.tsx                  # MODIFIÉ : Ctrl+Espace ne déclenche pas le pan ; fournit caméra et sélecteur au contexte
│   ├── ConfirmDialog.tsx          # RÉUTILISÉ pour les confirmations
│   ├── boardStore.ts              # MODIFIÉ par la branche workspaces (store par workspace)
│   └── cards/AgentCard.tsx        # RÉUTILISÉ : même arrêt de session (ptyKill) que le bouton Fermer
src-tauri/
├── src/
│   ├── chat.rs                    # NOUVEAU : lancement de copilot.exe, annulation, codes d'erreur
│   ├── dictation.rs               # NOUVEAU : cpal, rééchantillonnage, whisper-rs, plafond 60 s
│   ├── setup.rs                   # NOUVEAU : statut des outils, téléchargement et vérification du modèle
│   ├── persistence.rs             # MODIFIÉ : table workspace_chat, load_chat, save_chat
│   └── lib.rs                     # MODIFIÉ : état géré et commandes enregistrées
└── capabilities/default.json      # MODIFIÉ : allow-chat-send, allow-chat-cancel, allow-load-chat, allow-save-chat, allow-dictation-start, allow-dictation-stop, allow-tools-status, allow-dictation-model-install
```

**Structure Decision** : le chat vit dans `src/chat/`, à côté du canvas, et chaque workspace a son propre store de fil, sur le modèle du store de board (`createChatStore(workspaceId)`). Le moteur ne touche jamais le board directement : il passe par `registry.ts` puis `executor.ts`, qui reçoivent le workspace capturé à l'envoi. Côté natif, deux modules isolés (`chat.rs` pour le moteur, `dictation.rs` pour la voix) et une extension de la persistance existante. Les points de contact avec l'existant sont limités : `Board.tsx` (Ctrl+Espace et contexte caméra/sélecteur), `ConfirmDialog.tsx` et `AgentCard.tsx` (fermeture d'agent, réutilisés tels quels).

**Flux d'une demande** : saisie → `chatStore.send` (capture du workspace) → `copilotPrompt` (message + `BoardSnapshot`) → `chat_send` → événement `chat-result` → `parseReply` → `executor` (validation, porte de confirmation, exécution dans l'ordre) → résultats dans le fil → `save_chat`.

## Complexity Tracking

Écarts par rapport au plus simple possible, chacun justifié par une exigence de la spec.

| Écart | Pourquoi | Alternative rejetée |
|---|---|---|
| Deux dépendances natives (`whisper-rs`, `cpal`) et `rubato` | Dictée locale exigée (spec, « rien ne sort de la machine ») | Exécutable `whisper-cli` en sidecar : le modèle serait rechargé à chaque dictée |
| Registre et exécuteur au lieu d'appels directs depuis la réponse | FR-005 et FR-007 : moteur sans accès direct, capacités extensibles | Appels directs depuis le parseur : pas de confirmation centralisée, couplage au board |
| Demandes sans historique envoyé au moteur | FR-019 n'autorise que le message et les noms. Coût du fil long (`copilot help billing`) | Renvoyer le fil : fuite de contexte hors FR-019 et coût croissant |
| Téléchargement du modèle par l'app (écran Outils) | Décision utilisateur du 2026-11-27 : pas de dépôt manuel. Requête sortante bornée par FR-024 | Dépôt manuel : rejeté, friction au premier lancement |
| Build Windows plus lourd (CMake, LLVM) | Binding whisper.cpp | Aucune alternative sans compilation qui garde le modèle en mémoire |

## Dépendances et points bloquants

- **Workspaces (bloquant pour les tâches de board et de persistance)** : la branche `feature/workspaces` (commits jusqu'à `f40a08f`, worktree `C:\Devs\Swarmify\.worktrees\workspaces`) n'est pas dans `main`. Le store par workspace et la table de fil en dépendent (R9). Ordre : fusion des workspaces, puis chat.
- **Feature 002 (bloquant pour `create_group` et `add_agent_to_group` uniquement)** : ces deux commandes ne sont enregistrées qu'après validation de la spec de la feature 002 (clarification du 2026-11-27). Les autres tâches n'en dépendent pas.
- **Spikes (bloquants pour leurs tâches)** : S4 (compilation et qualité de `whisper-rs`) et S5 (Ctrl+Espace) sont locaux et sans appel. **S1, S2 et S3 appellent Copilot et consomment le quota du forfait : accord utilisateur requis avant exécution.** S3 (latence) est le plus coûteux, car il enchaîne 5 demandes.
- **Shim `.cmd`** : si `copilot` est installé par npm, seul un shim `.cmd` est présent. `chat_send` refuse alors (`copilot_is_shim`), car passer le prompt par `cmd /C` ouvrirait une injection. Documenté dans `contracts/tauri-commands.md`.
- **CI** : `.github/workflows/ci.yml` lance `cargo check --locked` sur Windows. Les nouveaux crates exigent CMake et LLVM sur le runner : à vérifier au premier passage de CI, avec une étape d'installation si besoin.
- **Incohérence à corriger en `/speckit-analyze`** : la spec, FR-006, liste encore « créer un groupe » sans la condition feature 002. Or cette action dépend du même modèle de groupe. Elle doit suivre la même règle que « ajouter à un groupe ».
- **Décisions validées le 2026-11-27** : R6 (installation du modèle par l'app, depuis un écran Outils, avec empreinte vérifiée) et R10 (demandes autonomes, sans historique envoyé au moteur).
- **Écran d'accueil workspaces** : l'écran Outils s'affiche après l'écran d'accueil de `feature/workspaces`, sans le remplacer.
