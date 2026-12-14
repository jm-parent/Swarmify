# Contrats : fichiers et commandes (015)

## 1. Fichiers de revue (dans le dossier de la revue ou du cycle)

Tous les noms de fichier utilisent le `personId` (ASCII stable), jamais le prénom affiché.

| Fichier | Qui écrit | Qui lit | Contenu |
|---|---|---|---|
| `briefs/<personId>.md` | Système, avant le lancement | Agent (au démarrage), modale « Voir le brief » (FR-019, lecture seule) | Brief de la mission |
| `findings/<personId>.md` | Reviewer, en fin de tour | Système (agrégation de la revue) | Constat : `# titre`, `## critique/majeur/mineur/suggestion`, `- entrée`, `chemin:ligne` facultatif |
| `status/<personId>.md` | Reviewer ou dev, à chaque étape | Carte (ligne de statut, FR-017) | Une ligne courte. Dernière ligne = `statusLine` |
| `status/<personId>/test-result.json` | Testeur, en fin de suite de tests | Revue de correction (`read_test_result_at`, `review_correction.rs:3728`) | `etat` (`reussi`, `echec`, `non_execute`) et `motif`, requis pour `echec` et `non_execute` (`commands.ts:528-532`) |
| `results/<taskId>.json` | Dev, en fin de tâche | Système | Inchangé : `taskId`, `agent`, `state`, `commitSha`, `motif`, `reponse` |

Chemin de `briefs/` et `findings/` : dossier de la revue ou du cycle (`cycle_folder`, `review_correction.rs:679`). `status/` suit le même dossier.

Le prompt de démarrage (`startCommand`) du reviewer (`src/chat/commands.ts:383`) et du dev (`src/chat/commands.ts:417`) doit donner ces chemins en absolu.

## 2. Journal CLI (dans le dossier de données de l'app)

- Chemin : `<app_data_dir>/workspaces/<workspaceId>/logs/<personId>.log`. Le dossier de base vient de `workspace_dir` (`src-tauri/src/workspaces.rs:127`).
- Écrit par : le thread lecteur du PTY (octets bruts) et la commande `append_agent_log` (lignes de statut).
- Lu par : la modale « Voir l'historique CLI » (FR-020). Elle lit le fichier à l'ouverture, puis écoute `pty-output` pour la carte.
- Plafond : 1 Mio gardé. Réécriture quand le fichier dépasse 2 Mio (voir research.md, point 4).

## 3. Commandes Tauri

### `pty_spawn` (modifié)

Ajoute un paramètre optionnel :

```
logPath?: string   // chemin absolu de logs/<personId>.log ; absent = pas de journal
```

Quand `logPath` est présent, le thread lecteur (`src-tauri/src/pty.rs`, `thread::spawn` vers la ligne 112) appelle `agent_log::append_capped(path, chunk)` pour chaque chunk, en plus de l'émission `pty-output`. Les cartes sans personne (terminaux libres) ne passent pas `logPath`, donc leur comportement ne change pas.

### `append_agent_log` (nouveau)

```
append_agent_log(path: PathBuf, text: String) -> Result<(), String>
```

Ajoute `text` au journal avec le même plafonnement. Utilisé pour les lignes de changement d'état (« en mission », « libre », « running », « idle », « error » : FR-009). Refuse les chemins hors de `<app_data_dir>/workspaces/`.

### `read_agent_log` (nouveau)

```
read_agent_log(path: PathBuf) -> Result<String, String>
```

Renvoie le journal entier, octets ANSI compris (le retrait ANSI se fait à l'affichage). Fichier absent : chaîne vide. Même restriction de chemin que `append_agent_log`.

### `delete_agent_log` (nouveau)

```
delete_agent_log(path: PathBuf) -> Result<(), String>
```

Supprime un fichier `logs/<personId>.log` ou `status/<personId>.md` du workspace. Fichier absent : succès. Refuse tout chemin qui n'est pas sous `<app_data_dir>/workspaces/<workspaceId>/logs/` ou `status/`.

### Inchangés

`read_text_file`, `write_text_file` (`src-tauri/src/persistence.rs:149`, `:154`) restent utilisés pour les briefs et les fichiers de revue. `save_board` / `load_board` (`persistence.rs:125`, `:131`) persistent le roster, car il est dérivé du board.

## 4. Validation

- `personId` : `[a-z0-9-]+`, longueur 1 à 64 (`MAX_ID_LEN = 64`, `reviews.rs:17`, appliqué l.82). Les noms réservés Windows (`RESERVED_WINDOWS_NAMES`, `reviews.rs:81`) sont refusés. Même règle que `is_valid_id` (`reviews.rs:76`).
- `displayName` : texte libre, longueur 1 à 40, sans contrainte de caractères, car il n'entre dans aucun chemin.
