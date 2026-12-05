# Graph Report - Swarmify  (2026-12-05)

## Corpus Check
- 278 files · ~250,678 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 41 file(s) not represented in the graph (top: .toml 33, (none) 5, .icns 1)

## Summary
- 3138 nodes · 6288 edges · 186 communities (177 shown, 9 thin omitted)
- Extraction: 91% EXTRACTED · 9% INFERRED · 0% AMBIGUOUS · INFERRED: 541 edges (avg confidence: 0.92)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `75b34ea4`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- package.json
- Recherche : carte Image
- pty.rs
- types.ts
- steps
- persistence.rs
- common.ps1
- ci.yml
- images.ts
- compilerOptions
- tauri.conf.json
- compilerOptions
- default.json
- scripts
- swarmify
- images.rs
- Swarmify
- Tasks: [FEATURE NAME]
- speckit-analyze/SKILL.md
- DESIGN.md — Swarmify
- Tasks: Carte Image
- PARTIE 1 — Board, consoles, agents, Git, web tiles
- PARTIE 3 — Studios, compte, réglages, données
- Workspaces — Design
- Execution Steps
- Feature Specification: Carte Image
- Feature Specification: [FEATURE NAME]
- PARTIE 2 — Orchestration et voix
- speckit-plan/SKILL.md
- speckit-specify/SKILL.md
- speckit-tasks/SKILL.md
- Principes fondamentaux
- Core Principles
- Review Focus
- Implementation Plan: [FEATURE]
- Symvibe_inventaire_fonctionnalites.md
- PARTIE 5 — Grille de sélection pour le DAT
- Cadre de développement : SpecKit + Superpowers — Design
- speckit-checklist/SKILL.md
- Product
- Fonctionnalités mises en avant (marketing)
- speckit-clarify/SKILL.md
- speckit-implement/SKILL.md
- speckit-constitution/SKILL.md
- Instructions pour les agents — Swarmify
- Boucle de développement
- speckit-taskstoissues/SKILL.md
- [CHECKLIST TYPE] Checklist: [FEATURE NAME]
- reviews.rs
- BoardNode
- review_dispatch.rs
- zoom.ts
- github.rs
- review_comments.rs
- WorkspaceSwitcher.tsx
- reviewDispatch.ts
- groupOps.ts
- chat.rs
- groupOps.ts
- Implementation Plan: Panneau de gestion des agents
- AgentCard.tsx
- hooks.rs
- Implementation Plan: Navigation retour et réorganisation du workspace
- Board.tsx
- planLot
- chatStore.ts
- Scénarios manuels
- write_signal
- groupMotion.ts
- read_publications
- Value
- workspaces.rs
- addAgentToGroup
- useJumpToCard
- Tasks: Briefs, dispatch et worktree isolé des reviewers
- reviewDispatch.test.ts
- boardStore.ts
- @tauri-apps/api
- commands.test.ts
- Tâches : Bandeau de supervision et états des cartes agent
- agentsPanelModel.ts
- agentActivity.ts
- .new
- Feature Specification: Groupes d'agents
- workspaceLayout.ts
- Tasks: 011 Publication des commentaires GitHub
- Recherche et décisions : Groupes d'agents
- Tasks: Groupes d'agents
- Tasks: Navigation retour et réorganisation du workspace
- commands.ts
- ImageFormat
- memory_db
- publish_in
- Tasks: Barre de chat IA
- boardFile.ts
- PublicationList.tsx
- Proposal
- Tâches : modules GitHub (issues et pull requests)
- Feature Specification: Modules GitHub Issues et Pull Requests
- react
- workspaceStore.ts
- validatePlan
- parseReply.ts
- Feature Specification: Bandeau de supervision et états des cartes agent
- Feature Specification: Correction des constats de review et merge automatique
- AgentsPanelCard.test.tsx
- persistence.ts
- Chat
- Research: Barre de chat IA
- Scénarios de validation
- Scénarios
- AgentCard.test.ts
- copilotPrompt.ts
- Scénarios manuels
- Recherche : modules GitHub Issues et Pull requests
- Research : 011 Publication des commentaires GitHub
- Feature Specification: Publication automatique des commentaires GitHub
- Implementation Plan: Panneau de gestion des agents
- read_json
- CommentsFile
- Implementation Plan: Groupes d'agents
- is_valid_name
- Data Model: Barre de chat IA
- Contrats : hooks, signaux et bandeau
- Recherche Phase 0 : bandeau de supervision et états
- Modèle de données : 009 Briefs et dispatch
- Quickstart : valider la publication des commentaires (011)
- ChatBar.tsx
- Modèle de données : Panneau de gestion des agents (005)
- Implementation Plan: Modules GitHub (issues et pull requests)
- Recherche : 009 Briefs et dispatch
- PublicationList
- parseBoard
- Specification Quality Checklist: Groupes d'agents
- Review Focus
- 3. Scénarios manuels
- RadialMenu.tsx
- Contrat : commandes Tauri de 009
- Tasks : Carte « rapport de PR » (feature 008)
- Specification Quality Checklist: Publication des commentaires GitHub validés
- Implementation Plan: 011 Publication des commentaires GitHub
- useReorganizeWorkspace
- Feature Specification: Carte « rapport de PR » en sortie du groupe reviewers
- Implementation Plan: Carte Image
- Swarmify (Windows) — Design
- Quickstart: validation de la barre de chat IA
- Modèle de données : bandeau de supervision et états
- Implementation Plan: Bandeau de supervision et états des cartes agent
- Feature Specification: Briefs et dispatch des reviewers de PR
- Contrat : commandes Tauri de la publication (011)
- useBoardApi
- Components
- User Scenarios & Testing *(mandatory)*
- Contrat : commandes Tauri de la carte Image
- launch.ts
- Implementation Plan: Carte « rapport de PR » (feature 008)
- 007-github-issues-prs/plan.md
- Guide de validation : feature 008
- ReviewRecord
- User Scenarios & Testing *(mandatory)*
- GithubErrorKind
- ProposalState
- Specification Quality Checklist: Carte Image
- Guide de validation : carte Image
- Specification Quality Checklist: Barre de chat IA
- Contract: registre d'actions et réponse du moteur
- Specification Quality Checklist: Bandeau de supervision et états des cartes agent
- Specification Quality Checklist: Modules GitHub Issues et Pull Requests
- Guide de validation : Groupes d'agents
- Modèle de données : feature 008
- Contrat : `commentaires.json`
- Implementation Plan: Barre de chat IA
- Specification Quality Checklist: Correction des constats de review et merge automatique
- Modèle de données : modules GitHub
- Dépendances
- Dependencies & Execution Order
- Specification Quality Checklist: Carte « rapport de PR » en sortie du groupe reviewers
- Contrat : dossier de review
- Parallélisme

## God Nodes (most connected - your core abstractions)
1. `vitest` - 52 edges
2. `BoardNode` - 45 edges
3. `react` - 44 edges
4. `errorMessage()` - 37 edges
5. `BoardCanvas()` - 36 edges
6. `createBoardStore()` - 34 edges
7. `useBoardStore()` - 32 edges
8. `@xyflow/react` - 31 edges
9. `@tauri-apps/api` - 28 edges
10. `useBoardApi()` - 27 edges

## Surprising Connections (you probably didn't know these)
- `R7. API pure, store mince` --references--> `GroupError`  [INFERRED]
  specs/002-agent-groups/research.md → src/canvas/groups/groupOps.ts
- `Relations avec l'existant` --references--> `BoardNode`  [INFERRED]
  specs/006-workspace-layout/data-model.md → src/canvas/types.ts
- `Phase 2 : Foundational (prérequis bloquants)` --references--> `CardData`  [INFERRED]
  specs/004-supervision-status/tasks.md → src/canvas/types.ts
- ``github_list_items(kind: "issues" | "pulls", owner: string, repo: string, state: "open" | "closed" | "all") -> GithubItem[]`` --references--> `GithubError`  [INFERRED]
  specs/007-github-issues-prs/contracts/tauri-commands.md → src/canvas/github/githubApi.ts
- `2. Désignation de l'orchestrateur` --references--> `GroupRole`  [INFERRED]
  specs/009-review-dispatch/research.md → src/canvas/types.ts

## Import Cycles
- 1-file cycle: `src-tauri/src/review_dispatch.rs -> src-tauri/src/review_dispatch.rs`
- 1-file cycle: `src-tauri/src/review_comments.rs -> src-tauri/src/review_comments.rs`
- 1-file cycle: `src-tauri/src/reviews.rs -> src-tauri/src/reviews.rs`
- 1-file cycle: `src-tauri/src/workspaces.rs -> src-tauri/src/workspaces.rs`
- 1-file cycle: `src-tauri/src/hooks.rs -> src-tauri/src/hooks.rs`
- 1-file cycle: `src-tauri/src/chat.rs -> src-tauri/src/chat.rs`
- 2-file cycle: `src/canvas/persistence.ts -> src/canvas/reports/reportOps.ts -> src/canvas/persistence.ts`
- 2-file cycle: `src-tauri/src/persistence.rs -> src-tauri/src/workspaces.rs -> src-tauri/src/persistence.rs`
- 4-file cycle: `src/canvas/boardFile.ts -> src/canvas/groups/groupOps.ts -> src/canvas/reports/reportOps.ts -> src/canvas/persistence.ts -> src/canvas/boardFile.ts`

## Communities (186 total, 9 thin omitted)

### Community 0 - "package.json"
Cohesion: 0.05
Nodes (49): dependencies, animejs@^4.5.0, @lobehub/icons@^6.20.0, lucide-react@^1.80.0, react@^19.1.0, react-dom@^19.1.0, react-markdown@^10.1.0, @tauri-apps/api@^2 (+41 more)

### Community 1 - "Recherche : carte Image"
Cohesion: 0.20
Nodes (10): R10 - Annulation, R1 - Drop depuis l'Explorateur Windows, R2 - Affichage des images, R3 - Ajout par Ctrl+V, R4 - Assainissement SVG, R5 - Validation des fichiers (Rust), R6 - Purge des images orphelines, R7 - Dimensions naturelles (+2 more)

### Community 2 - "pty.rs"
Cohesion: 0.07
Nodes (18): HooksState, CliStatus, CREATE_NO_WINDOW, detect_clis(), err(), ExitEvent, FLUSH_INTERVAL, hooks_dir_vient_de_rust_et_ecrase_la_valeur_du_webview() (+10 more)

### Community 3 - "types.ts"
Cohesion: 0.07
Nodes (54): Carte Image (nœud du board), Cycle de vie, Entités, ImageAsset (ajouté à `CardData`), Modèle de données : carte Image, Relations, Validation (parseBoard), Phase 2: Foundational (Prérequis bloquants) (+46 more)

### Community 4 - "steps"
Cohesion: 0.06
Nodes (30): args, inputs, integration, spec, default, prompt, type, any (+22 more)

### Community 5 - "persistence.rs"
Cohesion: 0.12
Nodes (17): A, B, chat_round_trips_per_workspace(), create_with_legacy(), Db, init(), load_board(), load_chat() (+9 more)

### Community 6 - "common.ps1"
Cohesion: 0.17
Nodes (17): Find-SpecifyRoot(), Format-SpecKitCommand(), Get-CurrentBranch(), Get-FeaturePathsEnv(), Get-InvokeSeparator(), Get-NormalizedPriority(), Get-Python3Command(), Get-RepoRoot() (+9 more)

### Community 7 - "ci.yml"
Cohesion: 0.09
Nodes (24): name, runs-on, steps, concurrency, cancel-in-progress, group, name, runs-on (+16 more)

### Community 8 - "images.ts"
Cohesion: 0.10
Nodes (40): dompurify@^3.5.0, dompurify, `import_image(source_path: string) -> ImageImport`, R8 - Export et import, Implémentation pour User Story 1, Implémentation pour User Story 2, Implémentation pour User Story 3, Phase 5: User Story 3 - Visualiser fidèlement chaque format (Priority: P2) (+32 more)

### Community 9 - "compilerOptions"
Cohesion: 0.11
Nodes (18): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+10 more)

### Community 10 - "tauri.conf.json"
Cohesion: 0.10
Nodes (20): app, security, windows, enable, scope, build, beforeBuildCommand, beforeDevCommand (+12 more)

### Community 11 - "compilerOptions"
Cohesion: 0.25
Nodes (7): compilerOptions, allowSyntheticDefaultImports, composite, module, moduleResolution, skipLibCheck, include

### Community 12 - "default.json"
Cohesion: 0.33
Nodes (5): description, identifier, permissions, $schema, windows

### Community 13 - "scripts"
Cohesion: 0.40
Nodes (4): scripts, command, name, triggers

### Community 18 - "images.rs"
Cohesion: 0.07
Nodes (27): app_images_dir(), BMP, check_size(), check_svg_contents(), COPY_ERROR, copy_image_file(), detect_format(), find() (+19 more)

### Community 20 - "Swarmify"
Cohesion: 0.20
Nodes (10): CI, Données, Fonctionnalités (V1 en cours), Installation, Lancer en développement, Limites connues, Prérequis, Scripts (+2 more)

### Community 21 - "Tasks: [FEATURE NAME]"
Cohesion: 0.07
Nodes (26): Dependencies & Execution Order, Format: `[ID] [P?] [Story] Description`, Implementation for User Story 1, Implementation for User Story 2, Implementation for User Story 3, Implementation Strategy, Incremental Delivery, MVP First (User Story 1 Only) (+18 more)

### Community 22 - "speckit-analyze/SKILL.md"
Cohesion: 0.08
Nodes (25): 1. Initialize Analysis Context, 2. Load Artifacts (Progressive Disclosure), 3. Build Semantic Models, 4. Detection Passes (Token-Efficient Analysis), 5. Severity Assignment, 6. Produce Compact Analysis Report, 7. Provide Next Actions, 8. Offer Remediation (+17 more)

### Community 23 - "DESIGN.md — Swarmify"
Cohesion: 0.13
Nodes (15): Accents, Ce qui n'est pas défini, Chips « néon » [hors V1], Colors, DESIGN.md — Swarmify, Do's and Don'ts, Elevation & Depth, Fondations (thème sombre unique) (+7 more)

### Community 24 - "Tasks: Carte Image"
Cohesion: 0.11
Nodes (19): Dependencies & Execution Order, Format: `[ID] [P?] [Story] Description`, Implementation Strategy, Implémentation pour User Story 4, Incremental Delivery, MVP First (User Story 1 Only), Notes, Parallel Example: Foundational (+11 more)

### Community 25 - "PARTIE 1 — Board, consoles, agents, Git, web tiles"
Cohesion: 0.12
Nodes (17): Agents personnalisés (Your agents), Agents supportés (catalogue de 34), Board (bases : navigation, sélection, rails, menu contextuel), Concepts de base (vocabulaire Symvibe), Consoles d'agents, Détails techniques repérés, Fichiers et dossiers sur le board, Formes, encre et images (dessin) (+9 more)

### Community 26 - "PARTIE 3 — Studios, compte, réglages, données"
Cohesion: 0.11
Nodes (18): target(), Compte et abonnement (docs/subscription), Crédits (docs/credits), Données et confidentialité (docs/privacy), Détails techniques repérés (studios, compte, données), Gestionnaire Skills (docs/skills), Installation (docs/install), PARTIE 3 — Studios, compte, réglages, données (+10 more)

### Community 27 - "Workspaces — Design"
Cohesion: 0.14
Nodes (14): 1. Intention et pourquoi, 2. Objectifs, 3. Non-objectifs, 4. Anti-objectifs, 5. Contraintes (code actuel), 6. Approches considérées, 7.1 Données (Rust), 7.2 Migration du board existant (+6 more)

### Community 28 - "Execution Steps"
Cohesion: 0.12
Nodes (15): 1. Initialize Convergence Context, 2. Load Artifacts (Progressive Disclosure), 3. Build the Intent Inventory, 4. Assess the Codebase and Classify Findings, 5. Assign Severity, 6. Present the In-Session Findings Summary, 7. Append Convergence Tasks (or report converged), 8. Provide Next Actions (Handoff) (+7 more)

### Community 29 - "Feature Specification: Carte Image"
Cohesion: 0.13
Nodes (15): Assumptions, Clarifications, Edge Cases, Feature Specification: Carte Image, Functional Requirements, Key Entities *(include if feature involves data)*, Measurable Outcomes, Requirements *(mandatory)* (+7 more)

### Community 30 - "Feature Specification: [FEATURE NAME]"
Cohesion: 0.15
Nodes (12): Assumptions, Edge Cases, Feature Specification: [FEATURE NAME], Functional Requirements, Key Entities *(include if feature involves data)*, Measurable Outcomes, Requirements *(mandatory)*, Success Criteria *(mandatory)* (+4 more)

### Community 31 - "PARTIE 2 — Orchestration et voix"
Cohesion: 0.15
Nodes (13): Barre de commande et son fil (docs/command-bar), Cartes orchestrateur (docs/orchestrator-cards), Commandes vocales et tapées (docs/voice-commands), Dictée (docs/dictation), Détails techniques repérés (orchestration & voix), Groupes et équipes (docs/teams), Handoffs et forwards (docs/handoffs), Loops (docs/loops) (+5 more)

### Community 32 - "speckit-plan/SKILL.md"
Cohesion: 0.18
Nodes (10): Completion Report, Done When, Key rules, Mandatory Post-Execution Hooks, Outline, Phase 0: Outline & Research, Phase 1: Design & Contracts, Phases (+2 more)

### Community 33 - "speckit-specify/SKILL.md"
Cohesion: 0.18
Nodes (10): Completion Report, Done When, For AI Generation, Mandatory Post-Execution Hooks, Outline, Pre-Execution Checks, Quick Guidelines, Section Requirements (+2 more)

### Community 34 - "speckit-tasks/SKILL.md"
Cohesion: 0.18
Nodes (10): Checklist Format (REQUIRED), Completion Report, Done When, Mandatory Post-Execution Hooks, Outline, Phase Structure, Pre-Execution Checks, Task Generation Rules (+2 more)

### Community 35 - "Principes fondamentaux"
Cohesion: 0.18
Nodes (10): 1. Cadrage avant code, 2. Brainstorming en conversation, 3. Exécution confiée à Superpowers, 4. Le plan est tasks.md, 5. La spec suit le code, Calibrage, Constitution Swarmify, Gouvernance (+2 more)

### Community 36 - "Core Principles"
Cohesion: 0.18
Nodes (10): Core Principles, Governance, [PRINCIPLE_1_NAME], [PRINCIPLE_2_NAME], [PRINCIPLE_3_NAME], [PRINCIPLE_4_NAME], [PRINCIPLE_5_NAME], [PROJECT_NAME] Constitution (+2 more)

### Community 37 - "Review Focus"
Cohesion: 0.20
Nodes (9): Global Constraints, Review Focus, Self-Review, SpecKit + Superpowers Workflow Implementation Plan, Task 1: Initialiser SpecKit pour Copilot, Task 2: Rédiger la constitution, Task 3: Documenter la boucle par feature, Task 4: Router l'agent vers la boucle (+1 more)

### Community 38 - "Implementation Plan: [FEATURE]"
Cohesion: 0.22
Nodes (8): Complexity Tracking, Constitution Check, Documentation (this feature), Implementation Plan: [FEATURE], Project Structure, Source Code (repository root), Summary, Technical Context

### Community 39 - "Symvibe_inventaire_fonctionnalites.md"
Cohesion: 0.22
Nodes (8): Détails techniques repérés (marketing & guides), Historique des versions (changelog), PARTIE 4 — Positionnement, marketing, changelog, contraintes, Positionnement & modèle économique, Prérequis & contraintes techniques, Résumé en une page, Sommaire, Symvibe — Inventaire exhaustif des fonctionnalités

### Community 40 - "PARTIE 5 — Grille de sélection pour le DAT"
Cohesion: 0.22
Nodes (9): 5.1 Cœur : terminaux et agents, 5.2 Orchestration, 5.3 Voix, 5.4 Board / canvas, 5.5 Git & web, 5.6 Studios, 5.7 Compte, licence, données, 5.8 Décisions d'architecture à trancher dans le DAT (inspirées de Symvibe) (+1 more)

### Community 41 - "Cadre de développement : SpecKit + Superpowers — Design"
Cohesion: 0.25
Nodes (7): 1. Intention et pourquoi, 2. Objectifs / non-objectifs / anti-objectifs, 3. Contraintes, 4. Approches considérées, 5. Parties du comment, telles que décidées, 6. Ce qui reste au constructeur, Cadre de développement : SpecKit + Superpowers — Design

### Community 42 - "speckit-checklist/SKILL.md"
Cohesion: 0.25
Nodes (7): Anti-Examples: What NOT To Do, Checklist Purpose: "Unit Tests for English", Example Checklist Types & Sample Items, Execution Steps, Post-Execution Checks, Pre-Execution Checks, User Input

### Community 43 - "Product"
Cohesion: 0.25
Nodes (7): Open Decisions, Operating Context, Platform, Positioning, Product, Product Purpose, Users

### Community 44 - "Fonctionnalités mises en avant (marketing)"
Cohesion: 0.25
Nodes (8): Agents & consoles, Board, Communauté, Continuité, comptes, usage, Fonctionnalités mises en avant (marketing), Orchestration, Studios, Voix

### Community 45 - "speckit-clarify/SKILL.md"
Cohesion: 0.29
Nodes (6): Completion Report, Done When, Mandatory Post-Execution Hooks, Outline, Pre-Execution Checks, User Input

### Community 46 - "speckit-implement/SKILL.md"
Cohesion: 0.29
Nodes (6): Completion Report, Done When, Mandatory Post-Execution Hooks, Outline, Pre-Execution Checks, User Input

### Community 47 - "speckit-constitution/SKILL.md"
Cohesion: 0.33
Nodes (5): Outline, Post-Execution Checks, Pre-Execution Checks, Scope Guard, User Input

### Community 48 - "Instructions pour les agents — Swarmify"
Cohesion: 0.40
Nodes (4): Comptes Git, Instructions pour les agents — Swarmify, Subagents, Workflow de développement

### Community 49 - "Boucle de développement"
Cohesion: 0.33
Nodes (5): Boucle de développement, Boucle par feature, Calibrage, Programme (grosse feature en plusieurs sessions), Règles

### Community 50 - "speckit-taskstoissues/SKILL.md"
Cohesion: 0.40
Nodes (4): Outline, Post-Execution Checks, Pre-Execution Checks, User Input

### Community 51 - "[CHECKLIST TYPE] Checklist: [FEATURE NAME]"
Cohesion: 0.40
Nodes (4): [Category 1], [Category 2], [CHECKLIST TYPE] Checklist: [FEATURE NAME], Notes

### Community 52 - "reviews.rs"
Cohesion: 0.06
Nodes (87): is_valid_name(), active_review_ids(), ACTIVE_REVIEWS, apply_outcome(), claim_startup_sweep(), close_keeps_dismissed_flag(), close_leaves_done_review_untouched(), close_marks_running_review_as_error() (+79 more)

### Community 53 - "BoardNode"
Cohesion: 0.08
Nodes (46): @tauri-apps/api, Tests automatisés, Implémentation US1, errorMessage(), readDiscoveredReview(), toReportContent(), toReview(), AgentActivityList() (+38 more)

### Community 54 - "review_dispatch.rs"
Cohesion: 0.05
Nodes (49): bare_cache_lives_under_workspace_and_never_under_user_folder(), bare_cache_path(), CACHE_LOCK, check_review_worktree(), check_worktree_errors_when_worktree_is_missing(), check_worktree_in(), check_worktree_lists_modified_tracked_file_and_ignores_untracked(), clone_bare_cache() (+41 more)

### Community 55 - "zoom.ts"
Cohesion: 0.11
Nodes (25): Task 2: Canvas and zoom controls, Implémentation de la US3, Phase 5 : User Story 3, aller à la carte d'un agent depuis le panneau (P3), Tests de la US3, R1. Mécanisme de la vue mémorisée, R2. Points de capture de la vue, R4. Action partagée et persistance, R5. Emplacement du bouton « Réorganiser » (+17 more)

### Community 56 - "github.rs"
Cohesion: 0.07
Nodes (32): classify_gh_error(), CREATE_NO_WINDOW, gh_outcome(), GH_TIMEOUT, github_detect_repo(), github_list_items(), GithubError, GithubItem (+24 more)

### Community 57 - "review_comments.rs"
Cohesion: 0.05
Nodes (23): COMMENTS_FILE, COMMENTS_VERSION, FNV_OFFSET_BASIS, FNV_PRIME, GH_OK, html_url(), hunk_new_start(), IN_FLIGHT (+15 more)

### Community 58 - "WorkspaceSwitcher.tsx"
Cohesion: 0.18
Nodes (16): Task 9: Écran d'accueil, liste des workspaces et branchement (front), 7.3 Front, zustand, App(), installDevTrigger(), Window, ChatHistory(), ChatHistoryProps (+8 more)

### Community 59 - "reviewDispatch.ts"
Cohesion: 0.11
Nodes (36): Message à l'orchestrateur, Implementation, Phase 9: Amendement — publication automatique (Clarifications du 2026-12-04), RawReport, publishReviewCommentsAuto(), checkFindings(), cleanLine(), fail() (+28 more)

### Community 60 - "groupOps.ts"
Cohesion: 0.18
Nodes (16): LayoutBlock (bloc de réorganisation), absolutePosition(), Box, containingGroup(), dropPreview(), emptyGroupSize(), fitGroup(), frameFor() (+8 more)

### Community 61 - "chat.rs"
Cohesion: 0.11
Nodes (15): chat_cancel(), chat_send(), ChatResult, ChatState, classify_failure(), copilot_args(), CREATE_NO_WINDOW, final_reply() (+7 more)

### Community 62 - "groupOps.ts"
Cohesion: 0.20
Nodes (23): Actions du store : `boardStore.ts`, Erreurs : ordre des vérifications, Module pur : `groupOps.ts`, Invariants, Phase 2 : Foundational (prérequis bloquants), Phase 5 : User Story 3 - Nommer le groupe et choisir son rôle (Priorité : P2), Phase 8 : User Story 6 - Piloter les groupes sans interface (Priorité : P2), Actions V1 (+15 more)

### Community 63 - "Implementation Plan: Panneau de gestion des agents"
Cohesion: 0.09
Nodes (19): Content Quality, Feature Readiness, Notes, Requirement Completeness, Specification Quality Checklist: Panneau de gestion des agents, Assumptions, Clarifications, Edge Cases (+11 more)

### Community 64 - "AgentCard.tsx"
Cohesion: 0.15
Nodes (27): 1. Canal vers l'orchestrateur, Phase 2: Foundational (Blocking Prerequisites), AgentCard(), screenText(), statusFromSignal(), sent(), cardIdOf(), ExitPayload (+19 more)

### Community 65 - "hooks.rs"
Cohesion: 0.08
Nodes (15): BROKEN_JSON, CLAUDE_EVENTS, CODEX_EVENTS, COPILOT_EVENTS, copilot_hooks_installed_in_file(), EXE, HOOK_MARKER, hooks_status() (+7 more)

### Community 66 - "Implementation Plan: Navigation retour et réorganisation du workspace"
Cohesion: 0.07
Nodes (26): Content Quality, Feature Readiness, Notes, Requirement Completeness, Specification Quality Checklist: Navigation retour et réorganisation du workspace, Complexity Tracking, Constitution Check, Documentation (this feature) (+18 more)

### Community 67 - "Board.tsx"
Cohesion: 0.11
Nodes (30): AddBar(), HALF_CARD, reportError(), boardState, onGroup, onImage, reorganize, nodeElements() (+22 more)

### Community 68 - "planLot"
Cohesion: 0.10
Nodes (25): Contrats partagés, Décisions validées, Décisions validées (orchestrateur), Dépendances, Features, Objectif, Points ouverts, Programme : revue de PR par une équipe d'agents (+17 more)

### Community 69 - "chatStore.ts"
Cohesion: 0.14
Nodes (28): Implémentation de US1, Phase 2 : Fondations (Blocking Prerequisites), chatCancel(), ChatResultPayload, chatSend(), loadChat(), onChatResult(), saveChat() (+20 more)

### Community 70 - "Scénarios manuels"
Cohesion: 0.08
Nodes (22): Contrat : commande `reorganize` du chat, Enregistrement, Résultat, Équivalence avec le bouton, Modèle de données : navigation retour et réorganisation, Relations avec l'existant, ReorganizeResult (résultat d'une réorganisation), SavedView (vue mémorisée) (+14 more)

### Community 71 - "write_signal"
Cohesion: 0.12
Nodes (23): CardSignal, copilot_tool_name(), invalid_card_id_writes_nothing(), is_valid_card_id(), map_copilot_event(), map_event(), non_empty_env(), now_ms() (+15 more)

### Community 72 - "groupMotion.ts"
Cohesion: 0.14
Nodes (19): R9. Compteur et sélecteurs zustand, localOffset(), playFlip(), running, snapshotAgents(), withFlip(), animateOut(), freshGroups (+11 more)

### Community 73 - "read_publications"
Cohesion: 0.22
Nodes (14): absent_comments_file_means_no_proposal_and_no_error(), comments_are_placed_checked_and_joined_with_publications(), interrupted_publication_loaded_without_flight_becomes_failed_and_stays_stored(), mark_interrupted(), publications_are_written_and_read_back(), publications_update_refuses_to_overwrite_an_unreadable_file(), PublicationsFile, read_publications() (+6 more)

### Community 74 - "Value"
Cohesion: 0.15
Nodes (21): all_commands(), backup_original(), commands_in(), copilot_hook(), event_names(), has_marked_hook(), hooks_installed_in_file(), install_codex_hooks_file() (+13 more)

### Community 75 - "workspaces.rs"
Cohesion: 0.15
Nodes (18): copy_legacy_images(), copy_legacy_images_copies_every_file(), remove_files(), create_workspace(), delete_workspace(), folder_exists(), list(), list_workspaces() (+10 more)

### Community 76 - "addAgentToGroup"
Cohesion: 0.12
Nodes (16): Assumptions, Clarifications, Edge Cases, Feature Specification: Barre de chat IA, Key Entities *(include if feature involves data)*, Measurable Outcomes, Moteur d'IA et dictée (contexte retenu), Requirements *(mandatory)* (+8 more)

### Community 77 - "useJumpToCard"
Cohesion: 0.11
Nodes (17): Dépendances, Dépendances des tâches clés, Format, Implémentation de la US2, MVP d'abord, Notes d'exécution, Opportunités de parallélisme, Ordre entre phases (+9 more)

### Community 78 - "Tasks: Briefs, dispatch et worktree isolé des reviewers"
Cohesion: 0.08
Nodes (24): Dependencies & Execution Order, Final Phase: Polish & Cross-Cutting Concerns, Format: `[ID] [P?] [Story] Description`, Implementation for User Story 1, Implementation for User Story 2, Implementation for User Story 4, Implementation Strategy, Incremental Delivery (+16 more)

### Community 79 - "reviewDispatch.test.ts"
Cohesion: 0.13
Nodes (16): awaitOrchestratorReady(), agentCards(), calls(), cardOf(), finishReviewers(), launchReviewers(), outcomes(), poll() (+8 more)

### Community 80 - "boardStore.ts"
Cohesion: 0.10
Nodes (21): Task 5: Store de board par workspace (front), R5. Nom de l'agent = titre de la carte, AGENT_NAMES, pickAgentName(), agentTitles(), createBoardStore(), createCard(), refitGroups() (+13 more)

### Community 81 - "@tauri-apps/api"
Cohesion: 0.16
Nodes (18): react-dom, vitest, BoardContext, HookOutcome, HooksReport, HooksStatus, hooksStatus(), installHooks() (+10 more)

### Community 82 - "commands.test.ts"
Cohesion: 0.13
Nodes (20): `chat_send`, R7. FR-012 : pas d'exposition au shell ni à la CLI, PendingConfirmation, register(), checkArgs(), execute(), isPlainObject(), LotAction (+12 more)

### Community 83 - "Tâches : Bandeau de supervision et états des cartes agent"
Cohesion: 0.11
Nodes (18): Exemples de parallélisme, Format : `[ID] [P?] [Story] Description`, Implémentation US1, Implémentation US2, Implémentation US3, Notes, Phase 1 : Setup, Phase 2 : Foundational (prérequis bloquants) (+10 more)

### Community 84 - "agentsPanelModel.ts"
Cohesion: 0.08
Nodes (35): 5. Comptage et cohérence avec le bandeau, R10. Contrats, R2. Ne pas réutiliser `deriveSupervision` telle quelle, R3. Partager sections et centrage avec le bandeau, R6. Libellé de preset, R7. Filtres et état local, R9. Tests, Recherche : Panneau de gestion des agents (005) (+27 more)

### Community 85 - "agentActivity.ts"
Cohesion: 0.16
Nodes (15): CardSignal, ActivityTone, AgentActivity, reviewActivities(), orchestrator, review, security, tests (+7 more)

### Community 86 - ".new"
Cohesion: 0.15
Nodes (18): CliPaths, commands_skip_cli_without_config_dir_and_write_nothing(), copilot_install_status_uninstall_round_trip(), HooksReport, install_hooks(), install_in(), install_into_existing_claude_dir_reports_ok_and_enabled(), invalid_config_reports_error_prefixed_with_cli_name() (+10 more)

### Community 87 - "Feature Specification: Groupes d'agents"
Cohesion: 0.17
Nodes (12): Assumptions, Clarifications, Contexte, Dependencies, Feature Specification: Groupes d'agents, Functional Requirements, Key Entities, Measurable Outcomes (+4 more)

### Community 88 - "workspaceLayout.ts"
Cohesion: 0.15
Nodes (19): R3. Mise en page de la réorganisation, Phase 4: User Story 2 - Réorganiser le workspace par bouton (Priority: P2), R-006 : Lien carte de rapport ↔ groupe, arrangeGroup(), columnsFor(), GROUP_MARGIN, listGroups(), membersOf() (+11 more)

### Community 89 - "Tasks: 011 Publication des commentaires GitHub"
Cohesion: 0.11
Nodes (18): Contraintes transverses (à respecter dans toutes les tâches), Format: `[ID] [P?] [Story] Description`, Implementation for User Story 2, Implementation for User Story 3, Implementation for User Story 4, Implementation for User Story 5, Implementation Strategy, Incremental Delivery (+10 more)

### Community 90 - "Recherche et décisions : Groupes d'agents"
Cohesion: 0.09
Nodes (20): Contrat : API de groupes d'agents, Invariants garantis, Usage par le chat IA, Modèle de données : Groupes d'agents, Sérialisation, Transitions, Alternatives non retenues (globalement), R10. Points d'entrée : barre d'ajout et menu radial (+12 more)

### Community 91 - "Tasks: Groupes d'agents"
Cohesion: 0.11
Nodes (19): Chemins, Dépendances entre phases, Dépendances entre tâches clés, Dépendances et ordre d'exécution, Exemple parallèle : User Story 1, Format : `[ID] [P?] [Story] Description`, Livraison incrémentale, MVP d'abord (User Story 1) (+11 more)

### Community 92 - "Tasks: Navigation retour et réorganisation du workspace"
Cohesion: 0.10
Nodes (19): Dependencies & Execution Order, Format: `[ID] [P?] [Story] Description`, Implementation Strategy, Incremental Delivery, MVP First (User Story 1 Only), Notes, Parallel Example: User Story 2, Parallel Opportunities (+11 more)

### Community 93 - "commands.ts"
Cohesion: 0.12
Nodes (11): DEFAULT_GROUP_SIZE, AddAgentsArgs, AddAgentToGroupArgs, AgentIdArgs, CardIdArgs, CLI_COUNT_ARGS, CLI_ORDER, CreateCardArgs (+3 more)

### Community 94 - "ImageFormat"
Cohesion: 0.23
Nodes (13): check_import(), decode_base64_capped(), format_from_extension(), ImageFormat, Gif, Jpeg, Png, Svg (+5 more)

### Community 95 - "memory_db"
Cohesion: 0.22
Nodes (17): create_with_legacy_adopts_board_once(), create_with_legacy_does_not_adopt_when_workspace_exists(), create_with_legacy_rolls_back_when_adoption_fails(), delete_workspace_removes_only_its_chat(), isole_le_contenu_par_workspace(), save_board_rejects_deleted_workspace(), save_chat_rejects_deleted_workspace(), write_board() (+9 more)

### Community 96 - "publish_in"
Cohesion: 0.35
Nodes (19): closed_pr_is_refused_before_any_post_and_the_proposal_stays_pending(), double_click_during_flight_is_refused_without_a_gh_call(), double_publication_is_refused_without_a_second_gh_call(), general_proposal_is_published_as_a_pr_comment_with_file_and_line_in_body(), gh_double(), known(), moved_head_only_warns_and_publishes_on_the_reviewed_commit(), proposal_id() (+11 more)

### Community 97 - "Tasks: Barre de chat IA"
Cohesion: 0.10
Nodes (20): Conventions, Dans chaque story, Dependencies & Execution Order, Format : `[ID] [P?] [Story] Description`, Implementation Strategy, Livraison incrémentale, MVP d'abord (US1), Notes (+12 more)

### Community 98 - "boardFile.ts"
Cohesion: 0.13
Nodes (18): R-001 : Emplacement du dossier de review, R-002 : Enregistrement d'un nouveau type de carte, R-003 : Persistance et recréation au démarrage, R-005 : Rendu markdown et regroupement par sévérité, R-007 : États de la review, hors `CardStatus`, R-008 : Commandes Rust, R-009 : Détection de l'échec d'un reviewer, Recherche : feature 008, carte « rapport de PR » (+10 more)

### Community 99 - "PublicationList.tsx"
Cohesion: 0.17
Nodes (12): isRetryable(), PublicationListProps, render(), view(), checkReviewTarget(), CommentsStatus, Placement, Proposal (+4 more)

### Community 100 - "Proposal"
Cohesion: 0.13
Nodes (21): CommentsStatus, Absent, Illisible, Ok, failed_proposal(), pending_ids(), Placement, General (+13 more)

### Community 101 - "Tâches : modules GitHub (issues et pull requests)"
Cohesion: 0.09
Nodes (22): Conventions de chemin, Dépendances dans une story, Dépendances entre phases, Dépendances et ordre d'exécution, Exemple de parallélisme : US1, Format : `[ID] [P?] [Story] Description`, Implémentation US1, Implémentation US2 (+14 more)

### Community 102 - "Feature Specification: Modules GitHub Issues et Pull Requests"
Cohesion: 0.13
Nodes (15): Assumptions, Clarifications, Edge Cases, Feature Specification: Modules GitHub Issues et Pull Requests, Functional Requirements, Key Entities *(include if feature involves data)*, Measurable Outcomes, Requirements *(mandatory)* (+7 more)

### Community 103 - "react"
Cohesion: 0.15
Nodes (23): react, @xyflow/react, R8. Interactions dans un nœud React Flow, Implémentation de la US1, useBoardStore(), CardFrame(), ImageCard(), KanbanCard() (+15 more)

### Community 104 - "workspaceStore.ts"
Cohesion: 0.10
Nodes (30): Global Constraints, Notes d'exécution, Review Focus, Task 10: Vérification de bout en bout et documentation, Task 1: Registre des workspaces (Rust), Task 2: Contenu par workspace et migration du board existant (Rust), Task 3: Images par workspace (Rust), Task 4: Commandes workspaces et permissions (Rust) (+22 more)

### Community 105 - "validatePlan"
Cohesion: 0.20
Nodes (13): loadReviewers(), CLIS, isRecord(), PlanReviewer, PlanValidation, refuse(), accepted(), addReviewer() (+5 more)

### Community 106 - "parseReply.ts"
Cohesion: 0.33
Nodes (8): findObjectEnd(), isRecord(), lastJsonObject(), PARSE_ERROR, ParsedAction, parseReply(), ParseReplyResult, tryParseObject()

### Community 107 - "Feature Specification: Bandeau de supervision et états des cartes agent"
Cohesion: 0.14
Nodes (14): Assumptions, Clarifications, Edge Cases, Feature Specification: Bandeau de supervision et états des cartes agent, Functional Requirements, Key Entities *(include if feature involves data)*, Measurable Outcomes, Requirements *(mandatory)* (+6 more)

### Community 108 - "Feature Specification: Correction des constats de review et merge automatique"
Cohesion: 0.10
Nodes (19): Assumptions, Clarifications, Dependencies, Edge Cases, Feature Specification: Correction des constats de review et merge automatique, Functional Requirements, Glossaire, Key Entities *(include if feature involves data)* (+11 more)

### Community 109 - "AgentsPanelCard.test.tsx"
Cohesion: 0.16
Nodes (7): clickFilter(), filterButton(), isPressed(), jumpToCard, panel, render(), unmounts

### Community 110 - "persistence.ts"
Cohesion: 0.17
Nodes (17): Task 7: Persistance par workspace (front), Phase 8: Convergence, addReportCards(), poll(), DiscoveredReview, dismissedReviewIds, listReviews(), loadWorkspaceNodes() (+9 more)

### Community 111 - "Chat"
Cohesion: 0.15
Nodes (13): Ce qui n'est pas exposé, Chat, `chat_cancel`, Contract: commandes Tauri de la barre de chat, `dictation_model_install`, `dictation_start`, `dictation_stop`, Dictée (+5 more)

### Community 112 - "Research: Barre de chat IA"
Cohesion: 0.15
Nodes (13): R10 — Contexte envoyé à Copilot, R1 — Moteur : Copilot CLI en mode non interactif, R2 — Format de réponse structuré, R3 — Latence, R4 — Dictée : whisper.cpp via un binding Rust, R5 — Capture audio : côté Rust, pas dans la WebView, R6 — Modèle Whisper : présence et téléchargement, R7 — Déclencheur de dictée et conflit clavier (+5 more)

### Community 113 - "Scénarios de validation"
Cohesion: 0.22
Nodes (9): S1. Ajout du panneau (FR-001), S2. Sections par groupe (FR-003, FR-004), S3. Lignes d'agent (FR-005), S4. Filtres et compteurs (FR-006, FR-007, SC-004), S5. Temps réel (FR-009, SC-002), S6. Clic pour centrer (FR-010, SC-005), S7. Hooks désactivés (FR-008), S8. Interaction dans la carte (cas limite technique) (+1 more)

### Community 114 - "Scénarios"
Cohesion: 0.15
Nodes (13): 1. Liste des issues (US1), 2. Liste des PR (US2), 3. Saisie manuelle (FR-005), 4. Unicité (US3), 5. Filtre et actualisation (US4), 6. Changement de repo (FR-018), 7. Persistance (FR-016, FR-017), 8. Erreurs (FR-015, SC-005) (+5 more)

### Community 116 - "copilotPrompt.ts"
Cohesion: 0.33
Nodes (7): argsText(), buildPrompt(), projectSnapshot(), PromptCommand, commands, snapshot, ArgSpec

### Community 117 - "Scénarios manuels"
Cohesion: 0.17
Nodes (12): Critères de sortie, Guide de validation : bandeau de supervision et états, Prérequis, S1. Bandeau et compteurs (US1), S2. Attente de décision (US1, FR-007), S3. Clic dans le bandeau (US2) — retiré, S4. États (US3), S5. Désinstallation et JSON invalide (hook-config) (+4 more)

### Community 118 - "Recherche : modules GitHub Issues et Pull requests"
Cohesion: 0.17
Nodes (12): Points ouverts pour l'implémentation, R10. Dépendance au design workspaces, R1. Accès à GitHub : sous-processus `gh`, R2. Liste et tri : `--json`, `--limit 30`, `--search "sort:updated-desc"`, R3. Les issues n'incluent pas les PR, R4. Détection du repo depuis le remote, R5. Classification des erreurs `gh`, R6. Rechargement automatique : timer côté front (+4 more)

### Community 119 - "Research : 011 Publication des commentaires GitHub"
Cohesion: 0.17
Nodes (12): Questions ouvertes, R10 — Limite de taille, R11 — Validation de `commentaires.json`, R1 — Endpoint du commentaire inline, R2 — Commentaire général (hors diff), R3 — Transmission du corps à `gh`, R4 — Vérifier qu'une ligne est dans le diff, R6 — Où stocker les états de publication (+4 more)

### Community 120 - "Feature Specification: Publication automatique des commentaires GitHub"
Cohesion: 0.17
Nodes (12): Assumptions, Clarifications, Dependencies, Feature Specification: Publication automatique des commentaires GitHub, Functional Requirements, Glossaire, Key Entities, Measurable Outcomes (+4 more)

### Community 121 - "Implementation Plan: Panneau de gestion des agents"
Cohesion: 0.25
Nodes (8): Complexity Tracking, Constitution Check, Documentation (this feature), Implementation Plan: Panneau de gestion des agents, Project Structure, Source Code (repository root), Summary, Technical Context

### Community 122 - "read_json"
Cohesion: 0.35
Nodes (12): backup_is_created_once_and_never_overwritten(), hooks_installed_in_file_reports_state(), install_hooks_file(), install_is_idempotent(), install_keeps_third_party_hook_entries(), install_registers_required_events(), invalid_json_writes_nothing(), read_json() (+4 more)

### Community 123 - "CommentsFile"
Cohesion: 0.19
Nodes (13): check_comment(), check_comment_refuses_unknown_or_missing_reviewer(), CheckedComment, comments_view(), CommentsFile, Absent, Readable, Unreadable (+5 more)

### Community 124 - "Implementation Plan: Groupes d'agents"
Cohesion: 0.18
Nodes (9): Complexity Tracking, Constitution Check, Documentation (this feature), Documentation à mettre à jour (exigence de la spec), Implementation Plan: Groupes d'agents, Project Structure, Source Code (repository root), Summary (+1 more)

### Community 125 - "is_valid_name"
Cohesion: 0.24
Nodes (9): check_review_target(), check_target_in(), Claim, Current, Started, pr_ref(), ReviewTarget, target_check_refuses_forks_and_flags_a_moved_head() (+1 more)

### Community 126 - "Data Model: Barre de chat IA"
Cohesion: 0.17
Nodes (12): ActionCall, ActionResult, BoardSnapshot (envoyé à Copilot), ChatMessage, ChatRequest, CommandDefinition, Data Model: Barre de chat IA, DictationSession (transitoire, backend) (+4 more)

### Community 127 - "Contrats : hooks, signaux et bandeau"
Cohesion: 0.18
Nodes (11): 1. Config CLI (écriture par Swarmify), 2. Binaire de hook (entrée du CLI), 3. Commande de lecture des signaux, 4. Lancement d'un PTY, 5. Bandeau (UI), 6. Carte agent (UI), Commandes Tauri, Contrats : hooks, signaux et bandeau (+3 more)

### Community 128 - "Recherche Phase 0 : bandeau de supervision et états"
Cohesion: 0.15
Nodes (13): 1. API de hooks des CLI, 2. Mapping des événements vers l'état de la carte, 3. Canal entre le hook et l'application, 4. Binaire du hook, 5. Identification de la carte, 6. Définition de « actif » et « arrière-plan », 7. Écarts entre la spec et le code (à corriger dans la spec), 8. Persistance et reset (+5 more)

### Community 129 - "Modèle de données : 009 Briefs et dispatch"
Cohesion: 0.07
Nodes (24): Ce que Swarmify n'envoie pas, Contrat : messages envoyés à l'orchestrateur, Message 1 : demande de plan, Message 2 : demande de rapport, Message 3 : refus de plan, Contrat : `plan.json`, Forme, Plan unique (+16 more)

### Community 130 - "Quickstart : valider la publication des commentaires (011)"
Cohesion: 0.18
Nodes (11): Critères de sortie, Prérequis, Quickstart : valider la publication des commentaires (011), Étape 1 : préparer un `commentaires.json` de test, Étape 2 : publication automatique unique, Étape 3 : pas de double publication, Étape 4 : redémarrage, Étape 5 : refus avant appel GitHub (+3 more)

### Community 131 - "ChatBar.tsx"
Cohesion: 0.20
Nodes (13): R4. Temps réel par abonnement au store, Contexte requis, Source Code (repository root), R6. Commande du chat, Board(), ConfirmDialog(), ConfirmDialogProps, trapTab() (+5 more)

### Community 132 - "Modèle de données : Panneau de gestion des agents (005)"
Cohesion: 0.15
Nodes (10): 1. Carte « panneau » (persistée), 2. Ligne d'agent (dérivée, non persistée), 3. Section (dérivée), 4. Filtre (état local), 6. Transitions d'état, Modèle de données : Panneau de gestion des agents (005), Guide de validation rapide : Panneau de gestion des agents (005), Lancer l'application (+2 more)

### Community 133 - "Implementation Plan: Modules GitHub (issues et pull requests)"
Cohesion: 0.20
Nodes (10): Complexity Tracking, Constitution Check, Documentation (this feature), Implementation Plan: Modules GitHub (issues et pull requests), Points ouverts, Project Structure, Source Code (repository root), Summary (+2 more)

### Community 134 - "Recherche : 009 Briefs et dispatch"
Cohesion: 0.20
Nodes (10): 10. Vérification lecture seule, 2. Désignation de l'orchestrateur, 3. Lecture du plan, 5. Action `add_reviewer` et `ChatContext`, 6. Worktree isolé, 7. Fin d'un reviewer, 9. Clore une review, Questions ouvertes (+2 more)

### Community 135 - "PublicationList"
Cohesion: 0.36
Nodes (9): Implementation for User Story 1, Phase 3: User Story 1 - Valider puis publier un commentaire inline (Priority: P1) 🎯 MVP, PublicationList(), begin(), end(), publish(), reloadView(), publishReviewComment() (+1 more)

### Community 136 - "parseBoard"
Cohesion: 0.23
Nodes (11): Contrat : format du board (JSON exporté), Exemple de nœud image, Export, Import, Version, Implémentation US3, Phase 5 : User Story 3 - Un seul module de chaque type par workspace (Priorité : P2), Tests US3 (écrire d'abord) (+3 more)

### Community 137 - "Specification Quality Checklist: Groupes d'agents"
Cohesion: 0.22
Nodes (5): Content Quality, Feature Readiness, Notes, Requirement Completeness, Specification Quality Checklist: Groupes d'agents

### Community 138 - "Review Focus"
Cohesion: 0.22
Nodes (6): Canvas foundation Implementation Plan, Global Constraints, Review Focus, Task 1: Pure zoom formatter, Task 3: Tauri shell cleanup, Task 4: Verification

### Community 139 - "3. Scénarios manuels"
Cohesion: 0.22
Nodes (9): 3. Scénarios manuels, S1. Créer un groupe et y placer des agents (US1), S2. Compteur d'agents actifs (US2), S3. Nom et rôle (US3), S4. Adaptation du cadre (US4), S5. Supprimer un groupe (US5), S6. Clavier (FR-018), S7. Persistance et export (FR-014, SC-004) (+1 more)

### Community 140 - "RadialMenu.tsx"
Cohesion: 0.26
Nodes (7): radialOffsets(), RadialItem, RadialMenu(), RadialMenuProps, Ring(), RingProps, items

### Community 141 - "Contrat : commandes Tauri de 009"
Cohesion: 0.22
Nodes (8): `check_review_worktree`, `close_review`, Contrat : commandes Tauri de 009, `prepare_review_worktree`, `read_review_plan`, `record_review_outcome`, `review_files_exist`, Verrou

### Community 142 - "Tasks : Carte « rapport de PR » (feature 008)"
Cohesion: 0.11
Nodes (18): Dépendances, Dépendances entre tâches clés, Format : `[ID] [P?] [Story] Description`, Implémentation US2, Implémentation US3, Livraison incrémentale, MVP d'abord (US1 seule), Notes (+10 more)

### Community 143 - "Specification Quality Checklist: Publication des commentaires GitHub validés"
Cohesion: 0.25
Nodes (5): Content Quality, Feature Readiness, Notes, Requirement Completeness, Specification Quality Checklist: Publication des commentaires GitHub validés

### Community 144 - "Implementation Plan: 011 Publication des commentaires GitHub"
Cohesion: 0.22
Nodes (9): Complexity Tracking, Constitution Check, Documentation (this feature), Implementation Plan: 011 Publication des commentaires GitHub, Project Structure, Source Code (repository root), Source Code (repository root), Summary (+1 more)

### Community 145 - "useReorganizeWorkspace"
Cohesion: 0.17
Nodes (16): nodeElement(), cancelReorganizeMotion(), Move, movedBounds(), planMoves(), playMoves(), prefersReducedMotion(), Rect (+8 more)

### Community 146 - "Feature Specification: Carte « rapport de PR » en sortie du groupe reviewers"
Cohesion: 0.14
Nodes (14): Assumptions, Clarifications, Edge Cases, Feature Specification: Carte « rapport de PR » en sortie du groupe reviewers, Functional Requirements, Key Entities, Measurable Outcomes, Requirements *(mandatory)* (+6 more)

### Community 147 - "Implementation Plan: Carte Image"
Cohesion: 0.25
Nodes (8): Complexity Tracking, Constitution Check, Documentation (this feature), Implementation Plan: Carte Image, Project Structure, Source Code (repository root), Summary, Technical Context

### Community 148 - "Swarmify (Windows) — Design"
Cohesion: 0.22
Nodes (9): 1. Intention et pourquoi, 2. Objectifs / non-objectifs / anti-objectifs, 3. Contraintes, 4. Approches considérées, 5. Architecture retenue (choix de l'agent, à corriger si besoin), 6. Étapes incrémentales (chacune testable), 6bis. Décisions prises pendant le brainstorm, 7. Points laissés au constructeur (mes décisions, à corriger) (+1 more)

### Community 150 - "Quickstart: validation de la barre de chat IA"
Cohesion: 0.25
Nodes (8): Commandes de vérification, Confidentialité, Jeu de 20 demandes (SC-001), Passe interface, Prérequis, Quickstart: validation de la barre de chat IA, Scénarios de validation manuelle, Spikes à exécuter avant les tâches qui en dépendent

### Community 151 - "Modèle de données : bandeau de supervision et états"
Cohesion: 0.25
Nodes (8): `CardData` (ajout), Entités persistées, Modèle de données : bandeau de supervision et états, Règles de validation, Signal de hook (fichier, non persisté dans le board), Transitions d'état, Vue dérivée : bandeau, État transitoire (store, non persisté)

### Community 152 - "Implementation Plan: Bandeau de supervision et états des cartes agent"
Cohesion: 0.25
Nodes (8): Complexity Tracking, Constitution Check, Documentation (this feature), Implementation Plan: Bandeau de supervision et états des cartes agent, Project Structure, Source Code (repository root), Summary, Technical Context

### Community 153 - "Feature Specification: Briefs et dispatch des reviewers de PR"
Cohesion: 0.11
Nodes (17): Content Quality, Feature Readiness, Notes, Requirement Completeness, Specification Quality Checklist: Briefs et dispatch des reviewers de PR, Assumptions, Clarifications, Edge Cases (+9 more)

### Community 154 - "Contrat : commandes Tauri de la publication (011)"
Cohesion: 0.25
Nodes (7): `check_review_target`, Contrat : commandes Tauri de la publication (011), `publish_review_comment`, `read_review_comments`, `reject_review_comment`, Réessai, Types partagés

### Community 155 - "useBoardApi"
Cohesion: 0.10
Nodes (27): lucide-react, AgentRow, CardSignalState, useBoardApi(), ROLE_LABELS, GroupComposer(), GroupComposerProps, PresetMeta (+19 more)

### Community 156 - "Components"
Cohesion: 0.29
Nodes (7): Barre de commande, Cadre de groupe, Carte terminal (agent), Components, Dialogue de confirmation, Menu radial (clic droit sur le canvas), Petits éléments

### Community 157 - "User Scenarios & Testing *(mandatory)*"
Cohesion: 0.25
Nodes (8): Edge Cases, User Scenarios & Testing *(mandatory)*, User Story 1 - Regrouper des agents dans un cadre (Priority: P1), User Story 2 - Lire l'état du groupe d'un coup d'œil (Priority: P1), User Story 3 - Nommer le groupe et choisir son rôle (Priority: P2), User Story 4 - Adapter le cadre aux agents (Priority: P2), User Story 5 - Supprimer un groupe sans toucher à ses agents (Priority: P2), User Story 6 - Piloter les groupes sans interface (Priority: P2)

### Community 158 - "Contrat : commandes Tauri de la carte Image"
Cohesion: 0.29
Nodes (7): Contrat : commandes Tauri de la carte Image, `copy_image_file(file: string, dest_path: string) -> void`, `images_dir() -> string`, `purge_unused_images(referenced: string[]) -> number`, `save_image_bytes(format: string, data_base64: string) -> ImageImport`, `save_sanitized_svg(file: string, contents: string) -> void`, Types

### Community 159 - "launch.ts"
Cohesion: 0.31
Nodes (7): agentCommand(), buildLaunch(), copilotScopeFlags(), LaunchSpec, OrchestratorScope, ShellKind, base

### Community 160 - "Implementation Plan: Carte « rapport de PR » (feature 008)"
Cohesion: 0.25
Nodes (8): Complexity Tracking, Constitution Check, Documentation (this feature), Implementation Plan: Carte « rapport de PR » (feature 008), Project Structure, Source Code (repository root), Summary, Technical Context

### Community 162 - "007-github-issues-prs/plan.md"
Cohesion: 0.30
Nodes (5): Classification des erreurs (R5), Contrat : commandes Tauri des modules GitHub, `github_detect_repo(folder: string) -> RepoRef | null`, `github_list_items(kind: "issues" | "pulls", owner: string, repo: string, state: "open" | "closed" | "all") -> GithubItem[]`, Types

### Community 163 - "Guide de validation : feature 008"
Cohesion: 0.25
Nodes (8): Guide de validation : feature 008, Prérequis, Scénario 1 : rapport terminé (US1), Scénario 2 : progression (US2), Scénario 3 : échec et interruption (US2, edge cases), Scénario 4 : rapport absent ou mal formé (FR-010, SC-004), Scénario 5 : fermeture et suppression, Scénario 6 : lecture seule (FR-009)

### Community 164 - "ReviewRecord"
Cohesion: 0.18
Nodes (12): 8. Écritures de `review.json`, `commentaires.json` (écrit par l'orchestrateur), Modèle de données : 011 Publication des commentaires GitHub, Proposition de commentaire (vue calculée), `publications.json` (écrit par Swarmify uniquement), Relations, `review.json` : champ ajouté, États (FR-006) (+4 more)

### Community 165 - "User Scenarios & Testing *(mandatory)*"
Cohesion: 0.29
Nodes (7): Edge Cases, User Scenarios & Testing *(mandatory)*, User Story 1 - Publier automatiquement un commentaire inline (Priority: P1), User Story 2 - Publication sans validation humaine (Priority: P1), User Story 3 - Propositions invalides signalées sans bloquer les autres (Priority: P2), User Story 4 - Échec, reprise et absence de doublon (Priority: P2), User Story 5 - Garde-fous de la PR (Priority: P2)

### Community 166 - "GithubErrorKind"
Cohesion: 0.29
Nodes (7): GithubErrorKind, GhMissing, NotConnected, Offline, RateLimited, RepoNotFound, Unknown

### Community 167 - "ProposalState"
Cohesion: 0.29
Nodes (7): ProposalState, Failed, InFlight, Pending, Published, Rejected, PublicationEntry

### Community 168 - "Specification Quality Checklist: Carte Image"
Cohesion: 0.33
Nodes (5): Content Quality, Feature Readiness, Notes, Requirement Completeness, Specification Quality Checklist: Carte Image

### Community 169 - "Guide de validation : carte Image"
Cohesion: 0.33
Nodes (6): Commandes, Contrats, Guide de validation : carte Image, Prérequis, Résultats attendus des tests automatisés, Scénarios manuels

### Community 170 - "Specification Quality Checklist: Barre de chat IA"
Cohesion: 0.33
Nodes (5): Content Quality, Feature Readiness, Notes, Requirement Completeness, Specification Quality Checklist: Barre de chat IA

### Community 171 - "Contract: registre d'actions et réponse du moteur"
Cohesion: 0.33
Nodes (6): Ajouter une capacité, Confirmation, Contract: registre d'actions et réponse du moteur, Forme de la réponse attendue, Interface d'une commande, Ordre et arrêt

### Community 172 - "Specification Quality Checklist: Bandeau de supervision et états des cartes agent"
Cohesion: 0.33
Nodes (5): Content Quality, Feature Readiness, Notes, Requirement Completeness, Specification Quality Checklist: Bandeau de supervision et états des cartes agent

### Community 173 - "Specification Quality Checklist: Modules GitHub Issues et Pull Requests"
Cohesion: 0.33
Nodes (5): Content Quality, Feature Readiness, Notes, Requirement Completeness, Specification Quality Checklist: Modules GitHub Issues et Pull Requests

### Community 174 - "Guide de validation : Groupes d'agents"
Cohesion: 0.29
Nodes (5): 1. Tests automatisés, 2. Vérification de type et build, 4. Passe impeccable, Guide de validation : Groupes d'agents, Prérequis

### Community 176 - "Modèle de données : feature 008"
Cohesion: 0.33
Nodes (6): Constat et niveau (en mémoire), Modèle de données : feature 008, Rapport (sur disque), Relations, Review (sur disque), Transitions d'état

### Community 177 - "Contrat : `commentaires.json`"
Cohesion: 0.33
Nodes (3): Contrat : `commentaires.json`, Format, Validation

### Community 178 - "Implementation Plan: Barre de chat IA"
Cohesion: 0.22
Nodes (9): Complexity Tracking, Constitution Check, Documentation (this feature), Implementation Plan: Barre de chat IA, Project Structure, Source Code (repository root), Source Code (repository root), Summary (+1 more)

### Community 179 - "Specification Quality Checklist: Correction des constats de review et merge automatique"
Cohesion: 0.33
Nodes (5): Content Quality, Feature Readiness, Notes, Requirement Completeness, Specification Quality Checklist: Correction des constats de review et merge automatique

### Community 180 - "Modèle de données : modules GitHub"
Cohesion: 0.40
Nodes (5): Erreur de chargement (non stockée), Module GitHub (carte du board), Modèle de données : modules GitHub, Transitions d'état du rechargement, Élément de liste (non stocké)

### Community 181 - "Dépendances"
Cohesion: 0.50
Nodes (4): Dépendances, Dépendances entre tâches clés, Ordre d'exécution recommandé, Ordre entre phases

### Community 183 - "Dependencies & Execution Order"
Cohesion: 0.40
Nodes (5): Dependances explicites (todo_deps), Dependencies & Execution Order, Parallel Opportunities, Phase Dependencies, Story Dependencies

### Community 188 - "Specification Quality Checklist: Carte « rapport de PR » en sortie du groupe reviewers"
Cohesion: 0.33
Nodes (5): Content Quality, Feature Readiness, Notes, Requirement Completeness, Specification Quality Checklist: Carte « rapport de PR » en sortie du groupe reviewers

### Community 189 - "Contrat : dossier de review"
Cohesion: 0.33
Nodes (6): Commandes Tauri exposées à la carte, Contrat : dossier de review, Emplacement, rapport.md, review.json, Écriture atomique (producteur)

### Community 193 - "Parallélisme"
Cohesion: 0.50
Nodes (4): Deux pistes indépendantes, Exemple parallèle, US1, Parallélisme, Parallélisme par phase

## Knowledge Gaps
- **39 isolated node(s):** `General`, `Inline`, `Absent`, `Started`, `swarmify` (+34 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 1406 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **9 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `CardData` connect `types.ts` to `AgentCard.tsx`, `react`, `Tâches : Bandeau de supervision et états des cartes agent`, `Modèle de données : modules GitHub`, `agentActivity.ts`, `Modèle de données : bandeau de supervision et états`, `groupOps.ts`?**
  _High betweenness centrality (0.034) - this node is a cross-community bridge._
- **Are the 2 inferred relationships involving `BoardNode` (e.g. with `Task 7: Persistance par workspace (front)` and `Relations avec l'existant`) actually correct?**
  _`BoardNode` has 2 INFERRED edges - model-reasoned connections that need verification._
- **What connects `General`, `Inline`, `Absent` to the rest of the system?**
  _39 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.05052790346907994 - nodes in this community are weakly interconnected._
- **Why does `ReviewRecord` connect `ReviewRecord` to `AgentCard.tsx`, `types.ts`, `persistence.ts`, `BoardNode`, `reviewDispatch.ts`?**
  _High betweenness centrality (0.034) - this node is a cross-community bridge._
- **Are the 3 inferred relationships involving `BoardCanvas()` (e.g. with `Task 9: Écran d'accueil, liste des workspaces et branchement (front)` and `SavedView (vue mémorisée)`) actually correct?**
  _`BoardCanvas()` has 3 INFERRED edges - model-reasoned connections that need verification._
- **Should `pty.rs` be split into smaller, more focused modules?**
  _Cohesion score 0.07439024390243902 - nodes in this community are weakly interconnected._