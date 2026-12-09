# Feature Specification: Archivage des corrections depuis le tableau de bord

**Feature Branch**: `014-archive-corrections`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "Pouvoir archiver par l'humain les corrections qui ne sont plus d'actualité, depuis le tableau de bord, au lieu de déplacer les dossiers à la main. Choix retenus : déplacer le dossier vers un dossier d'archive ; tous les états ; bouton dans le tableau de bord."

**Dépendances** : features 012 (correction et merge automatique), 013 (tableau de bord des actions PR), toutes deux mergées sur `main`.

## Contexte

Les corrections terminées, arrêtées ou interrompues restent dans l'espace de travail de l'application. Les corrections arrêtées ou interrompues apparaissent comme des blocages dans le tableau de bord, même lorsqu'elles ne sont plus d'actualité. Aujourd'hui, seul un déplacement manuel des dossiers permet de les retirer. Cette feature permet à l'utilisateur humain de faire ce nettoyage lui-même, depuis l'application.

## Clarifications

### Session 2026-12-08

- Q: Les actions au statut « en erreur » et « PR fermée » doivent-elles être archivables, en plus de `arrêtée`, `interrompue` et `terminée` ? → A: Oui (option A). Archivables : `arrêtée`, `interrompue`, `terminée`, `en erreur`, `PR fermée` (hors correction en cours : « arrêter d'abord »). Non archivables : `en attente`, `en cours`, et une correction au statut `alerte` (non archivable en v1).
- Q: Les revues sans correction associée peuvent-elles être archivées ? → A: Non en v1 (option A). Seules les corrections sont archivables. Une revue sans correction reste visible.
- Q: Que devient la carte du canvas d'une correction archivée ? → A: Elle est retirée du canvas (option A). Les nœuds de rapport PR (`pr-report`) sont conservés, même après archivage : seuls les nœuds d'agent sont retirés.
- Q: Le dossier d'archive est-il fixe ou configurable ? → A: Configurable dans les paramètres de l'application (option B). La valeur par défaut est `Bureau\swarmify-archive\`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Archiver une action depuis le tableau de bord (Priority: P1)

L'utilisateur ouvre le tableau de bord, repère une correction qui n'est plus d'actualité (blocage interrompu, arrêté, terminé, en erreur, ou PR fermée), clique sur « Archiver », confirme, et la correction disparaît du tableau de bord. Le dossier de la correction est déplacé vers le dossier d'archive, dont le chemin est affiché à l'utilisateur.

**Why this priority**: c'est le besoin exprimé. Sans ce bouton, le nettoyage reste manuel et risqué.

**Independent Test**: sur une correction `interrompue` de test, cliquer sur « Archiver », confirmer, vérifier que le dossier n'est plus dans l'espace de travail, qu'il est dans le dossier d'archive, et que l'action n'apparaît plus dans le tableau de bord.

**Acceptance Scenarios**:

1. **Given** une correction `interrompue` affichée comme blocage, **When** l'utilisateur clique sur « Archiver » et confirme, **Then** le dossier de la correction est déplacé vers le dossier d'archive et l'action disparaît du tableau de bord.
2. **Given** une correction `arrêtée`, **When** l'utilisateur archive, **Then** le même comportement s'applique.
3. **Given** une correction `terminée`, `en erreur` ou `PR fermée` (hors correction en cours) dans le tableau de bord, **When** l'utilisateur archive, **Then** le même comportement s'applique.
4. **Given** l'utilisateur clique sur « Archiver », **When** la boîte de confirmation s'affiche, **Then** il peut annuler, et rien n'est déplacé.

---

### User Story 2 - Ne pas archiver une action en cours (Priority: P1)

Une action `en attente` ou `en cours` ne peut pas être archivée. Le bouton est absent ou désactivé, avec une indication qu'il faut d'abord arrêter l'action.

**Why this priority**: déplacer un dossier pendant qu'un agent écrit dedans corromprait la correction.

**Independent Test**: sur une correction `en cours`, vérifier que le bouton « Archiver » n'est pas actionnable et qu'une tentative directe via la commande est refusée sans rien déplacer.

**Acceptance Scenarios**:

1. **Given** une correction `en cours`, **When** le tableau de bord l'affiche, **Then** « Archiver » est absent ou désactivé, avec l'indication « arrêter d'abord ».
2. **Given** une correction `en attente`, **When** une archive est demandée, **Then** elle est refusée et aucun dossier n'est déplacé.

---

### User Story 3 - Retrouver ce qui a été archivé (Priority: P2)

Après une archive, l'utilisateur voit le chemin du dossier d'archive, pour pouvoir restaurer un dossier en le déplaçant à la main si besoin.

**Why this priority**: l'archive doit rester réversible en pratique, sans fonctionnalité de restauration dans cette version.

**Independent Test**: archiver une action, vérifier que le message affiche le chemin complet du dossier déplacé, puis que ce dossier existe à cet emplacement.

**Acceptance Scenarios**:

1. **Given** une archive réussie, **When** le message de confirmation s'affiche, **Then** il indique le chemin complet du dossier archivé.

---

### Edge Cases

- Que se passe-t-il si un dossier du même identifiant existe déjà dans le dossier d'archive ? L'archive est refusée avec un message explicite, et le dossier source reste en place.
- Que se passe-t-il si le dossier d'archive configuré est inexistant, non accessible ou invalide ? L'archive est refusée avec un message explicite, et rien n'est déplacé.
- Que se passe-t-il si le déplacement échoue (dossier verrouillé, droits) ? L'action reste dans le tableau de bord, un message d'erreur est affiché, et aucun dossier n'est perdu (copie puis suppression, jamais suppression seule).
- Que se passe-t-il si le dossier d'archive n'existe pas encore ? Il est créé au premier archivage.
- Que se passe-t-il si la carte du canvas pointe vers une correction archivée ? Le nœud de correction est retiré du canvas. L'application ne plante pas et n'affiche pas d'erreur bloquante.
- Que se passe-t-il si Swarmify redémarre après une archive ? Le dossier archivé n'est plus dans l'espace de travail, donc le balayage de redémarrage ne le voit plus.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le tableau de bord MUST proposer « Archiver » sur chaque correction dont le statut est `arrêtée`, `interrompue`, `terminée`, `en erreur` ou `PR fermée`, sauf lorsqu'une correction est encore en cours sur cette PR fermée (cas traité par FR-002). Une correction au statut `alerte` (affichée « en cours ») n'est pas archivable dans cette version. Une revue sans correction n'est pas archivable dans cette version.
- **FR-002**: Le tableau de bord MUST NOT permettre d'archiver une action `en attente` ou `en cours`. Il MUST afficher la raison (« arrêter d'abord »).
- **FR-003**: Une archive MUST demander une confirmation explicite avant tout déplacement.
- **FR-004**: Une archive MUST déplacer le dossier complet de la correction (fichiers de correction et de revue inclus) vers le dossier d'archive, et ne rien supprimer.
- **FR-005**: Le dossier d'archive MUST être configurable dans les paramètres de l'application. Sa valeur par défaut est `Bureau\swarmify-archive\`. Il est créé s'il est absent. Chaque dossier archivé y garde son identifiant de revue comme nom.
- **FR-006**: Une archive MUST refuser de remplacer un dossier déjà présent dans le dossier d'archive, avec un message explicite.
- **FR-007**: En cas d'échec du déplacement, le dossier source MUST rester intact et l'action MUST rester visible avec un message d'erreur.
- **FR-008**: Après une archive réussie, l'action MUST disparaître du tableau de bord sans rechargement, et le message de confirmation MUST afficher le chemin complet du dossier archivé.
- **FR-009**: Le démarrage de Swarmify MUST ignorer les dossiers archivés (ils ne sont plus dans l'espace de travail).
- **FR-010**: Cette version MUST NOT inclure de fonction de restauration. La restauration se fait par déplacement manuel du dossier.

### Key Entities

- **Correction archivée** : une correction dont le dossier a été déplacé vers le dossier d'archive. Elle n'est plus lue par l'application.
- **Dossier d'archive** : dossier configurable (par défaut `Bureau\swarmify-archive\`), qui contient un sous-dossier par correction archivée.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: l'utilisateur archive une correction terminée, interrompue, arrêtée, en erreur ou PR fermée (hors correction en cours) en deux clics (« Archiver », puis « Confirmer »).
- **SC-002**: 100 % des archives réussies laissent le dossier source absent de l'espace de travail et présent dans le dossier d'archive, sans perte de fichier.
- **SC-003**: aucune action `en attente` ou `en cours` ne peut être archivée depuis l'interface.
- **SC-004**: l'action archivée disparaît du tableau de bord en moins de 2 secondes (intervalle de rafraîchissement existant).
- **SC-005**: un échec de déplacement n'efface aucune donnée et affiche un message d'erreur dans 100 % des cas testés.

## Assumptions

- « Toutes les corrections » signifie les états terminés ou bloqués (`arrêtée`, `interrompue`, `terminée`, `en erreur`, `PR fermée`), voir la clarification du 2026-12-08.
- Le dossier d'archive est configurable dans les paramètres de l'application. La valeur par défaut est `Bureau\swarmify-archive\`. Le lieu de stockage du réglage est décidé au plan.
- Les dossiers archivés ne sont pas supprimés : l'utilisateur peut les déplacer à la main pour restaurer.
- Le tableau de bord (feature 013) reste le seul point d'entrée. Pas de bouton sur les cartes du canvas dans cette version.
