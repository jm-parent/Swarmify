# Guide de validation : tableau de bord des actions PR (013)

Entrées : [spec.md](./spec.md), [data-model.md](./data-model.md), [research.md](./research.md).

## Prérequis

- Branche `013-dashboard-actions` (worktree dédié) à jour de `main`.
- Dépendances installées (`npm install`) et toolchain Rust pour Tauri.
- Compte GitHub `jm-parent` actif (`gh auth status`). Les appels à GitHub échouent avec un autre compte.
- Un workspace Swarmify avec au moins une PR ayant une review (en cours ou terminée) et, si possible, une correction.

## Vérifications automatiques

```powershell
npm test                      # vitest : modèle, store, panneau, animations sans mouvement
npm run build                 # tsc + vite build
cd src-tauri; cargo test; cd ..   # mergeOutcome : aller-retour et lecture sans le champ
```

## Scénarios manuels

### S1 : action en cours visible (User Story 1, SC-001)

1. Lancer une review sur une PR.
2. Ouvrir le tableau de bord depuis le menu radial.
3. Attendu : l'action apparaît dans « En cours » avec PR, groupe, étape et durée. Une étape vide n'est jamais affichée.

### S2 : mise à jour sans rafraîchissement (SC-002)

1. Pendant S1, attendre la fin de la review.
2. Attendu : l'étape change à l'écran en moins de 2 s, sans recharger. La sélection, le filtre et la position de défilement sont conservés.

### S3 : aucune action (User Story 1, scénario 3)

1. Ouvrir le tableau de bord sur un workspace sans action en cours.
2. Attendu : un état vide explicite, pas d'écran blanc.

### S4 : détail d'une action terminée (User Story 2)

1. Sélectionner une action avec des constats et des cycles.
2. Attendu : constats par sévérité, fichier et statut ; cycles utilisés sur 2 ; fils résolus et en attente ; erreurs.
3. Cliquer sur le lien GitHub. Attendu : la PR ou le commentaire s'ouvre dans le navigateur.

### S5 : historique et filtres (User Story 3)

1. Ouvrir l'historique avec au moins trois actions de natures différentes.
2. Attendu : tri du plus récent au plus ancien, verdict et durée visibles.
3. Filtrer sur « En erreur » : seule l'action en erreur reste, avec son message dans la liste.
4. Changer de dépôt : le filtre d'état est conservé.

### S6 : canvas sans cartes de rapport (User Story 4, SC-005)

1. Ouvrir un canvas qui contenait des cartes « Rapport PR » et « Avancement PR ».
2. Attendu : aucune de ces cartes n'est affichée.
3. Vérifier dans le tableau de bord que la review correspondante est présente avec son rapport.
4. Vérifier que le fichier du canvas n'a pas été réécrit (FR-011 : masquage au rendu, sans toucher au fichier).

### S7 : réduction des mouvements

1. Activer « réduire les animations » dans le système.
2. Attendu : l'interface reste utilisable, les états changent sans animation.

### S8 : cas limites

- Action sans étape connue : libellé « En attente de démarrage ».
- PR fermée pendant une action : l'action reste visible, statut « PR fermée ».
- Connexion GitHub perdue : dernière valeur connue avec horodatage, la carte n'est pas vidée.
- Review sans rapport : action affichée avec « rapport indisponible ».
- Review ignorée (`dismissed`) : visible, marquée « rapport ignoré ».

## Passe de finition

Après l'exécution et avant la revue de code, lancer la passe `impeccable` sur les composants du panneau (constitution, section « Passe front »).
