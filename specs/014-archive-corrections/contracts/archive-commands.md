# Contrats : commandes Tauri d'archivage (014)

Les commandes sont exposées par `src-tauri/src/correction_archive.rs` et enregistrées dans `generate_handler!` (`src-tauri/src/lib.rs`). Elles suivent le pattern IPC existant (`invoke("dismiss_review_report", …)`, `src/canvas/persistence.ts` l.212).

## `archive_correction`

Déplace le dossier d'une revue (et de sa correction) vers le dossier d'archive.

**Entrée**

| Paramètre | Type | Description |
|---|---|---|
| `workspace_id` | `string` | Identifiant de l'espace de travail |
| `review_id` | `string` | Identifiant de la revue |

**Sortie**

- Succès : `Ok(String)`, chemin absolu du dossier archivé.
- Échec : `Err(String)`, message en français (voir ci-dessous).

**Erreurs**

| Cas | Message |
|---|---|
| Aucune correction, ou état `en attente` / `en cours` / `alerte` | « Action en cours : arrêtez-la d'abord. » |
| Dossier cible déjà présent | « Un dossier du même nom existe déjà dans l'archive. » |
| Dossier d'archive invalide | Message de validation (voir [data-model.md](../data-model.md)) |
| Échec de copie ou de suppression | « Déplacement impossible : {détail}. » |

**Garanties**

- Sous `CorrectionLocks` pour `review_id`.
- Aucun fichier n'est supprimé tant que la copie n'est pas vérifiée. En cas d'échec de copie, seule la cible créée par l'appel est retirée.
- La source reste intacte en cas d'erreur.

## `get_archive_dir`

Retourne le dossier d'archive effectif.

**Entrée** : aucune.

**Sortie** : `Ok(String)`, la valeur stockée ou la valeur par défaut.

## `set_archive_dir`

Enregistre le dossier d'archive.

**Entrée**

| Paramètre | Type | Description |
|---|---|---|
| `path` | `string` | Chemin absolu, ou chaîne vide pour réinitialiser |

**Sortie**

- Succès : `Ok(String)`, le chemin effectif après enregistrement.
- Échec : `Err(String)`, message de validation. Aucune valeur n'est enregistrée.

**Règles** : voir [data-model.md](../data-model.md), section « Réglage `archive_dir` ».
