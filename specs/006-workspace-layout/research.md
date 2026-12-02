# Recherche (Phase 0) : navigation retour et réorganisation

Aucun point « NEEDS CLARIFICATION » ne reste après la clarification de la spec. Les décisions ci-dessous fondent le plan.

## R1. Mécanisme de la vue mémorisée

- **Décision** : un store zustand de module, `src/canvas/viewHistory.ts`, qui contient une seule vue (`Viewport | null`) avec trois actions : `remember(viewport)`, `take()` (lit et vide) et `clear()`. Le bouton « Retour » est visible quand la vue n'est pas `null`.
- **Justification** : les déclencheurs de zoom sont à plusieurs endroits (`ZoomBar`, `useJumpToCard` sur la branche supervision, réorganisation). Un store de module évite de faire passer la vue en props. Il reste hors de `boardStore`, donc il ne déclenche pas l'autosave (`persistence.ts:59` n'écoute que `nodes`), ce qui respecte « non persisté ».
- **Alternatives rejetées** :
  - Champ dans `boardStore` : mélange l'état de vue avec le board sauvegardé.
  - Contexte React : il faudrait un fournisseur au-dessus de `ReactFlow` et des props pour `useJumpToCard`, sans gain.
- **Restauration** : `setViewport(saved, { duration: 200 })` puis `take()`. Un second zoom écrase la vue (un seul niveau, FR-003).
- **Au rechargement** : le store repart vide, donc le bouton est masqué (Assumptions).

## R2. Points de capture de la vue

- **Décision** : capture avant tout cadrage déclenché par l'utilisateur :
  - `ZoomBar` : « 100 % » et « Ajuster » (FR-001).
  - `useJumpToCard` (branche supervision) : clic sur un agent depuis le bandeau ou le panneau (FR-001).
  - Réorganisation : capture avant le cadrage global (FR-009).
- **Non couvert** : la commande `move_camera` du chat. FR-001 ne la liste pas. Point ouvert signalé à l'utilisateur (voir quickstart).

## R3. Mise en page de la réorganisation

- **Décision** : nouveau module pur `src/canvas/groups/workspaceLayout.ts` exposant `layoutWorkspace(nodes): BoardNode[]`.
  1. Blocs : un bloc par groupe (`listGroups`, `groupOps.ts:52`) avec ses agents, plus un bloc « hors groupe » pour les nœuds non-groupe sans `parentId`.
  2. Dans un bloc, la taille de cellule est le max des membres (comme `arrangeGroup`, `groupOps.ts:232`). L'ordre suit la position actuelle : y puis x (FR-005, clarification Q5).
  3. Nombre de colonnes : pour un groupe, `c = ceil(√n)` (3 agents → 2×2, 5 → 3×2), la grille la plus carrée en nombre de cartes (FR-006, `squareColumns`). Pour les cartes hors groupe, `c` est choisi pour que le rectangle soit le plus proche d'un carré **en pixels**, en minimisant `|c·cellW − ceil(n/c)·cellH|` (`columnsFor`).
  4. Le cadre du groupe est dimensionné par `fitGroup` (`groupOps.ts:189`) avec la marge `GROUP_MARGIN`.
  5. Empaquetage en étagères (shelf) : les blocs sont triés par leur coin haut-gauche actuel, puis placés de gauche à droite dans des rangées dont la largeur maximale est choisie parmi les largeurs possibles (pas de `GROUP_MARGIN`, de la plus large au total sur une rangée) : celle dont la boîte englobante est la plus proche d'un écran 16:9 (`|ln((w/h) / (16/9))|` minimal, première retenue à égalité). Un espace `BLOCK_GAP` sépare les blocs. Aucun chevauchement (FR-007).
  6. L'origine est le coin haut-gauche de la boîte englobante actuelle, pour que le résultat reste à l'endroit où était le board.
- **Justification** : une seule passe déterministe. Un bloc se calcule sans toucher aux autres, et le résultat est idempotent (appeler deux fois donne le même résultat), ce qui répond à l'edge case « commande lancée plusieurs fois ».
- **Alternatives rejetées** :
  - Garder `arrangeGroup` tel quel et l'appeler par groupe : ne gère pas les blocs hors groupe ni l'empaquetage entre blocs.
  - Empaquetage 2D complet (MaxRects) : plus de code que le besoin, pas de gain visible sur quelques blocs.
- **Effet de bord** : `arrangeGroup` et le bloc de groupe partagent `squareColumns` (`ceil(√n)`), donc le bouton « Réarranger » du groupe suit la même règle. Les cartes hors groupe gardent la règle en pixels.

## R4. Action partagée et persistance

- **Décision** : action `reorganizeWorkspace()` dans `boardStore.ts`, sur le modèle de `arrangeGroup` (l.347) : calcul, sortie si rien ne change, `checkpoint()`, puis `set({ nodes })`. Le `set` de `nodes` déclenche l'autosave existant (`persistence.ts:59`), donc FR-008 est couvert sans code de persistance.
- **Point d'entrée unique** : dans `Board.tsx`, un hook `useReorganizeWorkspace()` retourne une fonction `reorganize(): boolean`. Elle sert le bouton (via `ZoomBar`) et la commande du chat (via `ChatBar`), ce qui répond à FR-011.
- **Séquence** : si le layout change, `remember(getViewport())`, puis `reorganizeWorkspace()`, puis `fitView({ padding: FIT_PADDING_PX, duration: 200 })` (`zoom.ts`). Le cadrage est planifié après le commit des nœuds (`requestAnimationFrame`) pour lire les nouvelles positions.
- **Board vide** : `layoutWorkspace` renvoie les mêmes nœuds, donc rien n'est modifié, ni mémorisé, ni cadré (User Story 2.4).
- **Annulation** : `checkpoint()` garde Ctrl+Z disponible, comme pour `arrangeGroup`. La spec dit « pas d'annulation prévue », ce qui se lit comme « pas de fonction dédiée ». Point à confirmer avec l'utilisateur.

## R5. Emplacement du bouton « Réorganiser »

- **Décision** : `ZoomBar` (`Panel position="bottom-right"`, `ZoomBar.tsx`), à côté de « 100 % » et « Ajuster », avec « Retour » affiché seulement quand une vue est mémorisée.
- **Justification** : c'est la seule barre de contrôles du canevas (la spec parle de « barre d'outils »). Pas de nouveau composant.
- **Alternative** : `AddBar` (barre d'ajout). Plus logique pour une action de disposition, mais elle sert à créer des éléments. Choix signalé à l'utilisateur.

## R6. Commande du chat

- **Décision** : `register({ name: "reorganize", description, args: [], run })` dans `src/chat/commands.ts`, avec `ChatContext.reorganize: () => boolean`. `ChatBar` passe la fonction reçue de `Board` dans `setChatContext`. Le statut renvoyé est `ok` avec « Workspace réorganisé » si le board a changé, sinon « Rien à réorganiser » (sans erreur).
- **Idempotence** : deux exécutions de suite donnent le même résultat (test de `layoutWorkspace(layoutWorkspace(x)) == layoutWorkspace(x)`).

## R7. FR-012 : pas d'exposition au shell ni à la CLI

- **Vérifié** : `listCommands` et `getCommand` ne sont importés que par `src/chat/chatStore.ts` (l.8, l.88) et `src/chat/commands.ts` (l.38). Rien dans `src-tauri` ne lit le registre. La commande reste donc réservée au chat du workspace, sans code supplémentaire.

## R8. Tests

- Logique pure (vitest, co-localisée) : `workspaceLayout.test.ts` couvre l'absence de chevauchement, le cadre non carré pour 3 agents, le bloc hors groupe séparé, l'idempotence et le board vide.
- `viewHistory.test.ts` couvre `remember` / `take` / `clear` (un seul niveau).
- La commande du chat : un cas dans `commands` (ou `registry.test.ts`) avec un contexte factice.
- Pas de test de React Flow ni de rendu : la validation de l'interface passe par `quickstart.md` et la passe impeccable.
