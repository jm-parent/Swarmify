# Modèle de données : archivage des corrections (014)

## Réglage `archive_dir`

Stocké dans la table `app_settings` de `board.sqlite` (voir [research.md](./research.md), décision 4).

| Champ | Valeur |
|---|---|
| Table | `app_settings(key TEXT PRIMARY KEY, value TEXT)` |
| Clé | `archive_dir` |
| Valeur par défaut | `desktop_dir()` + `swarmify-archive` (sur une installation standard : `Bureau\swarmify-archive\`) |
| Valeur vide | Réinitialise à la valeur par défaut (pas de ligne stockée) |

**Règles de validation** (appliquées par `set_archive_dir` et au moment de l'archivage) :

| Règle | Erreur si violée |
|---|---|
| Chemin absolu | « Dossier d'archive invalide : le chemin doit être absolu. » |
| Hors de `app_data_dir` | « Dossier d'archive invalide : il ne peut pas être dans les données de Swarmify. » |
| Créable et accessible en écriture | « Dossier d'archive invalide : impossible de créer ou d'écrire dans ce dossier. » |

## Statut archivable (par action du tableau de bord)

Le champ `archivable` de `DashboardAction` est calculé dans `buildDashboardActions` (`src/canvas/dashboard/actionModel.ts`).

| Condition | `kind` | État de la correction | Statut affiché | `archivable` |
|---|---|---|---|---|
| Correction bloquée ou terminée | `correction` ou autre non-`review` | `Stopped`, `Interrupted`, `Done` | `arrêtée`, `interrompue`, `terminée`, `en erreur` | `true` |
| Correction au statut `alerte` | non-`review` | `Alert` | `en cours` | `false` (v1 : non archivable) |
| PR fermée, correction terminée ou arrêtée | non-`review` | `Done`, `Stopped`, `Interrupted` | `PR fermée` | `true` |
| PR fermée, correction en cours | non-`review` | `Running` ou `Pending` | `PR fermée` | `false` (« arrêter d'abord ») |
| Correction en attente ou en cours | non-`review` | `Pending`, `Running` | `en attente`, `en cours` | `false` (« arrêter d'abord ») |
| Revue sans correction | `review` | (aucune) | (selon la revue) | `false` (FR-001 : hors périmètre v1) |

Le backend applique la même règle sous `CorrectionLocks`, avec l'état lu sur disque. En cas de divergence, le backend fait foi.

## Résultat d'archive

Retourné par `archive_correction` (chaîne de chemin absolu en cas de succès).

| Champ | Description |
|---|---|
| `source` | `workspaces/<workspace_id>/reviews/<review_id>` (avant l'archive) |
| `target` | `<archive_dir>/<review_id>` (après l'archive) |
| Effet | `source` n'existe plus ; `target` contient tous les fichiers de `source` |

**Invariant** : une revue archivée est absente de `reviews/`, donc invisible pour `list_review_reports` et pour le balayage de démarrage (FR-009).

## Nœud du canvas

Après archive réussie : retirer les nœuds `agent` tels que `data.correction.reviewId === reviewId`, puis le `group` d'équipe s'il est vide. Pas de nouvel état persisté.
