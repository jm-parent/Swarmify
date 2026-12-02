# Guide de validation : navigation retour et réorganisation

Ce guide décrit comment valider la feature à la main et avec les tests automatiques. Les décisions de conception sont dans [research.md](./research.md), les entités dans [data-model.md](./data-model.md), et le contrat de commande dans [chat-reorganize-command.md](./contracts/chat-reorganize-command.md).

## Prérequis

- Branche `feature/workspace-layout` rebasée sur `feature/supervision` (Assumptions de la spec).
- Dépendances installées (`npm install`) dans le worktree.
- Lancer l'app Tauri en mode dev comme d'habitude pour les scénarios manuels.

## Tests automatiques

```powershell
npm test -- src/canvas/groups/workspaceLayout.test.ts src/canvas/viewHistory.test.ts
npm test -- src/chat
npm run build
```

Couverture attendue :

- `workspaceLayout.test.ts` : pas de chevauchement de blocs ; groupe de 3 agents en grille 2 × 2 ; carte hors groupe dans son bloc ; board vide inchangé ; idempotence.
- `viewHistory.test.ts` : `remember` écrase, `take` vide, `clear` remet à zéro.
- Chat : `reorganize` renvoie `ok` avec le bon message, sur un contexte factice.

## Scénarios manuels

### 1. Retour après un clic sur un agent (User Story 1, SC-001)

1. Ouvrir un board avec plusieurs agents, vue large.
2. Cliquer sur un agent dans le bandeau ou le panneau des agents.
3. Attendu : la vue se cadre sur l'agent, le bouton « Retour » apparaît dans la barre de zoom.
4. Cliquer sur « Retour ». Attendu : la vue initiale est restaurée à l'identique, le bouton disparaît.

### 2. Un seul niveau d'historique (FR-003)

1. Zoomer une première fois (clic sur un agent), puis une seconde fois sur un autre agent.
2. Cliquer sur « Retour ». Attendu : retour à la vue juste avant le second zoom, pas au début.

### 3. Pas de « Retour » au chargement (FR-002, Assumptions)

1. Recharger le workspace. Attendu : aucun bouton « Retour ».

### 4. Réorganisation par bouton (User Story 2, SC-002)

1. Board avec un groupe de 3 agents, un groupe de 5 agents et 2 cartes hors groupe.
2. Cliquer sur l'icône « Réorganiser » de la barre d'outils de droite.
3. Attendu : chaque groupe est un bloc en grille, sans chevauchement, les cartes hors groupe forment un bloc séparé. Le groupe de 3 forme une grille 2 × 2. La vue se cadre sur le workspace entier, et « Retour » revient à la vue d'avant.
4. Ouvrir la barre de zoom et la regarder : le bouton « Retour » est visible.

### 5. Persistance (FR-008, SC-003)

1. Après la réorganisation, recharger le workspace. Attendu : les positions réorganisées sont identiques.

### 6. Board vide (User Story 2.4)

1. Sur un board vide, cliquer sur « Réorganiser ». Attendu : aucune erreur, aucun changement, pas de bouton « Retour » créé.

### 7. Terminaux non interrompus (FR-007)

1. Lancer un agent dans un terminal, afficher une sortie continue.
2. Réorganiser. Attendu : le processus continue, seule la position de la carte change.

### 8. Commande du chat (User Story 3, SC-004)

1. Dans le chat du workspace, taper la commande `reorganize`.
2. Attendu : même résultat que le bouton. Un message de confirmation apparaît.
3. Relancer la commande. Attendu : aucun changement, message « Rien à réorganiser. ».

### 9. Pas d'accès depuis le shell des agents (FR-012)

1. Vérifier qu'aucune commande `reorganize` n'est proposée au shell des agents ni à la CLI Tauri. Le registre n'est lu que par le chat.

### 10. Passe de design

Après l'implémentation, lancer la passe `impeccable` sur les boutons « Retour » et « Réorganiser » et sur le cadrage, avant la revue de code (règle du dépôt).
