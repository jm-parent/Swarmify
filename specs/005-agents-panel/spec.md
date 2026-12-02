# Feature Specification: Panneau de gestion des agents

**Feature Branch**: `feature/supervision`

**Numéro de feature**: 005

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "J'aimerai améliorer la partie supervision. Crée un nouveau type de module qui sera là pour afficher l'état de mes agents du workspace en cours." Référence visuelle : un panneau sombre « Gestion des Agents », sous-titre « Vue temps-réel de l'orchestration des agents et appartenance aux groupes », filtres Tous / Actifs / En attente, sections par groupe avec compteurs, et une ligne par agent (avatar aux initiales, nom, badge de modèle, pastille d'état).

## Clarifications

### Session 2026-12-01

- Q: Où vit le panneau ? → A: Une carte du canevas (nouveau type de carte), pas un volet fixe.
- Q: Comment regrouper les agents ? → A: Par groupe du canevas, la section « Sans groupe » en dernier.
- Q: Quels filtres ? → A: Tous / Actifs / En attente, avec compteur sur chaque filtre. Pas de filtre « Erreur ».
- Q: Que montre une ligne d'agent ? → A: L'état seul. Pas de ligne d'activité ni de dernière action.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Voir l'état de tous mes agents, groupés (Priority: P1)

En tant qu'utilisateur qui fait tourner plusieurs agents dans un workspace, je veux un panneau qui liste tous mes agents, rangés par groupe, avec l'état de chacun, pour savoir d'un coup d'œil où en est l'orchestration.

**Why this priority**: C'est le cœur de la demande. Sans cette liste groupée, le panneau n'apporte rien de plus que le bandeau. Un panneau qui n'affiche que les compteurs ou une liste non groupée ne répond pas au besoin.

**Independent Test**: Ajouter le panneau sur un canevas contenant deux groupes (un avec trois agents, un avec un agent) et deux agents sans groupe. Vérifier que quatre sections apparaissent dans le bon ordre, chacune avec son compteur, et que chaque agent a sa pastille d'état.

**Acceptance Scenarios**:

1. **Given** un workspace avec des agents répartis dans deux groupes et quelques agents sans groupe, **When** le panneau est affiché, **Then** chaque groupe a sa section (titre du groupe, nombre d'agents, nombre d'agents actifs et en attente), et la section « Sans groupe » est affichée en dernier.
2. **Given** un agent en cours d'exécution, **When** le panneau est affiché, **Then** sa ligne porte l'état « Actif » avec une pastille de couleur distincte de celle de l'état « En attente ».
3. **Given** un agent qui attend une décision (signal de la spec 004), **When** le panneau est affiché, **Then** sa ligne porte l'état « En attente ».
4. **Given** un workspace sans aucun agent, **When** le panneau est affiché, **Then** il affiche un message d'état vide au lieu de sections vides.
5. **Given** un agent qui change d'état, **When** le changement a lieu, **Then** la ligne et les compteurs du panneau se mettent à jour sans rechargement.

---

### User Story 2 - Filtrer les agents par état (Priority: P2)

En tant qu'utilisateur, je veux filtrer la liste sur « Actifs » ou « En attente », pour ne voir que les agents qui demandent un suivi.

**Why this priority**: Le filtre est utile quand le nombre d'agents grandit, mais la liste complète groupée (story 1) fonctionne déjà sans lui.

**Independent Test**: Avec trois agents actifs, deux en attente et quatre inactifs, cliquer sur « En attente » et vérifier que seuls les deux agents en attente restent visibles, dans leurs groupes, et que le compteur de chaque filtre est correct.

**Acceptance Scenarios**:

1. **Given** neuf agents dont sept actifs et deux en attente, **When** le panneau est affiché, **Then** les filtres indiquent « Tous (9) », « Actifs (7) » et « En attente (2) », et « Tous » est sélectionné par défaut.
2. **Given** le filtre « En attente » sélectionné, **When** un agent passe en attente, **Then** il apparaît dans la liste filtrée et le compteur passe à jour.
3. **Given** le filtre « Actifs » sélectionné et un groupe sans agent actif, **When** le panneau est affiché, **Then** ce groupe n'apparaît pas dans la liste filtrée.
4. **Given** un agent en erreur, **When** le filtre « Actifs » ou « En attente » est sélectionné, **Then** cet agent est masqué, et il reste visible sous « Tous ».

---

### User Story 3 - Aller à la carte d'un agent depuis le panneau (Priority: P3)

En tant qu'utilisateur, je veux cliquer sur une ligne d'agent pour que la caméra du canevas se centre sur la carte de cet agent, comme le fait déjà le bandeau.

**Why this priority**: C'est un raccourci de navigation. Le panneau reste utile sans lui, car l'utilisateur peut repérer l'agent puis le chercher sur le canevas.

**Independent Test**: Avec dix cartes réparties sur le canevas et la caméra à l'opposé d'un agent, cliquer sur sa ligne dans le panneau et vérifier que sa carte est centrée à l'écran.

**Acceptance Scenarios**:

1. **Given** un agent hors de l'écran, **When** l'utilisateur clique sa ligne dans le panneau, **Then** la caméra se déplace pour centrer la carte de cet agent.
2. **Given** un agent dont la carte a été supprimée du canevas, **When** le panneau est affiché, **Then** cet agent n'apparaît plus dans la liste.

---

### Edge Cases

- Un agent appartient à un groupe qui n'existe plus : il est rangé dans « Sans groupe ».
- Aucun agent sur le canevas : message d'état vide, pas de sections vides, les filtres restent visibles avec des compteurs à zéro.
- Filtre actif sans aucune ligne : le panneau affiche « Aucun agent dans ce filtre » ; les filtres et leurs compteurs restent visibles.
- Hooks désactivés dans les réglages : aucun agent n'est classé « En attente », même si la carte attend une décision. Le compteur « En attente » reste à zéro, comme le bandeau (spec 004).
- Un agent sans nom (carte ancienne créée avant les prénoms) : la ligne affiche le titre de la carte, et l'avatar utilise les initiales de ce titre.
- Plusieurs panneaux sur le même canevas : chacun affiche les mêmes agents, sans état partagé entre eux.
- Le filtre sélectionné est réinitialisé à « Tous » au rechargement de l'application.
- Plusieurs panneaux sur le même canevas : chacun garde son propre filtre, sans état partagé.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le système MUST proposer un nouveau type de carte « Gestion des Agents » (titre par défaut « Gestion des Agents ») ajoutable au canevas comme les autres types de carte.
- **FR-002**: Le panneau MUST lister tous les agents (cartes de type agent) du canevas courant, et ignorer les autres types de carte.
- **FR-003**: Le panneau MUST regrouper les agents par groupe du canevas. Chaque section affiche le titre du groupe, le nombre d'agents, le nombre d'agents actifs et le nombre d'agents en attente.
- **FR-004**: Les agents sans groupe (y compris ceux dont le groupe n'existe plus) MUST apparaître dans une section « Sans groupe », affichée en dernier.
- **FR-005**: Chaque ligne d'agent MUST afficher un avatar aux initiales, le nom de l'agent, le libellé du preset (CLI) et la pastille d'état (Actif, En attente, Erreur ou Inactif, avec le même vocabulaire que la spec 004). Aucune ligne d'activité ni de dernière action n'est affichée.
- **FR-006**: Le panneau MUST proposer trois filtres, « Tous », « Actifs » et « En attente », chacun avec son compteur. « Tous » est sélectionné par défaut. Il n'y a pas de filtre « Erreur ».
- **FR-007**: Le filtre « Actifs » MUST n'afficher que les agents en cours d'exécution. Le filtre « En attente » MUST n'afficher que les agents en attente de décision. Les sections sans agent correspondant sont masquées.
- **FR-008**: Le compteur « En attente » MUST suivre la même règle que le bandeau de supervision : il est nul quand les hooks sont désactivés.
- **FR-009**: Le panneau MUST se mettre à jour en temps réel quand l'état d'un agent change, sans rechargement de l'application.
- **FR-010**: Un clic sur une ligne d'agent MUST centrer la caméra du canevas sur la carte de cet agent.
- **FR-011**: Quand le canevas ne contient aucun agent, le panneau MUST afficher un message d'état vide.
- **FR-012**: Le bandeau de supervision existant MUST rester inchangé. Le nouveau panneau est un ajout, pas un remplacement.

### Key Entities

- **Panneau de gestion des agents**: une carte du canevas. Attributs : identifiant, titre, filtre sélectionné (non persisté).
- **Agent**: une carte de type agent du canevas. Attributs utilisés : nom, preset (CLI), état, groupe d'appartenance.
- **Groupe**: un groupe du canevas. Attributs utilisés : identifiant, titre.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Un utilisateur repère les agents en attente dans un canevas de 9 agents en moins de 5 secondes, sans cliquer.
- **SC-002**: Un changement d'état d'un agent apparaît dans le panneau en moins de 2 secondes.
- **SC-003**: 100 % des agents du canevas apparaissent dans le panneau, une seule fois, dans la section de leur groupe.
- **SC-004**: Les compteurs de chaque section et de chaque filtre correspondent au nombre de lignes affichées dans 100 % des cas testés.
- **SC-005**: Un clic sur une ligne d'agent centre sa carte à l'écran dans 100 % des cas testés, quelle que soit la position de la caméra.

## Assumptions

- Le panneau reprend le vocabulaire et les règles de comptage de la spec 004 (Actif = en cours d'exécution, En attente = signal de décision, hooks requis).
- Les actions présentes dans la maquette de référence (boutons « Autoriser », texte « Run: », « Manual Approval ») sont hors périmètre : elles demandent des données que l'application ne possède pas.
- Le libellé de modèle affiché est le libellé du preset (CLI) de l'agent. Il n'y a pas de modèle précis à afficher tant que l'application ne le connaît pas.
- Le nom de l'agent vient du prénom attribué à la création (commit `b9aec6c`).
- Le filtre sélectionné n'est pas sauvegardé : il revient à « Tous » au rechargement.
- Le panneau ne liste que les agents du canevas courant (le workspace en cours). Il n'y a pas de vue multi-workspace.
- Le clic sur une ligne réutilise le centrage de caméra déjà présent pour le bandeau.
