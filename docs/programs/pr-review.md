# Programme : revue de PR par une équipe d'agents

**Statut global** : 008 implémentée (en validation manuelle), 009 à 011 à spécifier
**Branche de travail** : `agents/pr-review-orchestrator-feature`

## Objectif

Une équipe d'agents revoit une pull request :

- un agent **orchestrateur** est posé dans un groupe ;
- l'utilisateur glisse une PR sur l'orchestrateur ;
- l'orchestrateur écrit les briefs, crée les reviewers dans le groupe, dispatche le travail et tient la mémoire de l'équipe ;
- en sortie du groupe reviewers, un module **rapport de PR** apparaît quand la review est terminée.

## Décisions validées

| Sujet | Décision |
|---|---|
| Reviewers | Cartes agent visibles dans le groupe, pas des sous-agents internes. |
| Création | L'orchestrateur crée les reviewers à la volée, via une action validée par le pipeline de lot existant (`planLot` / `runLot`). |
| Plafond | 4 reviewers maximum par review, appliqué par Swarmify et non seulement par le prompt. |
| Confirmation | Pas de confirmation utilisateur avant création des reviewers. |
| Cartes reviewers | Conservées sur le canvas après la review, pour la traçabilité. |
| Mémoire d'équipe | Un fichier markdown par review. |
| Rapport | Local dans Swarmify, plus commentaires GitHub. |
| Commentaires GitHub | Inline, publiés automatiquement à la fin de la review, sans validation humaine. Les rejets et échecs restent visibles dans le rapport. Exception à la lecture seule de la spec 007 (FR-014), écrite dans la spec 011. |

## Contrats partagés

**Dossier de review** `reviews/<reviewId>/` (emplacement fixé en 008, R-001 : sous le dossier de données de l'espace de travail, hors du worktree) :

- `plan.json` : lot d'actions émis par l'orchestrateur ;
- `briefs/<personId>.md` : brief de chaque personne (orchestrateur, architecte, reviewer, dev) ;
- `findings/<personId>.md` : résultats de chaque reviewer ;
- `status/<personId>.md` : ligne de statut écrite par l'agent (015), conservée quand la carte est retirée ;
- `logs/<personId>.log` : sortie brute du CLI, plafonnée (015). Ce dossier est celui du workspace (`workspaces/<workspaceId>/logs/`), pas celui de la revue. Le fichier est supprimé avec la personne seulement si aucune carte restante ne porte ce `personId` ;
- `memory.md` : mémoire d'équipe ;
- `rapport.md` : rapport final, lu par la carte `pr-report`.

**Identifiant de personne** : `<personId>` est l'identifiant ASCII stable d'une personne (015). Le nom affiché (ex. « Léo 2 ») peut contenir des accents et des espaces, il n'est jamais utilisé dans un chemin, car `is_valid_id` (`src-tauri/src/reviews.rs`) n'accepte que les caractères ASCII alphanumériques, `-` et `_`.

**Action `add_reviewer`** : groupe cible, titre, CLI, chemin du brief. Elle passe par le pipeline de lot. Le `startCommand` de la carte pointe vers son brief.

**Statut d'un reviewer** : `idle` (hook) et présence de `findings/<reviewer>.md`. Une review est terminée quand tous ses reviewers sont dans cet état.

**Worktree** : un seul worktree par review, détaché à `headRefOid` de la PR, créé depuis un cache bare géré par l'application (jamais dans le dépôt de l'utilisateur), partagé par les reviewers en lecture seule. Un seul agent lance build et tests à la fois.

## Features

| ID | Feature | Dépend de | Statut |
|---|---|---|---|
| 008 | Carte « rapport de PR » en sortie du groupe reviewers | — | implémentée sur `agents/pr-review-orchestrator-feature` (`specs/008-pr-report-card/`), validation manuelle à faire (quickstart, T035) |
| 009 | Briefs et dispatch des reviewers (action, worktree, lecture seule, plafond) | 002, 007, 008 | spécifiée (`specs/009-review-dispatch/`), implémentation sur `agents/pr-review-orchestrator-009` |
| 010 | Lien PR ↔ groupe : glisser une PR sur l'orchestrateur, mémoire d'équipe | 007, 009 | à spécifier |
| 011 | Publication automatique des commentaires GitHub | 008, 010 | [specs/011-publication-commentaires-github/](../../specs/011-publication-commentaires-github/) |
| 012 | Correction des constats et merge automatique (équipe de dev, contrôle, alertes) | 008, 009, 011 | spécifiée et clarifiée (`specs/012-correction-merge-pr/`), implémentée et validée (scénarios de `quickstart.md` joués, T055), mergée sur `main` via PR #21 |
| 013 | Dashboard animé des actions PR Review/Dev (en cours, terminées, détail) ; remplace les cartes « rapport de PR » et « avancement » | 012 | spécifiée, planifiée et implémentée (`specs/013-dashboard-actions/`), tâches T001–T044 |
| 014 | Archivage humain des corrections depuis le dashboard (déplacement vers un dossier d'archive, réglage du dossier dans les paramètres) | 013 | spécifiée, clarifiée, planifiée, implémentation en cours (`specs/014-archive-corrections/`), tâches T001–T028 |
| 015 | Recrutement des personnes : noms par workspace, réutilisation des agents libres entre cycles, journal CLI par personne, menu radial et modale de brief | 009, 012 | spécifiée, clarifiée, planifiée (`specs/015-agent-recruitment-roster/`), tâches à générer |

Ordre d'implémentation : 008, puis 009, 010, 011, 012, 013, 014, 015. Les features 008 et 009 peuvent être spécifiées en parallèle, mais la spec 009 doit lire le contrat de dossier de review défini ici.

## Zones de code touchées

| Feature | Zones |
|---|---|
| 008 | `src/canvas/types.ts`, nouveau rendu de carte, registre des types de carte |
| 009 | `src/chat/commands.ts`, `src/chat/executor.ts`, `src/canvas/boardStore.ts`, `src-tauri/src/pty.rs`, `src-tauri/src/hooks.rs`, création de worktree |
| 010 | `src/canvas/boardStore.ts`, `src/canvas/groupOps.ts`, glisser-déposer du canvas |
| 011 | `src-tauri/src/github.rs`, `specs/007-github-issues-prs/spec.md` (FR-014) |
| 015 | `src/canvas/agentNames.ts`, `src/canvas/types.ts`, `src/canvas/reviews/`, `src/chat/commands.ts`, `src-tauri/src/review_correction.rs`, `src-tauri/src/pty.rs`, nouveau `src-tauri/src/agent_log.rs` |

**Chevauchement** : `boardStore.ts` est touché par 009, 010 et 015. Ne pas démarrer leur implémentation en parallèle. `pty.rs` est touché par 009 et 015.

## Points ouverts

## Décisions validées (orchestrateur)

- CLI de l'orchestrateur : Copilot.
- Émission des actions : fichier `plan.json` écrit dans le dossier de review, lu et validé par Swarmify, puis exécuté via `planLot` / `runLot`. Pas de parsing de la sortie terminal.
- Reviewer en échec : carte en erreur, review terminée avec un rapport partiel (cohérent avec 008).
- Lecture seule : contrôle `git status` par Swarmify en fin de chaque reviewer, avec signalement dans le rapport. Pas de dépendance à la configuration du CLI.

## Dépendances

- Spec 007 : code fusionné dans `main` (PR #14). Le fichier `specs/007-github-issues-prs/spec.md` affiche encore `Status: Draft`, à corriger séparément.
