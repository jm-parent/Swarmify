# Guide de validation rapide : Panneau de gestion des agents (005)

Ce guide décrit comment vérifier le panneau de bout en bout dans l'application. Les règles de données sont dans [data-model.md](./data-model.md) et les choix techniques dans [research.md](./research.md).

## Prérequis

- Worktree : `C:\Devs\Swarmify\.worktrees\supervision`, branche `feature/supervision`.
- Dépendances installées (`npm install` déjà fait).
- Pour le scénario « En attente » : hooks activés dans les réglages, et au moins un agent Claude Code, Codex ou Copilot CLI disponible.

## Lancer l'application

```powershell
Set-Location C:\Devs\Swarmify\.worktrees\supervision
npm run tauri dev
```

## Scénarios de validation

### S1. Ajout du panneau (FR-001)

1. Ouvrir le canevas.
2. Ajouter un « panneau des agents » depuis la barre d'ajout ou le menu radial.
3. Attendu : une carte titrée « Gestion des Agents » apparaît, avec les filtres Tous / Actifs / En attente et un message d'état vide si aucun agent n'existe.
4. Recharger l'application. Attendu : le panneau est toujours là (`parseBoard` garde le type `agents-panel`).

### S2. Sections par groupe (FR-003, FR-004)

1. Créer deux groupes (par exemple « Front » et « Back ») et y placer trois agents et un agent.
2. Laisser deux agents hors groupe.
3. Attendu : sections « Front », « Back » puis « Sans groupe » en dernier, chacune avec son nombre d'agents, d'actifs et d'en attente.

### S3. Lignes d'agent (FR-005)

1. Vérifier qu'un agent lancé porte la pastille « Actif ».
2. Vérifier que chaque ligne affiche l'avatar aux initiales, le nom (titre de la carte), le libellé du preset et la pastille.
3. Attendu : aucune ligne d'activité ni de dernière action.

### S4. Filtres et compteurs (FR-006, FR-007, SC-004)

1. Avec des agents actifs, en attente et inactifs, noter les compteurs des filtres.
2. Cliquer « Actifs » : seuls les agents actifs restent, les sections vides disparaissent.
3. Cliquer « En attente » : idem pour les agents en attente.
4. Attendu : chaque compteur correspond au nombre de lignes affichées, et « Tous » est sélectionné au départ.

### S5. Temps réel (FR-009, SC-002)

1. Avec le filtre « En attente » actif, déclencher une demande d'un agent (ask_user pour Copilot CLI, ou équivalent).
2. Attendu : la ligne apparaît sous 2 secondes, sans rechargement, et le compteur passe à jour.
3. Répondre à la demande. Attendu : la ligne disparaît du filtre « En attente ».

### S6. Clic pour centrer (FR-010, SC-005)

1. Éloigner la caméra d'un agent (dix cartes ou plus).
2. Cliquer sa ligne dans le panneau.
3. Attendu : la caméra se centre sur la carte, comme le fait le bandeau.

### S7. Hooks désactivés (FR-008)

1. Désactiver les hooks dans les réglages.
2. Attendu : le compteur « En attente » reste à zéro, et les agents qui attendent apparaissent en « Inactif », comme dans le bandeau.

### S8. Interaction dans la carte (cas limite technique)

1. Faire défiler la liste avec la molette : le canevas ne doit pas zoomer.
2. Glisser le panneau par son en-tête : il se déplace. Un clic sur une ligne ne le déplace pas.

## Vérifications automatiques

```powershell
Set-Location C:\Devs\Swarmify\.worktrees\supervision
npx tsc --noEmit
npx vitest run src/canvas src/settings
```

Attendu : aucune erreur TypeScript, et tous les tests passent. Le bandeau doit avoir le même comportement qu'avant (FR-012), ce que couvrent ses tests existants.
