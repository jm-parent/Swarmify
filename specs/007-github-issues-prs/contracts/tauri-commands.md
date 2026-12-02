# Contrat : commandes Tauri des modules GitHub

**Date** : 2026-12-01 | **Plan** : [../plan.md](../plan.md) | **Recherche** : [../research.md](../research.md)

Commandes exposées par le backend Rust (`src-tauri/src/github.rs`). Elles sont enregistrées dans `src-tauri/src/lib.rs` (`generate_handler!`) et déclarées dans `src-tauri/build.rs` (`AppManifest::commands`). Chaque commande reçoit son `allow-*` dans `src-tauri/capabilities/default.json`.

Les paramètres reçus du front sont validés côté Rust avant tout appel à `gh` : `owner` et `repo` ne doivent contenir que `[A-Za-z0-9._-]`, et `state` doit être `open`, `closed` ou `all`. Un paramètre invalide renvoie `kind: "unknown"` sans lancer `gh`. Cela évite qu'une valeur saisie par l'utilisateur ne soit interprétée comme une option de `gh`.

## `github_detect_repo(folder: string) -> RepoRef | null`

Lit `git -C <folder> remote get-url origin` et renvoie le repo si l'URL pointe vers github.com (https ou ssh, avec ou sans `.git`). Renvoie `null` si :
- le dossier n'est pas un dépôt git ;
- il n'a pas de remote `origin` ;
- `origin` pointe vers un autre hôte (FR-004, Q3 de la clarification).

Ne lance jamais `gh`. Pas de réseau.

## `github_list_items(kind: "issues" | "pulls", owner: string, repo: string, state: "open" | "closed" | "all") -> GithubItem[]`

Lance :

```
gh issue list -R <owner>/<repo> --state <state> --search "sort:updated-desc" --limit 30 --json number,title,state,author,updatedAt,url
```

(ou `gh pr list` pour `kind = "pulls"`). Délai : 15 s (research R8). Fenêtre cachée sur Windows.

- **Succès** : tableau `GithubItem[]`, au plus 30 éléments, du plus récent au plus ancien. Tableau vide si le repo n'a aucun élément dans cet état (cas limite : état vide explicite).
- **Erreur** : `GithubError` (voir ci-dessous).

## Types

```ts
type RepoRef = { owner: string; repo: string };

type GithubItem = {
  number: number;
  title: string;
  state: string;      // "OPEN" | "CLOSED" | "MERGED"
  author: string;     // login
  updatedAt: string;  // ISO 8601
  url: string;
};

type GithubError = {
  kind: "not_connected" | "gh_missing" | "repo_not_found" | "offline" | "rate_limited" | "unknown";
  message: string;    // texte affiché à l'utilisateur, en français
};
```

## Classification des erreurs (R5)

`gh` sort avec un code non nul et un message sur stderr. Le message est classé dans cet ordre :

| Motif (stderr, insensible à la casse) | `kind` | Message affiché |
|---|---|---|
| `bad credentials` ou `gh auth login` | `not_connected` | « Connecte-toi à GitHub sur cette machine (`gh auth login`). » |
| `could not resolve to a repository` | `repo_not_found` | « Repo introuvable ou inaccessible avec ta connexion GitHub. » |
| `api rate limit exceeded` | `rate_limited` | « Quota GitHub atteint. Rechargement automatique suspendu. » |
| `error connecting to api.github.com` | `offline` | « GitHub est injoignable. Vérifie ta connexion. » |
| Erreur de spawn `NotFound` | `gh_missing` | « GitHub CLI (gh) est introuvable. Installe-le pour utiliser ce module. » |
| Délai dépassé | `offline` | « GitHub ne répond pas. » |
| autre | `unknown` | Première ligne de stderr. |

Les motifs `api rate limit exceeded` et `error connecting to api.github.com` sont à confirmer (research R5). Les tests Rust utilisent des chaînes capturées.
