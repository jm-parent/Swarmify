# Modèle de données : bandeau de supervision et états

**Plan** : [plan.md](./plan.md) | **Recherche** : [research.md](./research.md)

## Entités persistées

### `CardData` (ajout)

Source : `src/canvas/types.ts`, persisté via `boardFile.ts`.

| Champ | Type | Défaut | Règle |
|---|---|---|---|
| `status` | `CardStatus` | `idle` | Inchangé : `idle \| active \| running \| waiting \| error`. Remis à `idle` au chargement pour `running`, `active`, `waiting`. |

### Signal de hook (fichier, non persisté dans le board)

Chemin : `app_data_dir/hooks/<cardId>.json`. Écrit par le binaire de hook, lu par `read_card_signals`.

```json
{ "event": "PermissionRequest", "state": "waiting", "at": 1733059200000 }
```

| Champ | Règle |
|---|---|
| `event` | Nom de l'événement CLI brut, pour le diagnostic. |
| `state` | `running`, `waiting` ou `idle`, selon la table de research §2. |
| `at` | Epoch en millisecondes au moment de l'écriture. Utilisé pour ignorer les signaux plus vieux que le lancement du PTY. |

## État transitoire (store, non persisté)

| Champ | Type | Règle |
|---|---|---|
| `signals` | `Record<cardId, { state, at }>` | Mis à jour par le polling de 1 s. Source de `waiting`. |

## Vue dérivée : bandeau

Fonction pure `deriveSupervision(cards, signals, launchedAt?, hooksEnabled = true)` dans `src/canvas/supervision/deriveSupervision.ts`. Elle ne stocke rien.

Pour chaque carte agent (type `agent`, avec un PTY lancé) :

| Groupe | Condition (ordre de priorité) |
|---|---|
| `waiting` (en attente) | hooks actifs **et** (signal `waiting` **ou** `status === "waiting"`) |
| `error` | `status === "error"` (listée et comptée) |
| `active` (actif) | `status === "running"`, avec ou sans focus |
| `inactive` | sinon. Non listée dans le bandeau. |

Sortie : `{ counts: { active, waiting, error }, entries: [{ cardId, title, group }] }`. `entries` n'est plus utilisé par le bandeau depuis le retrait de la liste.

Le tri par groupe et par titre ne sert plus au bandeau, qui n'affiche que les compteurs. La liste et son regroupement par `groupId` (groupe de canevas, « Sans groupe » en dernier) ont été retirés.

## Transitions d'état

```text
idle --(lancement PTY)--> running
running --(Notification permission_prompt | elicitation_dialog | PermissionRequest)--> waiting
waiting --(PreToolUse | PostToolUse | UserPromptSubmit)--> running
running | waiting --(Stop)--> idle  (processus vivant ; refus de permission suivi d'un arrêt de l'agent)
running | waiting --(pty-exit, code ≠ 0)--> error
running | waiting | idle --(pty-exit, code 0)--> idle
focus sur le terminal : running -> actif (groupe dérivé, pas de changement de status)
```

Le groupe « actif » est dérivé de `status === "running"`. Le `status` reste `running`. C'est pourquoi `CardStatus.active` n'est plus écrit par l'app, mais la valeur reste acceptée pour la compatibilité des boards existants.

## Règles de validation

- Un signal dont `at` est antérieur au lancement du PTY est ignoré.
- Un signal dont `cardId` ne correspond à aucune carte est ignoré (et peut être supprimé au polling suivant).
