# Modèle de données : roster d'agents (015)

Il n'y a pas de nouvelle table ni de nouveau fichier de roster. Les entités ci-dessous sont des champs ajoutés à l'existant (voir [research.md](./research.md), points 1 et 3).

## Personne (`CardData` d'une carte agent)

Champs ajoutés à `CardData` dans `src/canvas/types.ts` :

| Champ | Type | Règle |
|---|---|---|
| `personId` | string | Identifiant ASCII stable, `[a-z0-9-]+`. Généré une fois. Seul il sert aux chemins de fichiers. |
| `displayName` | string | Prénom affiché, avec accents et suffixe possible (« Léo 2 »). Peut changer, jamais dans un chemin. |
| `assignment` | `"libre" \| "en mission"` | Axe 1 de FR-018. Passe à « en mission » quand la personne reçoit un brief. |
| `status` | `CardStatus` (existant, `src/canvas/types.ts:15`) | Axe 2 de FR-018 : `running`, `waiting`, `idle`, `error`. Champ déjà présent, pas de nouveau champ. Lu à partir du processus PTY et des fichiers de résultat. |
| `role` | `"orchestrateur" \| "architecte" \| "reviewer" \| "dev"` | Rôle de la mission en cours. Vide quand libre. Le logo n'est affiché que pour orchestrateur et architecte. |
| `statusLine` | string \| absent | Dernière ligne de `status/<personId>.md`. Absent : ligne neutre (FR-018). |

Règles :
- `personId` est unique dans le workspace. Une collision lève une erreur avant création.
- Supprimer la carte supprime la personne. Son journal `logs/<personId>.log` et son `status/` sont supprimés avec elle (FR-020).
- `displayName` suit la règle de suffixe (FR-012) : premier prénom libre du pool, sinon `<prénom> <n>` avec `n >= 2` minimal.

## Mission

Pas de type dédié. Une mission est la paire `(reviewId, role)` déjà portée par `OrchestratorRole` (`types.ts`) et par `correction: { reviewId, role }` (`src/chat/commands.ts:471`). Une personne a au plus une mission active à la fois.

## Journal CLI

- Fichier : `<app_data>/workspaces/<workspaceId>/logs/<personId>.log` (chemin exact dans [contracts/file-contracts.md](./contracts/file-contracts.md)).
- Taille : plafonnée à 1 Mio, avec un seuil de réécriture à 2 Mio.
- Contenu : octets bruts du PTY, plus une ligne par changement d'affectation ou de statut (FR-009).

## Transitions d'état

```
libre --(reçoit un brief)--> en mission (assignment)
en mission --(résultat écrit)--> libre
status : running --(fin du processus)--> idle, ou error si échec ; waiting pendant une attente de saisie
```

Un agent `libre` garde sa session CLI et son historique. Une nouvelle mission le relance avec `pendingLaunch` (voir research.md, point 6).
