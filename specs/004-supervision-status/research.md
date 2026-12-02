# Recherche Phase 0 : bandeau de supervision et états

**Date** : 2026-12-01 | **Plan** : [plan.md](./plan.md)

## 1. API de hooks des CLI

**Décision** : Claude Code et Codex sont branchés sur les mêmes événements logiques : travail en cours, demande de décision, fin de tour.

**Ce qui est établi** (vérifié le 2026-11-28 contre les pages de doc Claude Code et Codex, via extraits de recherche ; les pages complètes n'ont pas pu être lues) :

- Claude Code : fichier `~/.claude/settings.json`, clé `hooks`, avec la structure `{ "matcher": "", "hooks": [{ "type": "command", "command": "..." }] }`. Événements utilisés : `Notification` (matcher sur `notification_type` : `permission_prompt`, `elicitation_dialog`, `idle_prompt`, etc.), `Stop`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`. Le JSON d'événement arrive sur stdin, avec `hook_event_name`, `notification_type` et `message`.
- Codex : fichier `~/.codex/hooks.json` (ou `config.toml`, les deux peuvent coexister et Codex avertit). Événements : `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `PermissionRequest` (demande d'approbation). Pas d'événement `Notification`.

**Vérifié côté Claude (2026-11-30)** : les matchers `Notification` sont `permission_prompt`, `idle_prompt`, `auth_success` et `elicitation_dialog`. Le stdin contient `hook_event_name` et `notification_type`. Claude Code a aussi un événement `PermissionRequest` : il est traité comme `waiting`, ce qui est sans effet double sur l'état.

**Reste à valider** : la présence de `hook_event_name` dans le stdin de Codex, et la forme exacte de `hooks.json`. Figé dans [contracts/hooks-and-banner.md](./contracts/hooks-and-banner.md), à confirmer par capture (voir [quickstart.md](./quickstart.md)).

**Vérification T039 (2026-11-29)** : la doc officielle Codex montre `[features].hooks = true` dans `requirements.toml` et `hooks.json` comme format valide, mais ne dit pas si la fonctionnalité est activée par défaut. Un guide tiers (codex.danielvaughan.com, avril 2026) indique que `codex_hooks` est activé par défaut à partir de la v0.124, sans flag à écrire. Source non officielle, à confirmer sur une machine avec Codex installé. **Décision utilisateur (T039)** : Swarmify n'écrit pas dans `~/.codex/config.toml`. Seul `hooks.json` est modifié. Sur une version de Codex où les hooks sont désactivés, « en attente » ne s'affichera pas pour Codex : l'utilisateur doit activer les hooks lui-même. Autre point de la doc officielle : quand un même hook est déclaré dans `hooks.json` et dans `config.toml`, Codex peut l'exécuter deux fois. Swarmify n'écrit que dans `hooks.json`, donc le risque ne vient que d'une déclaration manuelle dans `config.toml`.


## 2. Mapping des événements vers l'état de la carte

| Événement (CLI) | Condition | Effet sur la carte |
|---|---|---|
| `UserPromptSubmit`, `PreToolUse`, `PostToolUse` | — | `running` |
| `Notification` | `notification_type` = `permission_prompt` ou `elicitation_dialog` (Claude) | `waiting` |
| `PermissionRequest` | — (Codex) | `waiting` |
| `Stop` | — | `idle` (le processus tourne, le tour est fini) |
| `Notification` | `idle_prompt` | ignoré (bruit : après `Stop`, l'agent attend le prochain prompt, ce n'est pas une décision) |
| Sortie du processus (`pty-exit`) | code ≠ 0 | `error` (existant) |
| Sortie du processus | code 0 | `idle` (existant) |

Le retour de `waiting` vers `running` se fait sur l'événement suivant : `PostToolUse` ou `UserPromptSubmit`.

## 3. Canal entre le hook et l'application

**Décision** : un fichier JSON par carte dans `app_data_dir/hooks/<cardId>.json`. Le hook l'écrit (écriture atomique : fichier temporaire puis renommage). L'application le lit par polling à 1 s via une commande Tauri `read_card_signals`.

**Alternatives écartées** :

- Serveur HTTP local : ajoute un port à gérer, un conflit possible, et une surface réseau. Trop pour un canal à sens unique.
- Pipe nommé : spécifique à Windows, donc pas de parité avec macOS et Linux.
- Crate `notify` (surveillance de fichiers) : une dépendance Rust en plus. Le polling à 1 s tient le SC-003 (2 s) sans dépendance. Plafond connu : un changement peut prendre jusqu'à 1 s à apparaître. Chemin d'amélioration : `notify` si ça pose problème.

## 4. Binaire du hook

**Décision** : le hook est l'application elle-même, lancée avec `--swarmify-hook <événement>`. `main.rs` traite ce cas avant de créer la fenêtre, lit stdin, écrit le fichier de signal et quitte avec le code 0.

**Alternatives écartées** :

- Script Node : Node n'est pas garanti sur la machine d'un utilisateur de l'app packagée.
- Script PowerShell : Windows seulement, et démarrage lent à chaque événement, donc lourd pour `PreToolUse` qui se déclenche souvent.

Ce choix remplace le script PowerShell/Node prévu par la doc V1 (`docs/superpowers/specs/2026-11-24-swarmify-design.md`, §6bis, ligne 89). Validé par l'utilisateur ; la doc V1 sera mise à jour dans la PR.

Le chemin est résolu par `std::env::current_exe()` à l'installation. Les chemins avec espaces sont entre guillemets dans la commande.

**Vérification à prévoir** : un lancement de l'application avec `--swarmify-hook` ne doit pas ouvrir de fenêtre et doit rester sous 100 ms.

## 5. Identification de la carte

**Décision** : `SWARMIFY_CARD_ID` est passée dans l'environnement du processus PTY. Le hook n'agit que si la variable est présente. Les sessions lancées hors Swarmify sont donc ignorées.

**Implémentation** : `pty_spawn` reçoit un paramètre `env: HashMap<String, String>` et appelle `CommandBuilder::env` pour chaque entrée. `ptySpawn` côté TypeScript transmet la valeur. `portable-pty` 0.9 expose déjà `CommandBuilder::env`.

## 6. Définition de « actif » et « arrière-plan »

**Décision** : « actif » = toute carte dont l'agent est `running`, avec ou sans focus. Le groupe « arrière-plan » n'existe plus. La carte affiche « Actif » dès qu'elle tourne.

**Justification** : demande explicite de l'utilisateur après test manuel. Un agent qui travaille en arrière-plan apparaissait « En arrière-plan » alors qu'il était en cours. Le coût : la distinction « consulté / non consulté » disparaît du bandeau, et l'état « En cours » sur la carte est retiré (quatre libellés au lieu de cinq).

**Abandonné** : la règle du focus (événement `focus` du textarea xterm, `focusedCardId`). Le code qui la porte n'est plus lu par le bandeau ni par la carte.

## 7. Écarts entre la spec et le code (à corriger dans la spec)

Ces trois points viennent de la spec écrite à l'étape précédente. La règle de la constitution (« la spec suit le code ») demande de les corriger avant `/speckit-tasks`.

1. **Autre workspace** : **Résolu**. L'edge case est supprimé de la spec, conformément à l'Assumption.
2. **Compteurs qui se chevauchent** : **Résolu**. FR-002 définit deux groupes disjoints (attente, actif). Un agent `idle` ne compte dans aucun compteur.
3. **« Replié » dans FR-005** : **Résolu**. FR-005 liste les états. Le repli a été retiré (demande utilisateur), donc il n'y a pas de drapeau.


## 8. Persistance et reset

- `collapsed` est persisté avec le board (`boardFile.ts` sérialise les données de nœud). À vérifier dans les tâches que le champ n'est pas filtré à la sauvegarde.
- `status` reste réinitialisé à `idle` au chargement pour `running`, `active` et `waiting` (`boardFile.ts:79`, existant). `focusedCardId` n'est jamais persisté.
- Au démarrage de l'application, le dossier `hooks/` est vidé pour ne pas garder de signal périmé.

## 9. Installation et retrait des hooks

**Décision** : une commande Tauri `install_hooks` et une commande `uninstall_hooks`.

- Avant la première écriture, copier `settings.json` et `hooks.json` en `*.swarmify-backup`. Si le fichier n'existe pas, il n'y a rien à sauvegarder.
- Chaque entrée ajoutée contient `--swarmify-hook` dans sa commande. Ce marqueur sert à retrouver et retirer uniquement nos entrées, sans toucher aux hooks de l'utilisateur.
- Les entrées existantes sont conservées. La fusion ne remplace que nos entrées.
- Un fichier JSON invalide n'est jamais réécrit : l'opération échoue avec une erreur affichée.
- Désactiver les hooks depuis l'app = `uninstall_hooks`, qui retire nos entrées.

## Alternatives écartées (synthèse)

- Hooks écrivant via Node ou PowerShell : voir § 4.
- Détection de « en attente » par analyse de la sortie terminal : fragile, dépend du texte affiché par chaque CLI. Le design §6bis a déjà écarté cette voie.
