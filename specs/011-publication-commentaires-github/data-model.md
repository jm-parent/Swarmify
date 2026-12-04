# Modèle de données : 011 Publication des commentaires GitHub

Tous les fichiers vivent dans le dossier de la review : `<app-data>/workspaces/<workspaceId>/reviews/<reviewId>/`.

## Proposition de commentaire (vue calculée)

Construite à la lecture par `read_review_comments` à partir d'une entrée de `commentaires.json` et de son état dans `publications.json`. Jamais stockée telle quelle.

| Champ | Type | Source | Règle |
|-------|------|--------|-------|
| `id` | string | calculé | Empreinte FNV-1a 64 bits en hexadécimal de `reviewer \0 path \0 line \0 body`. Stable tant que le contenu ne change pas. Pas de dépendance nouvelle. |
| `reviewer` | string | `commentaires.json` | Doit figurer dans les reviewers connus de la review (FR-004). |
| `path` | string | `commentaires.json` | Relatif, sans `..`, non absolu. |
| `line` | integer ≥ 1 | `commentaires.json` | Entier positif. |
| `body` | string | `commentaires.json` | Non vide après `trim`, ≤ 65 536 caractères. |
| `placement` | `"inline"` \| `"general"` | calculé | `inline` si `path`/`line` est dans le côté nouveau de `pr.diff` (R4), sinon `general` (FR-003). |
| `state` | voir ci-dessous | `publications.json` | `en attente` si absent. |
| `reason` | string? | `publications.json` | Renseigné pour `échec` (message GitHub ou « interrompue ») et `rejetée`. |
| `link` | string? | `publications.json` | URL du commentaire publié (`html_url`). |
| `reviewedCommit` | string | `review.json` | Commit relu, copié dans l'état à la publication. |

Une entrée invalide n'est pas une proposition : elle apparaît dans la liste `rejected` avec `index` et `reason` (FR-004). Elle n'a pas d'`id` stable et ne peut pas être publiée.

## États (FR-006)

```text
en attente ──fin de la review──▶ en cours ──GitHub OK──▶ publiée  (final)
                                    │
                                    └──GitHub refuse (3 tentatives)──▶ échec ──clic Réessayer──▶ en cours
                                                                       │
                                                                       └── (interrompue au redémarrage)
(proposition invalide, ou rejet) ──▶ rejetée (final)
```

Règles de transition, appliquées sous le verrou de la review (`ReviewLocks`) :

- `en attente` ou `échec` → `en cours` : déclenché par la fin de la review (`en attente`) ou par « Réessayer » (`échec`). Écrit **avant** l'appel `gh`.
- `en cours` → `publiée` ou `échec` : écrit après l'appel `gh` (ou après la troisième tentative échouée).
- `en cours` ou `publiée` → aucune autre action : une nouvelle demande renvoie l'état courant sans appel GitHub (FR-010, FR-012).
- `rejetée` : final, atteint uniquement pour une proposition invalide.
- Au chargement : `en cours` → `échec` avec `reason = "interrompue"` (edge case de la spec), seulement si la publication n'est pas en vol dans ce processus (ensemble en mémoire, vidé au redémarrage). Cette normalisation est écrite dans `publications.json`.

## `publications.json` (écrit par Swarmify uniquement)

```json
{
  "version": 1,
  "publications": {
    "3f9a1c0b2e7d4a51": {
      "state": "publiée",
      "reviewedCommit": "0123456789abcdef0123456789abcdef01234567",
      "link": "https://github.com/jm-parent/Swarmify/pull/18#discussion_r123456",
      "updatedAt": 1796379667000
    },
    "9b02d7e6a1c34f08": {
      "state": "échec",
      "reviewedCommit": "0123456789abcdef0123456789abcdef01234567",
      "reason": "Resource not accessible by integration (HTTP 403)",
      "updatedAt": 1796379891000
    }
  }
}
```

- Clé : `id` de la proposition. Une entrée absente signifie `en attente`.
- Écriture : `write_atomic` (`src-tauri/src/hooks.rs`), toujours sous le verrou de la review.
- Fichier absent : aucune publication, sans erreur.
- Fichier illisible : traité comme vide, avec un avertissement affiché. Les états perdus ne sont pas recalculés : c'est un cas à signaler, pas à masquer (risque de doublon noté en R7).

## `review.json` : champ ajouté

`ReviewRecord` (`src-tauri/src/reviews.rs`) gagne un champ :

```rust
#[serde(default, skip_serializing_if = "Option::is_none")]
pub reviewed_commit: Option<String>,
```

- Écrit par `prepare_review_worktree` (`src-tauri/src/review_dispatch.rs`) juste après `head.oid`, sous `ReviewLocks`.
- Absent sur les reviews antérieures : la publication est refusée avec un message explicite (« commit relu inconnu, relancer la revue »). Pas de fallback sur `HEAD` du worktree.
- Côté TypeScript : `reviewedCommit?: string` dans `ReviewRecord` (`src/canvas/persistence.ts`).

## `commentaires.json` (écrit par l'orchestrateur)

Format décrit dans [contracts/commentaires-json.md](./contracts/commentaires-json.md). Swarmify le lit, ne le modifie jamais.

## Relations

- Une review a zéro ou un `commentaires.json`, et zéro ou un `publications.json`.
- Une proposition appartient à une seule review. Deux reviews de la même PR ont des états séparés, chacune dans son propre `publications.json`, même si deux propositions ont le même `id` (edge case de la spec).
- Une proposition `publiée` référence un commentaire GitHub par `link`. Swarmify ne modifie ni ne supprime jamais ce commentaire (FR-014).
