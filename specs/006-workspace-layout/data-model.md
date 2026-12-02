# Modèle de données : navigation retour et réorganisation

Ces entités sont en mémoire. Aucune nouvelle clé n'entre dans le fichier de board, à l'exception des positions déjà stockées.

## SavedView (vue mémorisée)

Stockée dans le store `viewHistory.ts`, non persistée.

| Champ | Type | Règle |
|-------|------|-------|
| `x` | number | Décalage horizontal du canevas (`Viewport.x`) |
| `y` | number | Décalage vertical (`Viewport.y`) |
| `zoom` | number | Niveau de zoom, entre `MIN_ZOOM` et `MAX_ZOOM` (`zoom.ts`) |

- **Unicité** : au plus une vue à la fois (FR-003). `remember` écrase la précédente.
- **Consommation** : `take()` lit puis vide la vue. Le bouton « Retour » disparaît après usage (FR-002).
- **Cycle de vie** : créée à chaque zoom utilisateur ou réorganisation qui modifie le board ; vidée au rechargement ; vidée au changement de workspace (effet de `BoardCanvas` sur `workspaceId`).
- **Transitions** :
  - `vide` → `mémorisée` : premier zoom, ou réorganisation qui change le board.
  - `mémorisée` → `mémorisée` : nouveau zoom (la vue précédente est remplacée).
  - `mémorisée` → `vide` : clic sur « Retour » ou rechargement.

## LayoutBlock (bloc de réorganisation)

Calculé en mémoire par `workspaceLayout.ts`, jamais stocké.

| Champ | Type | Règle |
|-------|------|-------|
| `kind` | `"group" \| "ungrouped"` | `group` pour un cadre de groupe ; `ungrouped` pour les cartes sans `parentId` |
| `groupId` | string \| undefined | Présent si `kind = "group"` |
| `memberIds` | string[] | Ordonnés par position actuelle (y puis x) |
| `cols` | number | Colonnes : `ceil(√n)` pour un groupe ; règle en pixels pour les cartes hors groupe (R3) |
| `width`, `height` | number | Taille du bloc, cadre de groupe inclus (`fitGroup`) |
| `origin` | `{x, y}` | Coin haut-gauche attribué par l'empaquetage en étagères |

- **Invariants** :
  - Chaque nœud non-groupe appartient à exactement un bloc (un membre de groupe ou un nœud hors groupe).
  - Les blocs ne se chevauchent pas : deux blocs quelconques sont séparés d'au moins `BLOCK_GAP`.
  - Un groupe vide garde une boîte minimale (`minimumGroupSize`, `groupOps.ts:209`).
  - Les positions des membres d'un groupe restent relatives au cadre (convention de `groupOps.ts:73`).
- **Ordre de l'empaquetage** : coin haut-gauche actuel du bloc (y puis x). Ce tri rend le résultat stable à chaque appel.

## ReorganizeResult (résultat d'une réorganisation)

Valeur de retour de `reorganize(): boolean`, utilisée par la commande du chat.

| Valeur | Sens |
|--------|------|
| `true` | Le board a changé : vue mémorisée, nouvelles positions enregistrées, cadrage global |
| `false` | Rien à faire (board vide ou disposition déjà identique) : aucun changement, aucune vue mémorisée |

## Relations avec l'existant

- `BoardNode` (`src/canvas/types.ts`) : le champ `parentId` et la position relative sont réutilisés. Aucun nouveau champ.
- `CardData.collapsed` (`types.ts:44`) : hors périmètre, non lu par cette feature.
