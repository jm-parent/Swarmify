# Implementation Plan: Roster d'agents recrutés

**Branch**: `015-agent-recruitment-roster` | **Date**: 2026-12-09 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/015-agent-recruitment-roster/spec.md`

## Summary

Les agents de revue et de correction deviennent des personnes recrutées : chaque orchestrateur, architecte, reviewer et dev reçoit un prénom du pool (suffixe « 2 », « 3 » quand le pool est épuisé). Une personne libre est réutilisée dans un cycle au lieu d'en créer une nouvelle. Chaque carte expose un menu radial (brief, historique CLI) et un journal CLI plafonné.

Approche technique (détail dans [research.md](./research.md)) :
- Le roster n'a pas de stockage propre : il est dérivé des cartes agent du board, persisté avec `save_board`.
- Deux identifiants : `displayName` (affiché, accents et suffixe permis) et `personId` (ASCII stable, seul utilisé dans les chemins de fichiers, car `is_valid_id` refuse les caractères non ASCII).
- Le thread lecteur du PTY tee les octets dans `logs/<personId>.log` (1 Mio gardé).
- La réutilisation s'appuie sur le `pendingLaunch` déjà présent pour l'orchestrateur.

## Technical Context

**Language/Version**: TypeScript 6 (React 19) côté front ; Rust édition 2024 côté Tauri 2 (`src-tauri/Cargo.toml`)

**Primary Dependencies**: Tauri 2 (`@tauri-apps/api` ^2), React ^19.1.0, Vite 8, `@xyflow/react` ^13.0.3 pour le board, `@xterm/xterm` ^6.0.0 et `@xterm/addon-fit` ^0.11.0 pour l'affichage des CLI

**Storage**: board persisté en SQLite par workspace (`src-tauri/src/persistence.rs`) ; fichiers de revue dans le dossier de la revue ; journaux dans `<app_data_dir>/workspaces/<id>/logs/`

**Testing**: Vitest 5 (`npm run test`) ; `cargo test` pour `src-tauri`

**Target Platform**: application bureau Windows (Tauri), Windows en priorité

**Project Type**: application bureau Tauri (front React + backend Rust)

**Performance Goals**: aucune cible chiffrée imposée par la spec. Le tee du PTY ne doit pas retarder `pty-output` : écriture par chunk, sans attendre le front. À mesurer pendant l'implémentation.

**Constraints**:
- Chemins : uniquement `personId` ASCII (`[a-z0-9-]+`), jamais le prénom.
- Journal : 1 Mio gardé par personne, réécriture à partir de 2 Mio.
- Pas de nouvelle table SQLite, pas de nouveau fichier de roster.

**Scale/Scope**: pool d'environ 90 prénoms par workspace ; 4 reviewers actifs au plus par revue (FR-010) ; quelques devs par correction.

## Constitution Check

*GATE : à passer avant la recherche. À revérifier après la conception.*

- **1. Cadrage avant code** : PASS. La spec est passée par `/speckit-specify` puis `/speckit-clarify`. Ce plan est fait avant tout code. `/speckit-analyze` reste à lancer après `/speckit-tasks`.
- **2. Brainstorming en conversation** : PASS. Les skills `brainstorming` et `writing-plans` ne sont pas utilisés ici.
- **3. Exécution confiée à Superpowers** : PASS pour l'instant. Aucun `/speckit-implement` ni `specify workflow run` n'est prévu. L'exécution passera par `superpowers:subagent-driven-development` ou `executing-plans` sur `tasks.md`.
- **4. Le plan est tasks.md** : PASS. Ce plan décrit l'architecture ; `tasks.md` (à créer) sera le plan d'exécution.
- **5. La spec suit le code** : À SURVEILLER. Si le code diverge de la spec pendant l'implémentation (par exemple sur la limite de journal ou la réutilisation des devs, point ouvert de research.md), relancer `/speckit-specify` sur la zone concernée.
- **Passe front (impeccable)** : À PRÉVOIR. La feature modifie les cartes, le menu radial et les modales (`src/canvas/`). Une passe `impeccable` est requise après l'implémentation et avant la revue de code.
- **Calibrage** : PASS. Plus de 2 h et plusieurs composants (Rust `pty.rs`, `review_correction.rs`, `persistence`, front `canvas/`, `chat/commands.ts`). Le cadre complet s'applique.

Aucune violation à justifier : la Complexity Tracking reste vide.

**Post-conception** : voir la section en bas de ce fichier, après Phase 1.

## Project Structure

### Documentation (this feature)

```text
specs/015-agent-recruitment-roster/
├── spec.md              # Spec (clarifiée)
├── plan.md              # Ce fichier
├── research.md          # Phase 0 : décisions et alternatives
├── data-model.md        # Phase 1 : personne, mission, journal, transitions
├── quickstart.md        # Phase 1 : scénarios de validation manuelle
├── contracts/
│   └── file-contracts.md  # Fichiers de revue et commandes Tauri
├── maquette-cartes-agents.html  # Maquette statique (référence visuelle)
└── tasks.md             # Phase 2 : /speckit-tasks (non créé ici)
```

### Source Code (repository root)

Fichiers touchés, vérifiés par lecture du code :

```text
src/canvas/
├── agentNames.ts              # pickAgentName : suffixe « 2 », « 3 » (FR-012) ; makePersonId : personId ASCII dérivé du prénom
├── types.ts                   # CardData : personId, displayName, assignment, role, statusLine (status existant réutilisé)
├── boardStore.ts              # pickAgentName(takenTitles) à la création (l.46) ; roster dérivé des cartes
├── RadialMenu.tsx             # réutilisé pour le menu de carte agent (FR-019, FR-020)
├── radialLayout.ts            # radialOffsets, inchangé
├── cards/AgentCard.tsx        # deux axes de statut, ligne de statut, menu radial, logo
├── cards/CardFrame.tsx        # titre recruté (titleValue / onTitleChange) et clic droit (onContextMenu) du cadre commun
├── agentsPanel/AgentsPanelCard.tsx # registre des personnes (rôle, affectation) et légende des couleurs (seul endroit)
├── agentsPanel/agentsPanelModel.ts # lignes et sections du registre (agentRows, agentSections), sans rendu
├── agentLog.ts                # journal CLI côté front (agentLogPath, logAgentLine, forgetPersonLog) ; freeCard / takeCard et snapshot des cartes libres ; tests dans agentLog.test.ts
├── statusFile.ts              # lecture de status/<personId>.md (watchCardStatus) : ligne de statut de la carte ; tests dans statusFile.test.ts
├── modals/                    # NOUVEAU dossier : BriefModal.tsx (brief, lecture seule), CliHistoryModal.tsx (historique CLI), trapTab.ts (focus), stripAnsi.ts ; tests *.test.ts(x) à côté
└── reviews/
    ├── reviewDispatch.ts      # prompt de plan : relecteurs libres réaffectés d'abord (l.105), prénoms du pool (l.114)
    ├── assignReview.ts        # réutilisation d'un reviewer libre et de l'orchestrateur libre ; freeCard / takeCard
    ├── reviewerTracking.ts    # lecture de status/<personId>.md
    ├── correction/devCards.ts # réutilisation d'un dev libre ; watchDevCard
    └── correction/correctionDispatch.ts # libération des cartes du cycle (freeCard) ; restauration des cartes libres si le lot échoue

src/chat/commands.ts           # add_reviewer (l.346), add_correction_agent (l.390) : personId, prompts avec status/
src/canvas/terminal/ptyBridge.ts # ptySpawn : argument logPath optionnel, transmis seulement s'il est défini
src/App.css                    # styles du registre, de la modale de brief, de l'historique CLI et de la ligne de statut

src-tauri/src/
├── agent_log.rs               # NOUVEAU : append_capped (plafond 1 Mio, réécriture à 2 Mio), read_log, commandes append / read / delete / agent_log_path
├── lib.rs                     # mod agent_log et enregistrement des 4 commandes du journal
├── pty.rs                     # pty_spawn : logPath optionnel, tee dans le thread lecteur (l.131)
├── review_correction.rs       # initial_dispatch_plan (l.658) : inchangé ; personIds fixes (orchestrateur, architecte), prénoms tirés du pool côté front
├── review_dispatch.rs         # read_review_plan / record_review_reviewers : inchangés
├── reviews.rs                 # is_valid_id (l.76) : passé en pub(crate) pour agent_log.rs ; s'applique au personId seulement
├── workspaces.rs              # inchangé ; la racine workspaces/ est recalculée dans agent_log.rs (workspaces_root)
└── persistence.rs             # save_board / load_board : inchangés

docs/programs/pr-review.md     # inchangé : contrat personId, status/ et logs/ déjà conformes au code
```

**Structure Decision**: pas de nouveau module de persistance ni de nouvelle table. Le roster est dérivé du board ([research.md](./research.md), point 1). Un seul nouveau fichier Rust, `agent_log.rs`, pour le plafonnement du journal, car la logique est partagée entre le thread PTY et la commande `append_agent_log`.

## Post-conception : vérification de la constitution

Après Phase 1 (research, data-model, contracts, quickstart) :

- **Cadrage avant code** : PASS. Les artefacts de conception sont produits avant toute implémentation.
- **Exécution** : PASS. Pas de `/speckit-implement`. La suite est `/speckit-tasks`, puis `/speckit-analyze`, puis Superpowers sur `tasks.md`.
- **La spec suit le code** : PASS avec réserve. Vérifié : `src/canvas/reviews/correction/devCards.ts` ne réutilise aucun dev (`trackDevCard`, l.38, est lié à un `cardId`). Les watchers sont basés sur les tours (`observeTurn` l.73, `watchDevTurn` l.92), pas sur `status/<personId>.md`. Reprise des devs et lecture de `status/` sont donc deux travaux nouveaux, pas des acquis. FR-006 les demande, et la demande de Jean-Marie les couvre.
- **Risque non vérifié** : le CLI écrit-il `status/<personId>.md` de façon fiable ? Testé seulement par la passe manuelle du scénario 6 de [quickstart.md](./quickstart.md).
- **Passe impeccable** : à faire après l'implémentation, avant la revue (menu radial, modales, carte agent).

## Complexity Tracking

Aucune violation de la constitution à justifier. Pas de nouveau projet, pas de nouvelle couche d'abstraction.

| Choix | Pourquoi | Alternative écartée |
|---|---|---|
| Deux identifiants (`displayName`, `personId`) | `is_valid_id` refuse les caractères non ASCII, et le pool a des accents | Assouplir la validation Rust, rejeté : élargit une règle de sécurité pour un besoin cosmétique |
| Journal tee dans le thread PTY | Le front perd la sortie d'une carte démontée | Écriture depuis `AgentCard.tsx`, rejeté |

