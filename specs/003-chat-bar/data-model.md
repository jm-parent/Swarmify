# Data Model: Barre de chat IA

**Feature**: [spec.md](./spec.md) · **Research**: [research.md](./research.md)

Entités issues de la section *Key Entities* de la spec. Les types sont donnés en TypeScript pour le front. Le backend ne stocke que le fil (JSON opaque) et la dictée (transitoire).

## ChatMessage

Une entrée du fil d'un workspace. Persistée avec le workspace.

| Champ | Type | Règle |
|---|---|---|
| `id` | `string` (UUID) | Généré à la création |
| `role` | `"user" \| "assistant" \| "system"` | `system` pour les erreurs et les résultats d'action |
| `text` | `string` | Non vide. Borné à 4 000 caractères pour l'affichage |
| `createdAt` | `number` (epoch ms) | Horodatage à l'envoi ou à la réception |
| `requestId` | `string \| undefined` | Lie la réponse à sa demande |
| `actionResults` | `ActionResult[] \| undefined` | Présent sur les messages `assistant` ayant produit un lot |

Règle : le fil conserve au plus 200 messages par workspace. Les plus anciens sont supprimés à l'écriture.

## ChatRequest

Un envoi de l'utilisateur. Transitoire en mémoire, sauf son résultat dans le fil.

| Champ | Type | Règle |
|---|---|---|
| `requestId` | `string` (UUID) | Identifie l'annulation |
| `workspaceId` | `string` | Capturé à l'envoi (FR-003), jamais relu depuis l'interface |
| `prompt` | `string` | Non vide après `trim()` (FR-002) |
| `state` | `ChatRequestState` | Voir transitions |

```text
ChatRequestState:
  pending ──► awaiting_confirmation ──► executed
     │                 │                   │
     │                 └──► cancelled      │
     ├──► cancelled                        │
     └──► error ◄──────────────────────────┘ (échec d'une action : lot arrêté, FR-009)
```

- `pending` : processus `copilot` lancé. Envoi désactivé (FR-016).
- `awaiting_confirmation` : le lot contient une fermeture ou suppression. Rien n'est exécuté (clarification 2026-11-27).
- `executed` : toutes les actions ont été lancées, ou le lot s'est arrêté à une erreur (ce cas passe par `error` pour l'affichage).
- `cancelled` : annulation utilisateur. Une réponse tardive est ignorée (FR-017).
- `error` : moteur indisponible, réponse hors format, ou action en échec (FR-018, FR-004).

## ActionCall

Une action proposée par le moteur, après validation.

| Champ | Type | Règle |
|---|---|---|
| `name` | `string` | Doit exister dans le registre (FR-004). Sinon rejet du lot |
| `args` | `Record<string, unknown>` | Validé par le schéma de la commande |
| `index` | `number` | Position dans le lot, pour l'ordre d'exécution |

## ActionResult

Résultat d'un `ActionCall`, affiché dans le fil (FR-009).

| Champ | Type | Règle |
|---|---|---|
| `name` | `string` | Nom de la commande |
| `status` | `"done" \| "failed" \| "not_run" \| "target_missing"` | `not_run` pour les actions après un échec (edge case « lot arrêté ») |
| `message` | `string` | Phrase lisible, ex. « Agent Claude créé dans le workspace Projet A » |
| `cardId` | `string \| undefined` | Carte créée ou touchée, si applicable |

## CommandDefinition

Une capacité du registre (FR-006, FR-007). Ajouter une capacité = déclarer une entrée, sans modifier le cœur du chat.

| Champ | Type | Règle |
|---|---|---|
| `name` | `string` | Unique, `snake_case`. Ex. `create_agent` |
| `description` | `string` | Lue par le moteur. Une phrase, en français |
| `args` | `ArgSpec[]` | Liste de paramètres : nom, type, obligatoire, valeurs possibles |
| `requiresConfirmation` | `(args) => Target[] \| null` | Retourne les cibles à lister si une confirmation est requise, `null` sinon (FR-008) |
| `run` | `(args, ctx) => ActionResult` | Exécute sur le board du workspace de `ctx` |

## Target

Cible d'une confirmation. Affichée dans le dialogue (FR-008).

| Champ | Type | Règle |
|---|---|---|
| `id` | `string` | Identifiant de carte |
| `label` | `string` | Nom affiché (titre de la carte) |
| `kind` | `"agent" \| "note" \| "kanban" \| "image"` | Pour le libellé et l'effet (agent : session arrêtée) |

## WorkspaceChat (persisté)

Fil d'un workspace. Stocké dans la table `workspace_chat`.

| Champ | Type | Règle |
|---|---|---|
| `workspace_id` | `TEXT PRIMARY KEY` | Référence `workspaces.id`. Supprimé avec le workspace (voir Assumptions de la spec) |
| `data` | `TEXT NOT NULL` | JSON : `ChatMessage[]` |
| `updated_at` | `INTEGER NOT NULL` | epoch ms |

Pas de schéma de version en V1 : le JSON est lu tel quel. Une lecture invalide ouvre un fil vide et signale l'erreur, sans effacer les données brutes.

## BoardSnapshot (envoyé à Copilot)

Vue réduite du board, construite à l'envoi. Seuls les champs ci-dessous quittent la machine (FR-019).

```ts
interface BoardSnapshot {
  agents: { id: string; name: string }[];
  cards: { id: string; name: string; kind: "note" | "kanban" | "image" }[];
  groups: { id: string; name: string; rank: number }[]; // listGroups(nodes) de la feature 002 ; rank commence à 1 (FR-026)
}
```

Aucun contenu de carte, aucune sortie de terminal, aucun chemin de dossier.

## Outil (écran Outils)

| Champ | Type | Règle |
|---|---|---|
| `name` | `"copilot" \| "dictation_model" \| "microphone"` | Identifiant stable |
| `state` | `"present" \| "missing" \| "error"` | Affiché dans l'écran (FR-020) |
| `installable` | `boolean` | Vrai pour `dictation_model` seulement |
| `message` | `string \| undefined` | Cause de l'erreur, ou marche à suivre pour Copilot CLI |

## DictationSession (transitoire, backend)

| Champ | Type | Règle |
|---|---|---|
| `state` | `"idle" \| "recording" \| "transcribing"` | Un seul enregistrement à la fois |
| `samples` | `Vec<f32>` (16 kHz mono) | Vidé après transcription. Jamais écrit sur disque (FR-014) |
| `startedAt` | `Instant` | Plafond de 60 s : arrêt automatique et transcription de ce qui a été capté |

Transitions : `idle →(dictation_start)→ recording →(dictation_stop ou plafond)→ transcribing →→ idle`. Un `dictation_start` pendant `recording` est refusé.

## Relations

- Un `Workspace` possède un `WorkspaceChat` (1 à 1) et un board (1 à 1, design workspaces).
- Un `ChatRequest` appartient à un `Workspace` (fixé à l'envoi).
- Un `ChatRequest` produit au plus un lot d'`ActionCall`, et chaque `ActionCall` produit un `ActionResult`.
- Un `CommandDefinition` s'applique à un board via `ctx` ; il ne référence jamais un autre workspace.
