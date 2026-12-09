# Guide de validation : roster d'agents (015)

Scénarios à jouer à la main une fois la feature implémentée. Chaque étape renvoie aux décisions de [research.md](./research.md) et aux contrats de [contracts/file-contracts.md](./contracts/file-contracts.md).

## Prérequis

```powershell
npm install
npm run tauri dev
```

Un workspace avec une PR affectée à une revue. Pour la partie CLI, un CLI installé (Copilot CLI par défaut).

Sous Windows, les scripts shell passent par `"C:\Program Files\Git\bin\bash.exe"`, pas par `bash` (WSL).

## Scénario 1 : recrutement de l'orchestrateur et de l'architecte

1. Démarrer une revue sur la PR.
2. Attendre la création des cartes.

Attendu : l'orchestrateur et l'architecte ont un prénom du pool (FR-004), pas « orchestrateur » ni « architecte ». Leur `personId` est ASCII (`[a-z0-9-]+`). Le dossier de la revue contient `briefs/<personId>.md` pour chacun.

## Scénario 2 : pool épuisé

Créer des cartes agent jusqu'à épuiser le pool, dans un workspace de test.

Attendu : le prénom suivant est `<prénom> 2`, puis `<prénom> 3`, etc. (FR-012). Aucun `personId` ne contient d'espace ni d'accent.

## Scénario 3 : réutilisation dans un cycle

1. Laisser un reviewer finir sa revue.
2. Lancer un contrôle de correction.

Attendu : le reviewer libre est relancé avec sa session et son historique. Aucune nouvelle carte n'est créée tant qu'une personne est libre (FR-006).

## Scénario 4 : menu radial, brief et historique

1. Clic droit sur une carte agent.
2. Choisir « Voir le brief ».
3. Rouvrir le menu, choisir « Voir l'historique CLI ».

Attendu : le menu est radial, comme celui du workspace (FR-019, FR-020). Le brief s'affiche en lecture seule dans une modale. L'historique CLI s'affiche dans une modale, et se met à jour pendant que le CLI tourne.

## Scénario 5 : journal et plafond

1. Faire tourner un CLI qui produit beaucoup de sortie (par exemple `rtk proxy npm test` sur un gros projet).
2. Vérifier la taille de `<app_data_dir>/workspaces/<id>/logs/<personId>.log`.
3. Supprimer la carte.

Attendu : le fichier ne dépasse pas 2 Mio et garde les 1 Mio les plus récents. Après suppression de la carte, le fichier et `status/<personId>.md` sont supprimés (FR-020).

## Scénario 6 : statut sur la carte

Attendu : la carte affiche deux axes, affectation (libre / en mission) et état terminal (FR-018). Sur le board, seule la couleur change. Chaque changement d'affectation apparaît comme une ligne dans l'historique CLI (FR-009).

## Vérifications automatisées

```powershell
npm run test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

Les tests de `review_correction.rs` qui écrivent `briefs/orchestrateur.md` doivent passer à `briefs/<personId>.md`.
