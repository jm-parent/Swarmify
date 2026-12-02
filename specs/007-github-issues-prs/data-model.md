# Modèle de données : modules GitHub

**Date** : 2026-12-01 | **Plan** : [plan.md](./plan.md) | **Recherche** : [research.md](./research.md)

## Module GitHub (carte du board)

Une carte de type `issues` ou `pulls`. Elle est stockée dans le fichier de board comme les autres cartes (`serializeBoard`, `src/canvas/boardFile.ts`). Ses données vivent dans `data.github`.

```ts
type GithubKind = "issues" | "pulls";
type GithubStateFilter = "open" | "closed" | "all";

type GithubRepo = { owner: string; repo: string };

type GithubModuleData = {
  repo: GithubRepo | null;   // null : owner/repo à saisir (FR-005)
  state: GithubStateFilter;  // défaut "open" (FR-008, FR-009)
};

// Ajout dans CardData (src/canvas/types.ts)
// github?: GithubModuleData;
```

| Champ | Règle |
|---|---|
| `type` du nœud | `issues` pour Issues, `pulls` pour Pull requests. Un seul de chaque par board (FR-002). |
| `repo` | Déduit du remote au moment de l'ajout (FR-004), ou saisi (FR-005). Changeable depuis la carte (FR-018). Une fois enregistré, il n'est pas recalculé si le dossier change (cas limite de la spec). |
| `state` | Un des trois filtres (FR-009). Conservé lors d'un changement de repo (FR-018). |
| `title` (existant dans `CardData`) | « Issues » ou « Pull requests ». |
| `status` (existant) | Non utilisé pour ces cartes. Reste `idle`. |

**Validation** (`parseBoard`) :
- `type` ∈ {`issues`, `pulls`} ⇒ `data.github` est un objet ; `state` ∈ {open, closed, all} ; `repo` est `null` ou `{owner: string non vide, repo: string non vide}`.
- Au plus un nœud par type `issues` / `pulls`. Si le fichier en contient plusieurs, `parseBoard` garde le premier et écarte les suivants : le board se charge, avec un avertissement (pas d'erreur).

**Persistance** : aucune table ni fichier supplémentaire. Les données passent par `save_board` / `load_board` avec le reste du board (FR-016, FR-017).

**Version du fichier** : `BOARD_FILE_VERSION` reste à `1`. Ajouter des types de cartes est un changement additif. Risque accepté : une version antérieure de l'app refuse un fichier qui contient des modules GitHub. Acceptable en mono-utilisateur.

## Élément de liste (non stocké)

Une issue ou une PR vue depuis le module. Swarmify ne la stocke jamais (spec, Key Entities) : elle est rechargée à chaque chargement.

```ts
type GithubItem = {
  number: number;
  title: string;
  state: string;      // "OPEN" | "CLOSED" | "MERGED" (PR uniquement)
  author: string;     // login GitHub
  updatedAt: string;  // ISO 8601
  url: string;        // page GitHub, ouverte au clic (FR-010)
};
```

Champ Rust → TS : `updated_at` ↔ `updatedAt`. Les champs sont sérialisés en camelCase côté Rust (`#[serde(rename_all = "camelCase")]`).

## Erreur de chargement (non stockée)

```ts
type GithubErrorKind =
  | "not_connected"   // pas de connexion gh (FR-015, cas limite)
  | "gh_missing"      // gh absent du PATH
  | "repo_not_found"  // repo inexistant ou inaccessible
  | "offline"         // réseau ou GitHub indisponible
  | "rate_limited"    // quota atteint : suspend l'auto-refresh (FR-013)
  | "unknown";        // message brut affiché

type GithubError = { kind: GithubErrorKind; message: string };
```

## Transitions d'état du rechargement

```
idle --(ajout, manuel ou timer 5 min)--> loading
loading --succès--> loaded (liste)
loading --erreur, autre que rate_limited--> error (timer continue)
loading --erreur rate_limited--> error (timer suspendu)
error/loaded --actualisation manuelle--> loading (timer redémarre)
```

Une réponse qui arrive après un changement de filtre ou de repo est jetée (identifiant de requête).
