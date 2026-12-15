# Feature Specification: Tableau de bord des actions PR

**Feature Branch**: `013-dashboard-actions`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "Écran de dashboard avec tous les détails des actions réalisées et en cours sur les PR (Review et Dev), pour que l'utilisateur humain suive les actions. Design animé, moderne, fluide (anime.js). Retirer la carte de rapport de PR et la carte d'avancement : tout passe dans le dashboard."

**Dépendances** : features 008 (carte de rapport PR), 009 (dispatch des reviews), 011 (publication des commentaires), 012 (correction et merge automatique), toutes mergées sur `main`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Voir les actions PR en cours (Priority: P1)

L'utilisateur ouvre le tableau de bord et voit, en tête, toutes les actions PR encore en cours : review, correction par le dev, contrôle, merge. Pour chaque action il voit la PR concernée, le groupe, l'étape courante, l'heure de début et la durée écoulée. Les changements d'étape arrivent sans qu'il ait à rafraîchir.

**Why this priority**: c'est la question principale de l'utilisateur humain : « qu'est-ce qui tourne en ce moment, et où en est-on ? ». Sans cela, le dashboard n'apporte rien au canvas.

**Independent Test**: lancer une review sur une PR, ouvrir le tableau de bord pendant son exécution, vérifier que l'action apparaît avec son étape, puis que l'étape change à l'écran sans rechargement.

**Acceptance Scenarios**:

1. **Given** une review est en cours sur une PR, **When** l'utilisateur ouvre le tableau de bord, **Then** l'action apparaît dans la section « En cours » avec la PR, le groupe, l'étape courante et la durée écoulée.
2. **Given** une action est affichée comme en cours, **When** son étape change côté Swarmify, **Then** le tableau de bord reflète la nouvelle étape sans action de l'utilisateur.
3. **Given** aucune action n'est en cours, **When** l'utilisateur ouvre le tableau de bord, **Then** la section « En cours » affiche un état vide explicite, et non un écran blanc.

---

### User Story 2 - Consulter le détail d'une action (Priority: P2)

L'utilisateur sélectionne une action, en cours ou terminée, et ouvre son détail : constats par sévérité, décisions prises, cycles de correction utilisés (sur la limite de quatre), fils de discussion résolus ou en attente, erreurs éventuelles. Il peut ouvrir la PR et les commentaires GitHub associés en un clic.

**Why this priority**: le détail répond à « pourquoi cette décision a été prise » et permet de vérifier le travail des agents sans aller dans chaque carte du canvas.

**Independent Test**: sélectionner une action terminée ayant plusieurs constats, vérifier que le détail liste les constats, les cycles et les fils, puis ouvrir la PR GitHub depuis le détail.

**Acceptance Scenarios**:

1. **Given** une action avec des constats, **When** l'utilisateur ouvre son détail, **Then** chaque constat apparaît avec sa sévérité, son fichier et son statut (corrigé, écarté, en attente).
2. **Given** une action ayant utilisé des cycles de correction, **When** l'utilisateur consulte le détail, **Then** le nombre de cycles utilisés et la limite apparaissent.
3. **Given** un détail ouvert, **When** l'utilisateur active le lien GitHub, **Then** la PR ou le commentaire s'ouvre dans le navigateur.

---

### User Story 3 - Consulter l'historique des actions réalisées (Priority: P2)

L'utilisateur parcourt la liste des actions terminées, triées par date de fin, avec le verdict, le nombre de constats, le résultat du merge et la durée. Il peut filtrer par état (en cours, terminé, en erreur), par dépôt et par groupe de canvas.

**Why this priority**: l'utilisateur veut suivre ce qui a été fait sur l'ensemble des PR, pas seulement la session en cours.

**Independent Test**: avoir au moins trois actions terminées de natures différentes (review, correction, merge), appliquer un filtre par état et par dépôt, vérifier que la liste ne garde que les actions correspondantes.

**Acceptance Scenarios**:

1. **Given** des actions terminées, **When** l'utilisateur ouvre l'historique, **Then** elles apparaissent triées de la plus récente à la plus ancienne, avec verdict et durée.
2. **Given** une action en erreur, **When** l'utilisateur filtre sur « En erreur », **Then** seule cette action apparaît, avec le message d'erreur visible dans la liste.
3. **Given** un filtre actif, **When** l'utilisateur change de dépôt, **Then** la liste se met à jour et conserve le filtre d'état.

---

### User Story 4 - Canvas sans cartes de rapport ni d'avancement (Priority: P3)

Les cartes « Rapport PR » et « Avancement PR » ne sont plus créées ni affichées sur le canvas. Les informations qu'elles portaient sont accessibles dans le tableau de bord. Les reviews déjà réalisées restent consultables.

**Why this priority**: c'est la conséquence du déplacement de l'information ; elle ne doit venir qu'une fois le tableau de bord en place pour éviter une perte de visibilité.

**Independent Test**: ouvrir un canvas contenant d'anciennes cartes de rapport et d'avancement, vérifier qu'aucune ne s'affiche, puis retrouver la review correspondante dans le tableau de bord.

**Acceptance Scenarios**:

1. **Given** un canvas avec des cartes de rapport et d'avancement, **When** il est ouvert après la mise à jour, **Then** aucune de ces cartes n'est affichée.
2. **Given** une review réalisée avant la mise à jour, **When** l'utilisateur la cherche dans le tableau de bord, **Then** elle apparaît avec son rapport complet.

---

### Edge Cases

- Une action est en cours sans étape connue (démarrage en cours) : afficher « En attente de démarrage », pas une étape vide.
- Une PR est supprimée ou fermée pendant une action : l'action reste visible avec un statut « PR fermée » et ne bloque pas l'affichage.
- Plusieurs actions en parallèle sur la même PR : elles restent listées séparément, sous un en-tête commun à la PR, ordonnées par heure de début.
- Perte de connexion à GitHub pendant l'affichage de la progression : afficher la dernière valeur connue avec son horodatage, sans effacer la carte.
- Données incomplètes d'une ancienne review (rapport absent) : afficher l'action avec la mention « rapport indisponible », sans erreur d'affichage.
- Animations désactivées par l'utilisateur (réduction des mouvements) : l'interface reste utilisable et les états changent sans animation.
- Grand nombre d'actions (plusieurs centaines) : la liste reste fluide et défilable.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le système DOIT offrir un tableau de bord accessible depuis le canvas, sous la forme d'un panneau latéral qui laisse le canvas visible.
- **FR-002**: Le tableau de bord DOIT afficher les actions PR en cours (review, correction par le dev, contrôle, merge) avec, pour chacune : la PR (numéro, titre, dépôt), le groupe, l'étape courante, l'heure de début et la durée écoulée.
- **FR-003**: Le tableau de bord DOIT afficher les actions terminées avec leur résultat : verdict de review, nombre de constats par sévérité, nombre de cycles de correction utilisés sur la limite de quatre, résultat du merge, date de fin.
- **FR-004**: Pour chaque PR, le tableau de bord DOIT afficher la progression : commentaires publiés, réponses postées, fils résolus, avec l'horodatage de la dernière lecture.
- **FR-005**: Le tableau de bord DOIT permettre d'ouvrir le détail d'une action (en cours ou terminée) : constats avec sévérité, fichier et statut, décisions prises, cycles, fils résolus et en attente, erreurs éventuelles.
- **FR-006**: Depuis chaque action, l'utilisateur DOIT pouvoir ouvrir en un clic la PR et les commentaires GitHub associés dans le navigateur.
- **FR-007**: Les états en cours DOIVENT se mettre à jour sans action de l'utilisateur, sans perdre la sélection, le filtre actif ni la position de défilement.
- **FR-008**: Le tableau de bord DOIT permettre de filtrer par état (en cours, terminé, en erreur), par dépôt et par groupe de canvas.
- **FR-009**: Les erreurs d'une action DOIVENT être visibles dans la liste avec un message compréhensible, pas seulement dans le détail.
- **FR-010**: Les apparitions, changements d'étape et ouvertures de détail DOIVENT être animés de façon fluide ; la bibliothèque d'animation retenue est anime.js. Les animations DOIVENT respecter le réglage de réduction des mouvements déjà présent dans l'application.
- **FR-011**: Les cartes « Rapport PR » et « Avancement PR » NE DOIVENT plus être créées ni affichées sur le canvas, y compris sur les canvas existants.
- **FR-012**: Aucune donnée de review, de rapport ou de progression ne DOIT être supprimée par ce changement : tout reste consultable dans le tableau de bord.
- **FR-013**: Le tableau de bord et l'écran d'historique existant (ouvert depuis le canvas) DOIVENT coexister, avec des rôles distincts : le tableau de bord suit les actions PR (Review/Dev), l'historique reste dédié au chat.
- **FR-014**: Le tableau de bord est en lecture seule : aucune action de pilotage (relancer, annuler, décider) n'y est proposée dans cette version.

### Key Entities *(include if feature involves data)*

- **Action PR**: une exécution sur une PR, de type review, correction, contrôle ou merge. Attributs : type, PR, groupe (groupe de canvas, `groupId`), état (en attente, en cours, terminée, en erreur), étape courante, heure de début, heure de fin, message d'erreur éventuel.
- **Progression PR**: l'avancement côté GitHub d'une PR : commentaires publiés, réponses postées, fils résolus, horodatage de la dernière lecture.
- **Constat**: un point relevé par une review. Attributs : sévérité, fichier, ligne, statut (corrigé, écarté, en attente).
- **Cycle de correction**: une passe de correction suivie d'un contrôle. Attributs : numéro, résultat, date. Limité à quatre cycles par review.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: L'utilisateur identifie l'action en cours sur une PR donnée et son étape en moins de 5 secondes après l'ouverture du tableau de bord.
- **SC-002**: Un changement d'étape côté Swarmify apparaît dans le tableau de bord en moins de 2 secondes, sans rafraîchissement manuel.
- **SC-003**: Toutes les actions de review, correction et merge réalisées sur la période affichée apparaissent dans le tableau de bord, sans écart avec les données GitHub de la même PR.
- **SC-004**: Le détail d'une action s'ouvre en moins de 1 seconde après le clic, et ses animations ne présentent aucune saccade visible sur le poste de référence.
- **SC-005**: Après mise à jour, un canvas contenant d'anciennes cartes de rapport ou d'avancement n'en affiche aucune.
- **SC-006**: Au moins 90 % des utilisateurs de test retrouvent la PR GitHub d'une action en moins de 10 secondes.

## Assumptions

- Utilisateur cible : le développeur humain qui pilote Swarmify et suit les PR ; le tableau de bord n'est pas destiné aux agents.
- Périmètre : actions PR de review, correction par le dev, contrôle et merge (features 008 à 012). La supervision des agents (feature 004) n'est pas concernée.
- Lecture seule dans cette version (voir FR-014) ; les actions de pilotage font l'objet d'une feature ultérieure.
- Les données viennent des mécanismes d'état et de progression déjà en place ; aucune nouvelle source de données ni migration de stockage.
- Animations : anime.js est déjà une dépendance du projet ; le réglage de réduction des mouvements existant est respecté.
- L'historique affiché suit la rétention actuelle des reviews : aucune nouvelle durée de conservation n'est introduite.
- Le détail des constats et des cycles reprend les données déjà produites par les features 008 et 012.
