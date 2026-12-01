# Modèle de données : Panneau de gestion des agents (005)

Le panneau ne persiste aucune donnée propre. Il lit le canevas existant et produit une vue dérivée. La seule donnée nouvelle est une valeur de type de carte dans le fichier de board.

## 1. Carte « panneau » (persistée)

Stockée comme un nœud du board (`src/canvas/boardFile.ts`, `parseBoard`).

| Champ | Valeur | Règle |
|-------|--------|-------|
| `type` | `"agents-panel"` | Doit figurer dans `CARD_TYPES`, sinon `parseBoard` ignore le nœud |
| `data.title` | `"Gestion des Agents"` par défaut | Éditable comme les autres cartes |
| `data.status` | `"idle"` | Non utilisé. Le panneau n'a pas d'état supervisé |
| `parentId` | absent | Le panneau est un nœud de premier niveau, pas membre d'un groupe |

Création : `createCard("agents-panel", position, takenTitles)` dans `src/canvas/boardStore.ts`. Le titre par défaut ne passe pas par `pickAgentName`.

## 2. Ligne d'agent (dérivée, non persistée)

Produite par `agentsPanelModel.ts` à partir d'une carte de type `agent`, de son signal et de `hooksEnabled`.

| Champ | Source | Règle |
|-------|--------|-------|
| `cardId` | `node.id` | Clé de React et cible du centrage |
| `name` | `node.data.title` | Affiché tel quel (FR-005) |
| `initials` | dérivé de `name` | Première lettre des deux premiers mots, en majuscules. Un seul mot : deux premières lettres. Vide : `?` |
| `presetLabel` | `PROVIDERS` (`src/canvas/providers.tsx`) | Libellé du preset (Claude Code, Codex, Copilot CLI, Shell seul) |
| `effectiveStatus` | `agentSupervisionState(card, signal, hooksEnabled)` | `"waiting"`, `"active"`, `"error"` ou `"idle"` |
| `stateView` | `cardStateView(effectiveStatus, hooksEnabled)` | Libellé de la pastille et ton |
| `groupId` | `node.parentId` | Absent : section « Sans groupe » |

Ordre des lignes dans une section : en attente, puis actif, puis erreur, puis inactif, puis nom (ordre alphabétique, insensible à la casse).

## 3. Section (dérivée)

| Champ | Règle |
|-------|-------|
| `key` | identifiant du groupe, ou `"none"` pour « Sans groupe » |
| `title` | titre du groupe ; « Sans groupe » pour la dernière section |
| `rows` | lignes de la section, après filtrage |
| `counts` | `{ total, active, waiting }` calculés sur les lignes **affichées** de la section, après filtrage (SC-004) |

Règles :
- Les sections suivent l'ordre des groupes du canevas. « Sans groupe » est toujours en dernier.
- Un agent dont `groupId` ne correspond à aucun groupe existant tombe dans « Sans groupe » (edge case de la spec).
- Une section sans ligne visible après filtrage n'est pas affichée (FR-007).

## 4. Filtre (état local)

- Type : `"all" | "active" | "waiting"`.
- Valeur initiale : `"all"`.
- Portée : `useState` dans `AgentsPanelCard`. Pas de store, pas de fichier de board.

Règles de filtrage :

| Filtre | Lignes conservées |
|--------|-------------------|
| `all` | toutes |
| `active` | `effectiveStatus === "active"` |
| `waiting` | `effectiveStatus === "waiting"` |

Les compteurs des filtres sont calculés sur l'ensemble des agents, sans filtre appliqué : `Tous (total)`, `Actifs (active)`, `En attente (waiting)`.

États vides (FR-011, spec Edge Cases) :
- Aucun agent sur le canevas : message « Aucun agent sur ce canevas ».
- Filtre actif sans aucune ligne : message « Aucun agent dans ce filtre ».
- Dans les deux cas, les filtres et leurs compteurs restent visibles.

## 5. Comptage et cohérence avec le bandeau

- `waiting` vaut zéro quand `hooksEnabled` est faux (FR-008). Ce comportement vient de `agentSupervisionState`, qui reprend la règle de `classify` (`src/canvas/supervision/deriveSupervision.ts`).
- `running` compte comme « Actif », comme dans le bandeau (commit `1873518`).
- Une carte agent sans signal utilisable est `"idle"` (règle `usableSignal`, qui ignore les signaux antérieurs à `launchedAt`).

## 6. Transitions d'état

Le panneau n'a pas de machine d'état propre. Il se met à jour à chaque changement de `nodes`, `signals` ou `launchedAt` dans le store (FR-009). Les seules transitions visibles sont celles des agents, décrites par la spec 004 :

```text
idle ──launch──▶ running ──ask_user──▶ waiting ──answer──▶ running
                   │                                  │
                   └──stop──▶ idle ◀──────────────────┘
error : signal d'erreur, hors filtres « Actifs » et « En attente » (FR-007)
```
