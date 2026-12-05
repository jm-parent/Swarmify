# Graph Report - Swarmify  (2026-11-27)

## Corpus Check
- 98 files · ~81,215 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 23 file(s) not represented in the graph (top: .toml 15, (none) 5, .icns 1)

## Summary
- 944 nodes · 1415 edges · 52 communities (48 shown, 4 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 64 edges (avg confidence: 0.91)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `a8c3e13d`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- package.json
- persistence.ts
- pty.rs
- AgentCard.tsx
- steps
- persistence.rs
- common.ps1
- ci.yml
- Board.tsx
- compilerOptions
- tauri.conf.json
- compilerOptions
- default.json
- scripts
- swarmify
- images.rs
- Contrat : commandes Tauri de la carte Image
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

## God Nodes (most connected - your core abstractions)
1. `useBoardStore` - 21 edges
2. `PARTIE 1 — Board, consoles, agents, Git, web tiles` - 17 edges
3. `PARTIE 3 — Studios, compte, réglages, données` - 17 edges
4. `importImageAsset()` - 16 edges
5. `compilerOptions` - 16 edges
6. `@xyflow/react` - 15 edges
7. `react` - 15 edges
8. `BoardCanvas()` - 15 edges
9. `errorMessage()` - 14 edges
10. `Tasks: Carte Image` - 14 edges

## Surprising Connections (you probably didn't know these)
- `7.3 Front` --references--> `Board()`  [INFERRED]
  docs/superpowers/specs/2026-11-27-workspaces-design.md → src/canvas/Board.tsx
- `Validation (parseBoard)` --references--> `parseBoard()`  [INFERRED]
  specs/001-image-card/data-model.md → src/canvas/boardFile.ts
- `Implémentation pour User Story 4` --references--> `CardFrame()`  [INFERRED]
  specs/001-image-card/tasks.md → src/canvas/cards/CardFrame.tsx
- `Relations` --references--> `ImageAsset`  [INFERRED]
  specs/001-image-card/data-model.md → src/canvas/types.ts
- `Task 1: Pure zoom formatter` --references--> `formatZoom()`  [INFERRED]
  docs/superpowers/plans/2026-11-24-canvas-foundation.md → src/canvas/zoom.ts

## Import Cycles
- None detected.

## Communities (52 total, 4 thin omitted)

### Community 0 - "package.json"
Cohesion: 0.05
Nodes (50): dependencies, dompurify@^3.5.0, @lobehub/icons@^6.20.0, lucide-react@^1.80.0, react@^19.1.0, react-dom@^19.1.0, react-markdown@^10.1.0, @tauri-apps/api@^2 (+42 more)

### Community 1 - "persistence.ts"
Cohesion: 0.09
Nodes (34): Task 2: Canvas and zoom controls, Contrat : format du board (JSON exporté), Exemple de nœud image, Export, Import, Version, R10 - Annulation, R1 - Drop depuis l'Explorateur Windows (+26 more)

### Community 2 - "pty.rs"
Cohesion: 0.06
Nodes (17): TempDir, CliStatus, conpty_lit_la_sortie_du_shell(), CREATE_NO_WINDOW, detect_clis(), err(), ExitEvent, FLUSH_INTERVAL (+9 more)

### Community 3 - "AgentCard.tsx"
Cohesion: 0.07
Nodes (54): react, @xyflow/react, Carte Image (nœud du board), Entités, ImageAsset (ajouté à `CardData`), Phase 2: Foundational (Prérequis bloquants), BOARD_FILE_VERSION, CARD_STATUSES (+46 more)

### Community 4 - "steps"
Cohesion: 0.06
Nodes (30): args, inputs, integration, spec, default, prompt, type, any (+22 more)

### Community 5 - "persistence.rs"
Cohesion: 0.12
Nodes (9): Db, enregistre_puis_recharge_le_board(), init(), load(), load_board(), open_db(), save(), save_board() (+1 more)

### Community 6 - "common.ps1"
Cohesion: 0.17
Nodes (17): Find-SpecifyRoot(), Format-SpecKitCommand(), Get-CurrentBranch(), Get-FeaturePathsEnv(), Get-InvokeSeparator(), Get-NormalizedPriority(), Get-Python3Command(), Get-RepoRoot() (+9 more)

### Community 7 - "ci.yml"
Cohesion: 0.09
Nodes (24): name, runs-on, steps, concurrency, cancel-in-progress, group, name, runs-on (+16 more)

### Community 8 - "Board.tsx"
Cohesion: 0.07
Nodes (58): dompurify, @tauri-apps/api, @tauri-apps/plugin-dialog, vitest, Implémentation pour User Story 1, Implémentation pour User Story 3, Phase 5: User Story 3 - Visualiser fidèlement chaque format (Priority: P2), Phase Dependencies (+50 more)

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
Cohesion: 0.06
Nodes (40): app_images_dir(), BMP, check_import(), check_size(), check_svg_contents(), COPY_ERROR, copy_image_file(), decode_base64_capped() (+32 more)

### Community 19 - "Contrat : commandes Tauri de la carte Image"
Cohesion: 0.06
Nodes (31): Content Quality, Feature Readiness, Notes, Requirement Completeness, Specification Quality Checklist: Carte Image, Contrat : commandes Tauri de la carte Image, `copy_image_file(file: string, dest_path: string) -> void`, `images_dir() -> string` (+23 more)

### Community 20 - "Swarmify"
Cohesion: 0.07
Nodes (25): Canvas foundation Implementation Plan, Global Constraints, Review Focus, Task 1: Pure zoom formatter, Task 3: Tauri shell cleanup, Task 4: Verification, 1. Intention et pourquoi, 2. Objectifs / non-objectifs / anti-objectifs (+17 more)

### Community 21 - "Tasks: [FEATURE NAME]"
Cohesion: 0.07
Nodes (26): Dependencies & Execution Order, Format: `[ID] [P?] [Story] Description`, Implementation for User Story 1, Implementation for User Story 2, Implementation for User Story 3, Implementation Strategy, Incremental Delivery, MVP First (User Story 1 Only) (+18 more)

### Community 22 - "speckit-analyze/SKILL.md"
Cohesion: 0.08
Nodes (25): 1. Initialize Analysis Context, 2. Load Artifacts (Progressive Disclosure), 3. Build Semantic Models, 4. Detection Passes (Token-Efficient Analysis), 5. Severity Assignment, 6. Produce Compact Analysis Report, 7. Provide Next Actions, 8. Offer Remediation (+17 more)

### Community 23 - "DESIGN.md — Swarmify"
Cohesion: 0.09
Nodes (22): Accents, Barre de commande, Cadre de groupe, Carte terminal (agent), Ce qui n'est pas défini, Chips « néon » [hors V1], Colors, Components (+14 more)

### Community 24 - "Tasks: Carte Image"
Cohesion: 0.11
Nodes (19): Dependencies & Execution Order, Format: `[ID] [P?] [Story] Description`, Implementation Strategy, Implémentation pour User Story 4, Incremental Delivery, MVP First (User Story 1 Only), Notes, Parallel Example: Foundational (+11 more)

### Community 25 - "PARTIE 1 — Board, consoles, agents, Git, web tiles"
Cohesion: 0.12
Nodes (17): Agents personnalisés (Your agents), Agents supportés (catalogue de 34), Board (bases : navigation, sélection, rails, menu contextuel), Concepts de base (vocabulaire Symvibe), Consoles d'agents, Détails techniques repérés, Fichiers et dossiers sur le board, Formes, encre et images (dessin) (+9 more)

### Community 26 - "PARTIE 3 — Studios, compte, réglages, données"
Cohesion: 0.12
Nodes (17): Compte et abonnement (docs/subscription), Crédits (docs/credits), Données et confidentialité (docs/privacy), Détails techniques repérés (studios, compte, données), Gestionnaire Skills (docs/skills), Installation (docs/install), PARTIE 3 — Studios, compte, réglages, données, Premier lancement (docs/first-launch) (+9 more)

### Community 27 - "Workspaces — Design"
Cohesion: 0.12
Nodes (15): 1. Intention et pourquoi, 2. Objectifs, 3. Non-objectifs, 4. Anti-objectifs, 5. Contraintes (code actuel), 6. Approches considérées, 7.1 Données (Rust), 7.2 Migration du board existant (+7 more)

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
Cohesion: 0.40
Nodes (4): Boucle de développement, Boucle par feature, Calibrage, Règles

### Community 50 - "speckit-taskstoissues/SKILL.md"
Cohesion: 0.40
Nodes (4): Outline, Post-Execution Checks, Pre-Execution Checks, User Input

### Community 51 - "[CHECKLIST TYPE] Checklist: [FEATURE NAME]"
Cohesion: 0.40
Nodes (4): [Category 1], [Category 2], [CHECKLIST TYPE] Checklist: [FEATURE NAME], Notes

## Knowledge Gaps
- **6 isolated node(s):** `swarmify`, `Png`, `Jpeg`, `Gif`, `Webp` (+1 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 522 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Tasks: Carte Image` connect `Tasks: Carte Image` to `AgentCard.tsx`, `Board.tsx`, `Contrat : commandes Tauri de la carte Image`?**
  _High betweenness centrality (0.025) - this node is a cross-community bridge._
- **Are the 4 inferred relationships involving `importImageAsset()` (e.g. with `Implémentation pour User Story 1` and `Implémentation pour User Story 2`) actually correct?**
  _`importImageAsset()` has 4 INFERRED edges - model-reasoned connections that need verification._
- **What connects `swarmify`, `Png`, `Jpeg` to the rest of the system?**
  _6 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.050072568940493466 - nodes in this community are weakly interconnected._
- **Why does `Task 2: Canvas and zoom controls` connect `persistence.ts` to `Board.tsx`, `Swarmify`?**
  _High betweenness centrality (0.019) - this node is a cross-community bridge._
- **Should `persistence.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.09103840682788052 - nodes in this community are weakly interconnected._
- **Why does `Review Focus` connect `Swarmify` to `persistence.ts`?**
  _High betweenness centrality (0.019) - this node is a cross-community bridge._