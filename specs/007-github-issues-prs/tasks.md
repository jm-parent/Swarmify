# Tâches : modules GitHub (issues et pull requests)

**Input** : Documents de conception dans `specs/007-github-issues-prs/`

**Prérequis** : [plan.md](./plan.md) (obligatoire), [spec.md](./spec.md) (obligatoire, user stories), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/tauri-commands.md](./contracts/tauri-commands.md), [quickstart.md](./quickstart.md)

**Tests** : inclus. Le plan liste les tests à ajouter (section Testing). Chaque tâche de test est écrite et vue échouer avant la tâche d'implémentation qu'elle couvre.

**Organisation** : tâches groupées par user story (US1 à US4), chacune testable seule.

## Format : `[ID] [P?] [Story] Description`

- **[P]** : parallélisable (fichiers différents, pas de dépendance non terminée)
- **[Story]** : user story concernée (US1 à US4), absent en Setup, Foundational et Polish
- Chemins exacts dans chaque description

## Conventions de chemin

- Backend : `src-tauri/src/github.rs` (nouveau), `src-tauri/src/lib.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`
- Front : `src/canvas/` (board, store, fichier, menus) et `src/canvas/github/` (nouveau)

---

## Phase 1 : Setup

**Objectif** : état de départ sain avant toute modification.

- [ ] T001 Lancer la baseline : `npm test` à la racine et `cargo test` dans `src-tauri/`. Les deux doivent passer avant modification (`package.json`, `src-tauri/Cargo.toml`).
- [ ] T002 Créer `src-tauri/src/github.rs` (module vide pour l'instant) et déclarer `mod github;` dans `src-tauri/src/lib.rs`, à côté de `mod images;`. Le crate doit compiler.

---

## Phase 2 : Foundational (prérequis bloquants)

**Objectif** : types partagés et lanceur `gh`, utilisés par toutes les stories. Aucune story ne démarre avant la fin de cette phase.

- [ ] T003 [P] Dans `src/canvas/types.ts` : ajouter `"issues" | "pulls"` à `CardType` ; `GithubKind = "issues" | "pulls"` ; `GithubStateFilter = "open" | "closed" | "all"` ; `GithubRepo = { owner: string; repo: string }` ; `GithubModuleData = { repo: GithubRepo | null; state: GithubStateFilter }` ; et `github?: GithubModuleData` dans `CardData`. Contraintes de [data-model.md](./data-model.md) : `state` défaut `"open"`, valeurs `open`, `closed`, `all` ; `repo` est `null` ou un objet dont `owner` et `repo` sont des chaînes non vides.
- [ ] T004 [P] Dans `src-tauri/src/github.rs` : définir `RepoRef { owner, repo }`, `GithubItem { number, title, state, author, updated_at, url }` et `GithubError { kind, message }`. Les structs utilisent `#[serde(rename_all = "camelCase")]` (donc `updatedAt`). `GithubErrorKind` utilise `#[serde(rename_all = "snake_case")]` et couvre `not_connected`, `gh_missing`, `repo_not_found`, `offline`, `rate_limited`, `unknown` (data-model.md, contracts/tauri-commands.md).
- [ ] T005 Dans `src-tauri/src/github.rs` : écrire d'abord le test cargo de validation (owner, repo, kind, state, cas valides et invalides), le voir échouer, puis implémenter la fonction de validation. `owner` et `repo` ne contiennent que `[A-Za-z0-9._-]` et ne sont pas vides ; `kind` est `issues` ou `pulls` ; `state` est `open`, `closed` ou `all`. Un paramètre invalide renvoie `GithubError` de kind `unknown`, sans lancer `gh` (contracts/tauri-commands.md, section validation).
- [ ] T006 Dans `src-tauri/src/github.rs` : fonction `run_gh(args)` qui lance `gh` avec un délai de 15 s (boucle `try_wait` puis `kill`) et `CREATE_NO_WINDOW` (`0x08000000`) sur Windows via `CommandExt::creation_flags`. Une erreur de spawn `NotFound` renvoie `gh_missing`. Aucun token n'est lu ni passé (research R1, R8 ; FR-011).
- [ ] T007 [P] Dans `src/canvas/boardFile.ts` : écrire d'abord le test de validation (`state` hors {open, closed, all} et `repo` vide rejetés) dans `src/canvas/boardFile.test.ts`, le voir échouer, puis ajouter `"issues"` et `"pulls"` à `CARD_TYPES`, et valider `data.github` quand le type est `issues` ou `pulls` (`state` dans {open, closed, all} ; `repo` null ou `{owner, repo}` non vides). Une erreur renvoie `Fichier de board invalide.`, comme les autres validations (data-model.md, section Validation). Dépend de T003.

**Checkpoint** : types partagés, lanceur `gh` et validation de board en place. Les stories peuvent démarrer.

---

## Phase 3 : User Story 1 - Consulter les issues du repo du workspace (Priorité : P1) 🎯 MVP

**Objectif** : ajouter un module Issues, afficher ses issues ouvertes, ouvrir une issue au clic, saisir owner/repo si le dossier n'a pas de remote GitHub, et changer le repo depuis le module.

**Test indépendant** : dans un workspace relié à `jm-parent/Swarmify`, ajouter un module Issues, vérifier la liste ouverte, cliquer sur une ligne, puis tester la saisie manuelle dans un dossier sans remote (quickstart.md, scénarios 1, 3 et 8).

### Tests US1 (écrire d'abord, les voir échouer)

- [ ] T008 [US1] Dans `src-tauri/src/github.rs`, module `#[cfg(test)]` : tests de `parse_github_remote` avec https, https avec `.git`, `git@github.com:owner/repo.git`, et un remote non GitHub (`https://gitlab.com/...`) qui renvoie `None`. Dépend de T002.
- [ ] T009 [US1] Dans `src-tauri/src/github.rs` : tests de parsing JSON de `gh issue list` (`author` objet avec `login`, `updatedAt`, `url`) et de `classify_gh_error`. Chaînes capturées : `HTTP 401: Bad credentials` → `not_connected` ; `Could not resolve to a Repository` → `repo_not_found` ; `API rate limit exceeded` → `rate_limited` ; `error connecting to api.github.com` → `offline` ; autre → `unknown` avec la première ligne de stderr (research R5). Test : une chaîne inconnue donne `unknown` sans casser la liste.
- [ ] T010 [P] [US1] Créer `src/canvas/github/githubList.test.ts` : `errorMessage(error)` renvoie le message français de chaque kind, selon le tableau de contracts/tauri-commands.md (« Connecte-toi à GitHub… », « Repo introuvable… », « Quota GitHub atteint… », « GitHub est injoignable… », etc.).
- [ ] T011 [P] [US1] Dans `src/canvas/boardFile.test.ts` : aller-retour `serializeBoard` puis `parseBoard` avec un nœud `issues` dont `repo` est défini, un autre avec `repo: null`. Un `state` hors {open, closed, all} est rejeté. Ajouter un aller-retour avec `state: "closed"` et une position conservée. L'import passe par `parseBoard` (`src/canvas/persistence.ts`), donc ce test couvre aussi l'import. Dépend de T007.

### Implémentation US1

- [ ] T012 [US1] Dans `src-tauri/src/github.rs` : `parse_github_remote(url) -> Option<RepoRef>` (regex https et ssh, `.git` optionnel) et commande `github_detect_repo(folder)` qui lance `git -C <folder> remote get-url origin` et renvoie `None` si le dossier n'est pas un dépôt, n'a pas de `origin`, ou pointe vers un autre hôte. Ne lance jamais `gh` (contracts, section `github_detect_repo`). Dépend de T008.
- [ ] T013 [US1] Dans `src-tauri/src/github.rs` : `list_args(kind, owner, repo, state)` (issues → `issue list`, pulls → `pr list`, avec `-R owner/repo --state <state> --search "sort:updated-desc" --limit 30 --json number,title,state,author,updatedAt,url`), `parse_items` (accepte `author` objet ou chaîne, et renvoie le login), `classify_gh_error`, et commande `github_list_items(kind, owner, repo, state)` qui valide (T005), lance `run_gh` (T006), parse et classe. Dépend de T009 et T006.
- [ ] T014 [US1] Enregistrer les commandes : `github::github_detect_repo` et `github::github_list_items` dans `generate_handler!` de `src-tauri/src/lib.rs` ; les deux noms dans `tauri_build::AppManifest::commands` de `src-tauri/build.rs` ; `allow-github-detect-repo` et `allow-github-list-items` dans `src-tauri/capabilities/default.json`. Dépend de T012 et T013.
- [ ] T015 [P] [US1] Créer `src/canvas/github/githubApi.ts` : wrappers `detectGithubRepo(folder)` et `listGithubItems(kind, repo, state)` via `invoke`, avec les types de `src/canvas/types.ts`. Aucune logique de refresh ici.
- [ ] T016 [P] [US1] Créer `src/canvas/github/githubList.ts` : fonction pure `errorMessage(error: GithubError): string` (messages de T010). Le fichier servira aussi à la logique de filtre et de refresh de US4.
- [ ] T017 [P] [US1] Dans `src/canvas/boardStore.ts` : `addGithubCard(kind, repo: GithubRepo | null)` crée un nœud de type `issues` ou `pulls`, titre « Issues » ou « Pull requests », `data.github = { repo, state: "open" }`, sur le modèle de `addCard` (ligne 84). Ajouter `setGithubRepo(id, repo)` qui ne change que `repo`, en conservant `state` et la position (FR-018). Écrire d'abord le test de `setGithubRepo` dans `src/canvas/boardStore.test.ts`. Dépend de T003 et T007.
- [ ] T018 [US1] Créer `src/canvas/github/GithubListCard.tsx` : composant unique avec la prop `kind`, sur `CardFrame` comme les autres cartes (`src/canvas/cards/CardFrame.tsx`). États : chargement, liste, vide (« Aucune issue » / « Aucune pull request »), erreur (via `errorMessage`). Chaque ligne affiche numéro, titre, état, auteur et date ; un clic ouvre l'URL avec `openUrl` de `@tauri-apps/plugin-opener` (comme `src/canvas/cards/AgentCard.tsx`). Si `repo` est null, le composant affiche un formulaire owner/repo, validé avant appel à `setGithubRepo`. Un bouton permet de changer le repo (FR-018). Le repo n'est jamais recalculé à partir du dossier après création. Dépend de T015, T016, T017.
- [ ] T019 [US1] Dans `src/canvas/Board.tsx` : enregistrer `issues` dans `nodeTypes` (ligne ~38) avec `GithubListCard kind="issues"`. Ajouter l'entrée « Issues » au menu d'ajout (lignes ~192 à 196) : appeler `detectGithubRepo` sur `Workspace.folder` du workspace actif, puis `addGithubCard("issues", repo)` (repo null si non détecté). Dépend de T018.
- [ ] T020 [P] [US1] Dans `src/canvas/AddBar.tsx` (`add(type: CardType)`, ligne ~18) : même entrée « Issues » que T019. Dépend de T018.

**Checkpoint US1** : les tests T008 à T011 passent. Un module Issues affiche la liste, s'ouvre au clic, demande owner/repo sans remote, et gère les erreurs sans bloquer le board.

---

## Phase 4 : User Story 2 - Consulter les pull requests du repo du workspace (Priorité : P1)

**Objectif** : ajouter un module Pull requests dans le même workspace, qui réutilise le composant et le repo, sans mélanger les listes.

**Test indépendant** : dans un workspace avec un module Issues, ajouter un module Pull requests et vérifier que seules les PR s'affichent, puis qu'un clic ouvre la PR (quickstart.md, scénario 2).

### Tests US2 (écrire d'abord)

- [ ] T021 [US2] Dans `src-tauri/src/github.rs` : test de `list_args(pulls, …)` qui produit `pr list` (et non `issue list`) avec les mêmes options de tri et de `--json`. Test de `parse_items` sur une PR `state: "MERGED"` et `author` objet. Dépend de T013.
- [ ] T022 [US2] Dans `src/canvas/boardStore.test.ts` : `addGithubCard("pulls", repo)` crée un nœud de type `pulls` avec le titre « Pull requests » et `data.github.state === "open"`. Dépend de T017.

### Implémentation US2

- [ ] T023 [US2] Dans `src/canvas/Board.tsx` : enregistrer `pulls` dans `nodeTypes` avec `GithubListCard kind="pulls"`, et ajouter l'entrée « Pull requests » au menu d'ajout. Dépend de T019.
- [ ] T024 [US2] Dans `src/canvas/AddBar.tsx` : entrée « Pull requests » (même flux que T019). Dépend de T020.

**Checkpoint US2** : les tests T021 et T022 passent. Un workspace peut avoir un module Issues et un module Pull requests, qui utilisent le même repo (US2, scénario 3).

---

## Phase 5 : User Story 3 - Un seul module de chaque type par workspace (Priorité : P2)

**Objectif** : refuser un second module du même type dans un board, avec un message, et permettre un nouvel ajout après suppression.

**Test indépendant** : avec un module Issues présent, tenter d'en ajouter un second (refusé), ajouter un module PR (accepté), supprimer l'Issues et en ajouter un nouveau (accepté) (quickstart.md, scénario 4).

### Tests US3 (écrire d'abord)

- [ ] T025 [US3] Dans `src/canvas/boardStore.test.ts` : `addGithubCard("issues", …)` renvoie `null` si un nœud `issues` existe déjà ; l'autre type reste ajoutable ; après suppression du nœud, un nouvel ajout réussit. Dépend de T022.
- [ ] T026 [P] [US3] Dans `src/canvas/boardFile.test.ts` : avec deux nœuds `issues` (ou deux `pulls`), `parseBoard` garde le premier, écarte le second et renvoie un avertissement, sans lever d'erreur (data-model.md, section Validation). Dépend de T011.

### Implémentation US3

- [ ] T027 [US3] Dans `src/canvas/boardStore.ts` : `addGithubCard` renvoie `null` si un nœud du même type existe (FR-002, FR-003). Dépend de T025.
- [ ] T028 [US3] Dans `src/canvas/boardFile.ts` : `parseBoard` garde le premier nœud de chaque type `issues` / `pulls` et écarte les doublons. Une fonction dédiée (par ex. `dedupeGithubModules`) renvoie les nœuds écartés, appelée depuis `loadWorkspaceNodes` (`src/canvas/persistence.ts`) pour afficher un avertissement sans bloquer le chargement. Dépend de T026 et T007.
- [ ] T029 [US3] Dans `src/canvas/Board.tsx` : l'entrée du menu est désactivée avec le libellé « déjà présent » si le type existe. Si `addGithubCard` renvoie `null`, afficher un message et ne rien créer. Dépend de T023.
- [ ] T030 [US3] Dans `src/canvas/AddBar.tsx` : même comportement que T029. Dépend de T024.

**Checkpoint US3** : les tests T025 et T026 passent. Un second module du même type est refusé dans les deux menus et au chargement d'un fichier.

---

## Phase 6 : User Story 4 - Filtrer par état et actualiser (Priorité : P2)

**Objectif** : filtre ouverts, fermés, tous ; actualisation manuelle ; rechargement automatique toutes les 5 minutes, suspendu sur quota.

**Test indépendant** : passer le filtre à « fermés », fermer une issue sur GitHub, actualiser et vérifier qu'elle passe de « ouverts » à « fermés » ; laisser le module 5 minutes et vérifier le rechargement (quickstart.md, scénarios 5 et 9).

### Tests US4 (écrire d'abord)

- [ ] T031 [US4] Dans `src/canvas/github/githubList.test.ts` : libellés et valeurs des filtres (« ouverts » → `open`, « fermés » → `closed`, « tous » → `all`) ; décision de refresh : le timer continue après une erreur générique, il est suspendu sur `rate_limited`, et redémarre à l'actualisation manuelle ; une réponse dont l'identifiant de requête n'est pas le dernier est ignorée (research R6, FR-013, edge case de réponse obsolète).

### Implémentation US4

- [ ] T032 [US4] Dans `src/canvas/github/githubList.ts` : `FILTER_OPTIONS`, `nextRefreshState(state, event)` (pure, sans timer), et `isStale(requestId, latestId)`. Dépend de T016 et T031.
- [ ] T033 [P] [US4] Dans `src/canvas/boardStore.ts` : `setGithubState(id, state)` change `data.github.state` et conserve `repo` et la position. Dépend de T017.
- [ ] T034 [US4] Dans `src/canvas/github/GithubListCard.tsx` : sélecteur de filtre (qui appelle `setGithubState` et recharge), bouton d'actualisation manuelle (FR-012), `setInterval` de 5 minutes (300000 ms) piloté par `nextRefreshState` (FR-013), réponses obsolètes ignorées avec `isStale`, et conservation du défilement et du filtre pendant un rechargement automatique (edge case de la spec). Dépend de T018, T032, T033.

**Checkpoint US4** : les tests T031 passent. Le filtre change la liste, l'actualisation manuelle fonctionne, et le timer suit la règle de suspension.

---

## Phase 7 : Polish et transversal

**Objectif** : confirmer les motifs `gh` restés à confirmer, valider la feature de bout en bout et faire la passe de design.

- [ ] T035 Confirmer les motifs `gh` « à confirmer » (research R5) avec les vraies sorties de `gh` si c'est possible (quota ou hors ligne). Non bloquant : le repli `unknown` couvre une chaîne différente. Si une chaîne diffère, mettre à jour `classify_gh_error` et ses tests dans `src-tauri/src/github.rs`, puis `specs/007-github-issues-prs/contracts/tauri-commands.md` et research R5.
- [ ] T036 [P] Mettre à jour `specs/007-github-issues-prs/spec.md` : vérifier que l'hypothèse sur les workspaces reflète leur état livré (corrigé pendant l'analyse, à relire seulement).
- [ ] T037 [P] Passe `impeccable` sur `src/canvas/github/GithubListCard.tsx`, les entrées de menu de `src/canvas/AddBar.tsx` et `src/canvas/Board.tsx`, avant la revue de code (AGENTS.md, workflow de développement).
- [ ] T038 Lancer `npm test` et `cargo test` dans `src-tauri/`, puis la vérification de types (voir les scripts de `package.json`). Tout doit passer.
- [ ] T039 Valider à la main les scénarios de [quickstart.md](./quickstart.md) qui ne sont pas couverts aux checkpoints : persistance et restauration (scénario 7), changement de repo (scénario 6), erreurs (scénario 8). Noter les écarts dans `spec.md` (la spec suit le code).

---

## Dépendances et ordre d'exécution

### Dépendances entre phases

- **Setup (Phase 1)** : aucune dépendance.
- **Foundational (Phase 2)** : dépend de Setup, bloque toutes les stories.
- **US1 (Phase 3)** : dépend de Foundational. C'est le MVP.
- **US2 (Phase 4)** : dépend de US1 (composant `GithubListCard`, menus, commandes).
- **US3 (Phase 5)** : dépend de US1 et US2 (règle d'unicité sur les deux types).
- **US4 (Phase 6)** : dépend de US1 (composant et store). Peut se faire en parallèle de US3 si les fichiers ne se chevauchent pas, mais `Board.tsx` et `AddBar.tsx` sont partagés, donc l'ordre P2 est conseillé.
- **Polish (Phase 7)** : dépend des stories souhaitées.

### Dépendances dans une story

- Tests avant implémentation.
- Types et validation avant le store.
- Store avant le composant, composant avant les menus.

### Vagues d'exécution (parallélisme)

Une **vague** regroupe les tâches dont les prérequis sont terminés. Dans une vague, chaque **lane** est un subagent (`claude-haiku-5.5`) qui modifie seulement ses fichiers. Deux lanes d'une même vague ne partagent aucun fichier. Les tâches d'une lane s'exécutent dans l'ordre listé, tests avant implémentation.

Fichiers réservés à une seule lane (jamais deux lanes en même temps) :
- Lane Rust : `src-tauri/src/github.rs`, `lib.rs`, `build.rs`, `capabilities/default.json`
- Lane Types/données : `src/canvas/types.ts` (T003), `boardFile.ts`, `boardFile.test.ts`, `persistence.ts`
- Lane Store : `boardStore.ts`, `boardStore.test.ts`
- Lane API : `src/canvas/github/githubApi.ts`, `githubList.ts`, `githubList.test.ts`
- Lane Board : `Board.tsx` ; Lane AddBar : `AddBar.tsx`

| Vague | Lane | Tâches | Prérequis |
|-------|------|--------|-----------|
| V0 | séquentiel | T001, T002 | aucun |
| V1 | Rust | T004, T005, T006 | T002 |
| V1 | Types/données | T003, T007 | aucun |
| V2 | Rust | T008, T009, T012, T013, T014 | T004, T006 |
| V2 | Types/données | T011 | T007 |
| V2 | Store | T017 | T003, T007 |
| V2 | API | T010, T016, T015 | T003 |
| V3 | Front | T018 | T015, T016, T017 |
| V4 | Board ‖ AddBar | T019 ‖ T020 | T018 |
| V5 | Rust ‖ Store ‖ Board ‖ AddBar | T021 ‖ T022 ‖ T023 ‖ T024 | T013 ; T017 ; T019 ; T020 |
| V6 | Store | T025, T027 | T022 |
| V6 | Types/données | T026, T028 | T011, T007 |
| V6 | Board ‖ AddBar | T029 ‖ T030 | T023 ; T024 |
| V7 | API | T031, T032 | T016 |
| V7 | Store | T033 | T027 (même fichier) |
| V8 | Front | T034 | T018, T032, T033 |
| V9 | Polish | T035 ‖ T036 | T013 ; aucun |
| V10 | séquentiel | T037 | tous les fichiers UI (T019, T020, T023, T024, T029, T030, T034) |
| V11 | séquentiel | T038, puis T039 | tout |

Comment lancer une vague :
- Entre lanes : `dispatching-parallel-agents`, un subagent par lane, `claude-haiku-5.5`.
- Dans une lane : `subagent-driven-development` (implémenteur puis revue après chaque tâche), ou `executing-plans` si la lane est courte.
- Tests : `npm test` et `cargo test` une seule fois à la fin de chaque vague, pas par agent. Le verrou de build cargo sérialise de toute façon.
- Pas de worktree git : les fichiers sont disjoints dans une vague. Si une lane doit toucher un fichier réservé à une autre, la vague est découpée en deux.
- Le pilote relit `git status` et les fichiers touchés par chaque lane avant de lancer la vague suivante.

---

## Exemple de parallélisme : US1

```text
# Tests (Rust et Vitest, fichiers différents) :
T008 tests parse_github_remote   -> src-tauri/src/github.rs
T010 tests errorMessage          -> src/canvas/github/githubList.test.ts
T011 tests aller-retour board    -> src/canvas/boardFile.test.ts

# Wrappers et logique pure, en parallèle :
T015 githubApi.ts  -> src/canvas/github/githubApi.ts
T016 githubList.ts -> src/canvas/github/githubList.ts
```

---

## Stratégie d'implémentation

### MVP (User Story 1)

1. Phase 1 : Setup.
2. Phase 2 : Foundational.
3. Phase 3 : US1.
4. **Arrêt et validation** : scénarios 1, 3 et 8 du quickstart.

### Livraison incrémentale

1. Setup + Foundational : socle prêt.
2. US1 : Issues fonctionnel, validé.
3. US2 : Pull requests, validé.
4. US3 : unicité, validée.
5. US4 : filtre et actualisation, validés.
6. Polish : `impeccable`, validation complète, puis revue de code et PR.

---

## Notes

- `[P]` : fichiers différents de toute autre tâche de la même vague. Les tâches d'une même lane restent séquentielles même si elles portent `[P]`. La section « Vagues d'exécution » fait foi pour l'ordre et les lanes.
- `[Story]` relie chaque tâche à sa user story pour la traçabilité.
- Le front n'appelle jamais `gh` directement : tout passe par les commandes Rust de `github.rs`.
- Lecture seule : aucune commande d'écriture sur GitHub (FR-014).
- Ne pas exécuter `/speckit-implement` : l'exécution passe par Superpowers (`subagent-driven-development` ou `executing-plans`) sur ce fichier, avec `claude-haiku-5.5` pour les subagents.
