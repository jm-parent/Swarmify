# Contrats : hooks, signaux et bandeau

**Plan** : [../plan.md](../plan.md) | **Données** : [../data-model.md](../data-model.md)

## 1. Config CLI (écriture par Swarmify)

### Fichiers touchés

| CLI | Fichier | Clé |
|---|---|---|
| Claude Code | `~/.claude/settings.json` | `hooks` |
| Codex | `~/.codex/hooks.json` | `hooks` |
| Copilot CLI | `~/.copilot/hooks/swarmify.json` (fichier dédié, créé seulement si `~/.copilot` existe) | `hooks` |

### Entrées ajoutées

Une entrée par événement suivi. La commande contient toujours le marqueur `--swarmify-hook`.

```json
{
  "hooks": {
    "Notification": [
      { "matcher": "permission_prompt|elicitation_dialog", "hooks": [{ "type": "command", "command": "\"C:\\...\\swarmify.exe\" --swarmify-hook Notification" }] }
    ],
    "Stop": [ ... ],
    "UserPromptSubmit": [ ... ],
    "PreToolUse": [ ... ],
    "PostToolUse": [ ... ]
  }
}
```

Pour Codex, les événements sont `PermissionRequest`, `Stop`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`.

Pour Copilot CLI, le format est `{"version": 1, "hooks": {...}}` avec des événements en camelCase : `preToolUse`, `postToolUse`, `userPromptSubmitted`, `agentStop`. Chaque entrée porte `type: "command"`, `powershell` et `bash` (la même commande `"<exe>" --swarmify-hook <événement>`). Le stdin ne contient pas `hook_event_name` : l'événement vient de l'argument. `preToolUse` avec `toolName` = `ask_user` donne `waiting`, les autres `preToolUse`/`postToolUse`/`userPromptSubmitted` donnent `running`, `agentStop` donne `idle`. À valider par une capture réelle.

Source des noms : docs Claude Code (Hooks reference) et docs Codex (Hooks), vérifiées par recherche web le 2026-11-28. Le matcher `permission_prompt|elicitation_dialog` vient de la doc Claude (`notification_type`). Codex n'a pas de `Notification` : son attente vient directement de `PermissionRequest`.

À valider par une capture réelle avant d'écrire le parseur : la présence de `hook_event_name` dans le stdin de Codex, et la forme exacte de `hooks.json` quand `config.toml` existe aussi (Codex charge les deux et avertit).

### Règles

1. **Sauvegarde** : avant la première écriture, copier le fichier en `<nom>.swarmify-backup`. Ne jamais écraser une sauvegarde existante. Ne concerne pas `~/.codex/config.toml` : Swarmify n'y écrit rien (décision utilisateur, T039).
2. **Fusion** : ajouter nos entrées à la liste de chaque événement. Ne pas toucher aux entrées qui n'ont pas le marqueur.
3. **Retrait** : supprimer uniquement les entrées dont la commande contient `--swarmify-hook`. Supprimer la clé d'événement si elle devient vide.
4. **JSON invalide** : ne rien écrire, renvoyer une erreur lisible. Le fichier d'origine reste intact.
5. **Idempotence** : installer deux fois ne duplique pas les entrées.

### Commandes Tauri

| Commande | Entrée | Sortie |
|---|---|---|
| `install_hooks` | `{ exePath: string }` | `{ claude: "ok" \| "skipped" \| "error", codex: ... }` |
| `uninstall_hooks` | — | même forme |
| `hooks_status` | — | `{ enabled: boolean }`, vrai si les entrées sont présentes |

## 2. Binaire de hook (entrée du CLI)

```text
swarmify.exe --swarmify-hook <EventName>
```

- **Stdin** : JSON de l'événement CLI. Champs lus : `hook_event_name` (repli sur l'argument `<EventName>`) et `notification_type` (Claude, sur `Notification`). Les autres champs sont ignorés.
- **Événements non listés** dans la table de research §2 : sortie 0, rien d'écrit.
- **Environnement** : `SWARMIFY_CARD_ID` obligatoire. Absent : sortie 0 immédiate, rien n'est écrit.
- **Effet** : écriture atomique de `app_data_dir/hooks/<SWARMIFY_CARD_ID>.json` (voir data-model).
- **Sortie** : toujours code 0, pour ne jamais bloquer ni faire échouer le CLI. Pas de `decision` ni de `continue`.
- **Fenêtre** : aucune fenêtre n'est créée. Délai cible < 100 ms.
- **Erreurs** : une erreur d'écriture est avalée et journalisée sur stderr. Elle ne doit pas perturber le CLI.

## 3. Commande de lecture des signaux

| Commande | Entrée | Sortie |
|---|---|---|
| `read_card_signals` | — | `Record<cardId, { state: "running" \| "waiting" \| "idle", at: number }>` |

- Appelée toutes les 1 s par `useCardSignals`.
- Ne renvoie que les fichiers dont `at` est postérieur au démarrage de l'application.
- Les fichiers illisibles ou mal formés sont ignorés, sans erreur remontée à l'UI.

## 4. Lancement d'un PTY

`pty_spawn` reçoit un paramètre supplémentaire :

```text
env: HashMap<String, String>   # au minimum { SWARMIFY_CARD_ID: <cardId> }
```

Côté TypeScript, `ptySpawn(id, spec, cwd, cols, rows, env)` transmet `env`. Le champ est optionnel côté TS pour que les appels existants restent valides.

## 5. Bandeau (UI)

| Élément | Comportement |
|---|---|
| Position | Haut à droite du canvas, par-dessus le board, sans fermer de panneau (FR-001). |
| Compteurs | Trois chiffres : en attente, actifs, en erreur. Zéro affiché si vide. Le texte de précision « Actif : agents en cours d'exécution » est en `title`, sur une seule ligne. |
| Regroupement | Une section par groupe de canevas (titre du groupe), dans l'ordre d'apparition de ses entrées. Les agents sans groupe vont dans une section « Sans groupe » en dernier. |
| Entrée | Nom de la carte, icône ou forme selon le groupe (SC-005), texte du groupe. |
| Clic | `fitView({ nodes: [{ id }], padding: FIT_PADDING_PX, duration: 300 })` puis focus sur le terminal de la carte. |
| Mise à jour | Réactive au store et aux signaux. Pas de rechargement (FR-010). |
| Désactivé | Si les hooks ne sont pas installés, le bandeau reste affiché sans le groupe « en attente » pour les CLI concernés, et un lien mène aux réglages. |

## 6. Carte agent (UI)

| Élément | Comportement |
|---|---|
| Indicateur d'état | Texte + forme + couleur : « Inactif », « Actif », « En attente », « Erreur » (SC-005). |
| Bouton replier | Dans l'en-tête. Bascule `collapsed`. Persisté. |
| Replié | Seul l'en-tête reste visible, avec le nom et l'état (FR-008). |
