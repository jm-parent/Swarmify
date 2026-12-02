# Contract: commandes Tauri de la barre de chat

**Feature**: [spec.md](../spec.md) · **Plan**: [plan.md](../plan.md)

Commandes exposées par le backend Rust à la WebView. Chaque commande listée ici doit figurer dans `src-tauri/capabilities/default.json` (permissions `allow-<nom>`), sinon l'appel est refusé. Les noms suivent la convention du repo (`snake_case`, comme `pty_spawn` et `save_board`).

## Chat

### `chat_send`

Lance une demande Copilot en tâche de fond. Ne bloque pas : le résultat arrive par l'événement `chat-result`.

```text
chat_send(request_id: String, prompt: String) -> Result<(), String>
```

- `request_id` : UUID généré par le front.
- `prompt` : texte complet, déjà assemblé par le front (message, `BoardSnapshot`, format de réponse). Le backend ne l'interprète pas.
- Erreurs (`Err`) : `copilot_not_found` (aucun `copilot.exe` résolu), `copilot_is_shim` (seul un shim `.cmd` est présent : refus, voir plan), `already_running` (un processus existe déjà pour ce `request_id`).
- Le processus est lancé avec : `-p <prompt>`, `--model claude-haiku-5.5`, `--no-ask-user`, `--output-format json`, la forme « zéro outil » validée au spike S1b (`--available-tools ""`, `--disable-builtin-mcps`, `--disable-mcp-server` pour `azure-mcp`, `playwright-brave`, `github-mcp-server`), et comme dossier de travail `app_data/chat-sandbox/`.
- La sortie est du JSONL. Le texte renvoyé est le `data.content` du dernier événement `assistant.message` ; `result` porte le `exitCode`. Un flux sans `assistant.message` donne `copilot_error`.
- Délai maximal : fixé au spike S3. Au-delà, le processus est tué et `chat-result` porte `error: "timeout"`.

### `chat_cancel`

```text
chat_cancel(request_id: String) -> Result<(), String>
```

Tue le processus associé. Sans effet si le `request_id` est inconnu (déjà terminé). Le front ignore de toute façon la réponse tardive (FR-017).

### Événement `chat-result`

```text
payload: {
  requestId: string,
  ok: boolean,
  text?: string,            // texte final extrait du flux JSON, si ok
  error?: "timeout" | "copilot_error" | "unavailable" | "quota" | "not_logged_in" | "cancelled" | "parse_error",
  message?: string          // détail lisible, pour l'affichage
}
```

Le code `error` est déduit de la sortie du processus (code de sortie et texte d'erreur). Le mapping exact est fixé au spike S2.

### `load_chat` / `save_chat`

```text
load_chat(workspace_id: String) -> Result<Option<String>, String>
save_chat(workspace_id: String, data: String) -> Result<(), String>
```

Lecture et écriture du JSON de `ChatMessage[]` dans la table `workspace_chat`. Même modèle que `load_board` / `save_board` (`persistence.rs`), avec une ligne par workspace.

## Dictée

### `dictation_start`

```text
dictation_start() -> Result<(), String>
```

Ouvre le périphérique d'entrée par défaut et commence la capture à 16 kHz mono.

Erreurs (`Err`), codes stables pour le front :
- `model_missing` : le fichier `app_data/models/ggml-base.bin` est absent. Le message renvoie vers l'écran Outils.
- `no_input_device` : aucun micro disponible.
- `already_recording` : une capture est déjà en cours.

### `dictation_stop`

```text
dictation_stop() -> Result<String, String>
```

Arrête la capture, transcrit en français (`language = "fr"`), renvoie le texte. Les échantillons sont effacés après transcription. Retourne une chaîne vide si rien n'a été reconnu (le front n'insère rien, edge case « dictée sans audio exploitable »).

Plafond : 60 secondes. À ce seuil, la capture s'arrête seule et la transcription est renvoyée au front, qui la reçoit comme une réponse à `dictation_stop` ou à un événement `dictation-stopped` (choix fixé en tâche).

## Outils et installation

### `tools_status`

```text
tools_status() -> Result<ToolStatus[], String>
```

Renvoie l'état de `copilot` (via `detect_clis`), du modèle (fichier présent) et du micro (périphérique d'entrée présent). Aucun appel réseau.

### `dictation_model_install`

```text
dictation_model_install() -> Result<(), String>
```

Télécharge `ggml-base.bin` depuis l'URL officielle épinglée dans `setup.rs`, vers `models/ggml-base.bin.part`. Vérifie le SHA-256 épinglé, puis renomme atomiquement. Une seule installation à la fois.

Erreurs (`Err`) :
- `insufficient_disk` : espace insuffisant. Le message indique l'espace requis.
- `network` : hors ligne ou téléchargement interrompu.
- `checksum_mismatch` : le `.part` est supprimé, aucun `ggml-base.bin` n'est créé.
- `already_installed` : le modèle est déjà présent.

### Événement `model-download-progress`

```text
payload: { received: number, total: number }   // octets
```

## Ce qui n'est pas exposé

- Aucune commande ne lit ou n'écrit le contenu d'un workspace hors de son propre fil et de son propre board.
- Aucune commande ne reçoit de chemin de fichier venant du moteur. Le registre (voir `action-registry.md`) ne permet jamais une écriture disque directe.
