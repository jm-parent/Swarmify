# Démarrage rapide : valider les modules GitHub

**Date** : 2026-12-01 | **Plan** : [plan.md](./plan.md) | **Contrat** : [contracts/tauri-commands.md](./contracts/tauri-commands.md)

Ce guide décrit les scénarios à rejouer à la main une fois la feature implémentée. Les scénarios automatisés (Vitest, `cargo test`) sont listés dans [plan.md](./plan.md#testing).

## Prérequis

1. `gh` installé et connecté à github.com (`gh auth status` affiche le compte).
2. Un dossier de workspace dont le remote `origin` pointe vers github.com. Le repo de Swarmify (`jm-parent/Swarmify`) convient.
3. Un second dossier sans remote GitHub, pour tester la saisie manuelle.
4. Lancer l'app en mode dev : `npm run tauri dev`.

## Scénarios

### 1. Liste des issues (US1)
- Ajouter un module Issues depuis le workspace relié à GitHub.
- Attendu : la liste des issues ouvertes s'affiche, la plus récente en premier. Chaque ligne montre numéro, titre, état, auteur, date.
- Cliquer sur une ligne : la page de l'issue s'ouvre dans le navigateur.

### 2. Liste des PR (US2)
- Ajouter un module Pull requests dans le même workspace.
- Attendu : les PR ouvertes s'affichent, sans issues mélangées. Le clic ouvre la PR.

### 3. Saisie manuelle (FR-005)
- Ajouter un module Issues dans le workspace sans remote GitHub.
- Attendu : le module demande owner/repo. Saisir `jm-parent/Swarmify` : la liste s'affiche.

### 4. Unicité (US3)
- Avec un module Issues présent, ouvrir le menu d'ajout.
- Attendu : l'entrée Issues est désactivée, avec « déjà présent ». Pull requests reste disponible.
- Supprimer le module Issues, puis en ajouter un : l'ajout réussit.

### 5. Filtre et actualisation (US4)
- Passer le filtre à « fermés » : seules les issues fermées s'affichent.
- Fermer une issue sur GitHub, puis cliquer sur actualiser : elle disparaît de « ouverts » et apparaît dans « fermés ».

### 6. Changement de repo (FR-018)
- Depuis le module, changer le repo pour un autre accessible.
- Attendu : la liste et le repo changent, le filtre et la position sont conservés.

### 7. Persistance (FR-016, FR-017)
- Redémarrer l'app. Attendu : les modules, leur repo, leur filtre et leur position sont restaurés.

### 8. Erreurs (FR-015, SC-005)
- Repo inexistant (ex. `jm-parent/introuvable`) : message « Repo introuvable », le reste du board reste utilisable.
- Non connecté : dans le shell qui lance l'app, `$env:GH_TOKEN="invalide"` puis `npm run tauri dev`. Cette variable ne vaut que pour ce processus, la vraie session `gh` n'est pas touchée. Attendu : message de connexion, liste vide.
- Hors ligne : couper le réseau et actualiser. Attendu : message « GitHub est injoignable ».

### 9. Auto-refresh (FR-013, SC-004)
- Un module affiché, changer un état sur GitHub, attendre 5 minutes sans rien faire : la liste se met à jour.

## Critères de réussite

Tous les scénarios donnent le résultat attendu, sans erreur dans la console de dev, et l'app reste utilisable pendant les erreurs.
