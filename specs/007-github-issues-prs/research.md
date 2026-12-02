# Recherche : modules GitHub Issues et Pull requests

**Date** : 2026-12-01 | **Plan** : [plan.md](./plan.md) | **Spec** : [spec.md](./spec.md)

Chaque décision indique ce qui a été vérifié sur la machine, et ce qui reste à confirmer pendant l'implémentation.

## R1. Accès à GitHub : sous-processus `gh`

**Decision** : Rust lance `gh` en sous-processus (`gh issue list`, `gh pr list`, avec `--json`). Le front ne voit jamais de token.

**Rationale** : FR-011 interdit de demander, afficher ou stocker un token. `gh` réutilise la session déjà ouverte (`gh auth status` : github.com, compte `jm-parent`, trousseau). Le code Rust fait déjà la même chose avec `where.exe` et `cmd.exe` (`src-tauri/src/pty.rs`, `detect_clis`).

**Alternatives considered** :
- Appel HTTP à l'API GitHub avec un token : rejeté, FR-011 interdit le token.
- `gh api` brut : rejeté, il faudrait re-mapper les champs que `--json` fournit déjà.

## R2. Liste et tri : `--json`, `--limit 30`, `--search "sort:updated-desc"`

**Decision** : `gh issue list -R owner/repo --state <open|closed|all> --search "sort:updated-desc" --limit 30 --json number,title,state,author,updatedAt,url`, et `gh pr list` avec les mêmes options.

**Vérifié** :
- `gh issue list -R cli/cli --state closed --search "sort:updated-desc"` renvoie des dates décroissantes.
- `gh pr list -R cli/cli --state all --search "sort:updated-desc"` fonctionne. Résultat : numéros 15198, 10492, 15193, avec états CLOSED et OPEN mélangés, donc le filtre `all` n'est pas écrasé par la recherche.
- `gh pr list --json` renvoie `author` en objet (`login`, `name`, `is_bot`, `id`). Le front n'utilise que `login`.
- Sans `--search`, `gh` trie par date de création, pas de mise à jour (FR-008 non tenu). Le tri explicite est donc obligatoire.

**Alternatives considered** :
- Seulement `--limit` : rejeté, mauvais ordre (FR-008).
- Pagination : rejetée, hors V1 (hypothèse de la spec : 30 éléments).

## R3. Les issues n'incluent pas les PR

**Decision** : aucun filtre côté Swarmify pour exclure les PR de la liste Issues.

**Vérifié** : `gh issue list --state all --limit 100` ne renvoie aucune URL `/pull/` sur `jm-parent/Swarmify`. GitHub sépare bien les deux listes.

## R4. Détection du repo depuis le remote

**Decision** : `git -C <dossier> remote get-url origin`, puis lecture par regex :
- `https://github.com/<owner>/<repo>(.git)?`
- `git@github.com:<owner>/<repo>(.git)?`

Toute autre URL (autre hôte, pas de `origin`) donne `None`, et l'utilisateur saisit owner/repo (FR-004, FR-005).

**Vérifié** : `git remote -v` dans ce repo renvoie `origin https://github.com/jm-parent/Swarmify.git`.

**Alternatives considered** :
- Lire `.git/config` directement : rejeté, les worktrees et les formats de config rendent le parsing fragile. `git` gère ça.
- `gh repo view` : rejeté, il exige le réseau pour une info déjà locale.

## R5. Classification des erreurs `gh`

**Decision** : `gh` renvoie exit code 1 et un message sur stderr. Rust classe le message dans un `kind` (voir [contracts/tauri-commands.md](./contracts/tauri-commands.md)).

| Motif sur stderr | kind | Statut |
|---|---|---|
| `Bad credentials` ou `gh auth login` | `not_connected` | **Vérifié** : `GH_TOKEN` factice renvoie `HTTP 401: Bad credentials`, exit 1 |
| `Could not resolve to a Repository` | `repo_not_found` | **Vérifié** (repo inexistant, exit 1) |
| `API rate limit exceeded` | `rate_limited` | **À confirmer** (pas testable sans consommer le quota) |
| `error connecting to api.github.com` | `offline` | **À confirmer** (test hors ligne à faire à la main) |
| exécutable `gh` introuvable (erreur de spawn `NotFound`) | `gh_missing` | Logique Rust, testable |
| autre | `unknown` | message brut affiché |

**Rationale** : le message exact est la seule info fiable. Les codes de sortie de `gh` ne distinguent pas les cas. Les motifs « à confirmer » seront vérifiés pendant l'implémentation, avec un test unitaire sur les chaînes capturées. Si une chaîne diffère, le cas tombe dans `unknown` sans casser l'affichage.

## R6. Rechargement automatique : timer côté front

**Decision** : un hook React par carte. `setInterval` de 5 minutes. Ce timer est suspendu quand `kind === "rate_limited"`, et redémarre à l'actualisation manuelle (FR-013). Les réponses obsolètes (changement de filtre ou de repo pendant un chargement) sont ignorées par un identifiant de requête.

**Alternatives considered** :
- Timer en Rust : rejeté, l'état des cartes vit déjà dans le store front. Le timer en Rust compliquerait la suspension et l'annulation.

## R7. Ouverture de la page GitHub

**Decision** : `openUrl` de `@tauri-apps/plugin-opener`, comme `openPath` dans `src/canvas/cards/AgentCard.tsx`.

**Vérifié** : le jeu de permissions `default` du plugin (`tauri-plugin-opener`, `permissions/default.toml`) inclut `allow-open-url` et `allow-default-urls`, donc `https://` est autorisé sans modifier `capabilities/default.json` pour l'ouverture.

## R8. Processus `gh` : délai et fenêtre

**Decision** : délai de 15 secondes côté Rust (boucle `try_wait` avec `sleep`, puis `kill`), sans nouvelle dépendance. Sur Windows, `CommandExt::creation_flags(0x08000000)` (`CREATE_NO_WINDOW`) pour éviter qu'une console ne s'ouvre à chaque rechargement.

**Rationale** : sans délai, un réseau coupé bloque la carte indéfiniment (SC-005). Sans le flag, chaque rechargement affiche une fenêtre console.

## R9. Unicité par workspace

**Decision** : la règle vit dans le store (`boardStore`) : `addGithubCard(type, ...)` refuse de créer un second module du même type sur le board, et renvoie `null`. Les menus d'ajout (`AddBar.tsx`, menu contextuel de `Board.tsx`) désactivent l'entrée et affichent « déjà présent ». `parseBoard` (`boardFile.ts`) rejette un fichier qui contient deux modules du même type.

**Rationale** : une seule règle au niveau store protège tous les chemins d'ajout (menu, barre, import). Les menus ne sont qu'un raccourci d'UX.

**Limite levée** : les workspaces sont livrés (`workspaces.rs`, `workspaceStore`). Chaque workspace a son propre board (table `workspace_board`, design workspaces §7). La règle « un module par type » s'applique donc au board du workspace actif. Le board de chaque workspace est chargé et sauvegardé séparément ; le store n'a rien de plus à savoir.

## R10. Dépendance au design workspaces

**Decision** : `github_detect_repo` prend un paramètre `folder`. Ce paramètre vient du workspace actif (`Workspace.folder`, [workspaces.rs](C:/Devs/Swarmify/src-tauri/src/workspaces.rs)). La saisie owner/repo reste le repli quand le dossier n'a pas de remote github.com.

**Rationale** : le paramètre est le seul point de contact avec les workspaces. Les modules n'ont pas besoin du reste du design.

**Statut** : levée. Les workspaces sont implémentés (`create_workspace(folder, name)`, `folder_exists`).

## Points ouverts pour l'implémentation

- Confirmer les motifs « à confirmer » (R5) avec des chaînes réelles, et les ajouter aux tests Rust.
