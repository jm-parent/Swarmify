# Feature Specification: Navigation retour et réorganisation du workspace

**Feature Branch**: `feature/workspace-layout`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "1 - Quand j'ai fait un zoom, je veux un bouton qui permet de revenir à la vue précédente. 2 - Ajoute des commandes qui permettent à mon agent de réorganiser mes fenêtres de mon workspace. 3 - Ajoute un bouton qui permet de réorganiser mon workspace."

## Clarifications

### Session 2026-12-01

- Q: Sur quelle base la branche 006 doit-elle être construite ? → A: Empilée sur `feature/supervision` (PR #11), car les déclencheurs du retour (bandeau, panneau des agents) n'existent que là.
- Q: Après une réorganisation, « Retour » doit-il aussi remettre les cartes à leur place précédente ? → A: Non. La réorganisation est définitive (pas d'annulation) et « Retour » ne restaure que la vue.
- Q: Qui ou où doit pouvoir déclencher la réorganisation ? → A: Depuis le chat du workspace (commande) et depuis le bouton de la barre d'outils. Objectif : ranger les fenêtres en grille.
- Q: La réorganisation doit-elle aussi être exposée au shell des agents (CLI) ? → A: Non. Seuls le chat du workspace et la barre d'outils la déclenchent.
- Q: Dans un bloc de groupe rangé en grille, dans quel ordre les cartes sont-elles placées ? → A: Selon leur position actuelle, de haut-gauche vers bas-droite.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Revenir à la vue précédente après un zoom (Priority: P1)

L'utilisateur zoome sur le workspace, soit en cliquant sur un agent (bandeau ou panneau des agents), soit avec les contrôles de zoom. Un bouton « Retour » apparaît et restaure la vue telle qu'elle était juste avant ce zoom (position et niveau de zoom).

**Why this priority**: C'est la navigation de base une fois qu'on zoome souvent sur un agent. Sans retour, l'utilisateur doit recadrer le workspace à la main.

**Independent Test**: Ouvrir une vue du workspace, cliquer sur un agent dans le panneau, vérifier que le bouton « Retour » apparaît, cliquer dessus et vérifier que la vue initiale est restaurée à l'identique.

**Acceptance Scenarios**:

1. **Given** le workspace est affiché avec une vue donnée, **When** l'utilisateur clique sur un agent dans le bandeau ou le panneau des agents, **Then** la vue se cadre sur cet agent et un bouton « Retour » devient visible.
2. **Given** une vue zoomée avec le bouton « Retour » visible, **When** l'utilisateur clique sur « Retour », **Then** la vue précédente au zoom est restaurée à l'identique et le bouton disparaît.
3. **Given** le bouton « Retour » visible après un premier zoom, **When** l'utilisateur effectue un second zoom, **Then** le bouton « Retour » ramène à la vue juste avant ce second zoom (un seul niveau d'historique).
4. **Given** aucun zoom n'a été effectué depuis le chargement du board, **When** l'utilisateur regarde la barre de zoom, **Then** le bouton « Retour » n'est pas affiché.

---

### User Story 2 - Réorganiser le workspace par bouton (Priority: P2)

L'utilisateur clique sur un bouton « Réorganiser » qui dispose les cartes du workspace en grille. Chaque groupe de canevas forme un bloc, et les cartes sans groupe forment un bloc à part. Les blocs ne se chevauchent pas.

**Why this priority**: Une disposition propre se règle d'un clic, mais le bouton n'a de valeur qu'avec un placement fiable. Il sert aussi de base à la commande du chat (User Story 3).

**Independent Test**: Créer un board avec deux groupes (l'un de 3 agents, l'autre de 5) et deux cartes hors groupe, cliquer sur « Réorganiser », vérifier que chaque groupe forme un bloc en grille sans chevauchement et que les cartes hors groupe sont regroupées dans leur propre bloc.

**Acceptance Scenarios**:

1. **Given** un board avec plusieurs groupes et des cartes hors groupe, **When** l'utilisateur clique sur « Réorganiser », **Then** chaque groupe devient un bloc en grille contenant toutes ses cartes et les cartes hors groupe forment un bloc séparé.
2. **Given** un groupe contenant 3 agents, **When** le groupe est réorganisé, **Then** les 3 cartes du groupe sont rangées en grille 2 × 2, la forme la plus carrée possible en nombre de cartes.
3. **Given** un board réorganisé, **When** l'utilisateur recharge le workspace, **Then** les positions réorganisées sont conservées.
4. **Given** un board vide, **When** l'utilisateur clique sur « Réorganiser », **Then** rien ne change et aucune erreur n'est affichée.
5. **Given** un board réorganisé, **When** la réorganisation se termine, **Then** la vue se cadre sur l'ensemble du workspace et le bouton « Retour » permet de revenir à la vue d'avant la réorganisation.

---

### User Story 3 - Déclencher la réorganisation depuis le chat du workspace (Priority: P3)

L'utilisateur lance la réorganisation en tapant une commande dans le chat du workspace. La commande produit le même résultat que le bouton « Réorganiser ».

**Why this priority**: C'est un raccourci pour ranger le workspace sans quitter le chat. Elle dépend du bouton (User Story 2) pour la logique de placement.

**Independent Test**: Depuis le chat du workspace, exécuter la commande de réorganisation et vérifier que le workspace se réorganise comme avec le bouton.

**Acceptance Scenarios**:

1. **Given** le chat du workspace est ouvert, **When** l'utilisateur exécute la commande de réorganisation, **Then** le workspace est réorganisé selon la même règle que le bouton « Réorganiser ».
2. **Given** la commande de réorganisation exécutée sur un board vide, **When** la commande se termine, **Then** elle réussit sans modifier le workspace.

---

### Edge Cases

- Que se passe-t-il si l'utilisateur clique sur « Retour » après avoir déplacé ou supprimé la carte ciblée par le zoom ? La vue restaurée reste la vue sauvegardée ; une carte supprimée ne réapparaît pas.
- Que se passe-t-il si l'utilisateur lance la réorganisation pendant qu'un zoom est en cours ? La réorganisation prend le pas, et la vue sauvegardée pour « Retour » est celle d'avant la réorganisation.
- Comment la réorganisation gère-t-elle un groupe vide (sans carte) ? Il reste visible comme boîte minimale et ne modifie pas les autres blocs.
- Que se passe-t-il si une carte est en cours de saisie ou si un terminal est actif ? Les processus des terminaux ne sont pas interrompus ; seules les positions changent.
- Que se passe-t-il si la commande du chat est lancée plusieurs fois de suite ? Le résultat est identique à chaque exécution (idempotent).
- Que se passe-t-il si le board chargé est invalide ? La réorganisation ne s'exécute pas et l'erreur existante de chargement reste affichée.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le système MUST mémoriser la vue (position et niveau de zoom) juste avant chaque zoom déclenché par un clic sur un agent, par le panneau des agents ou par les contrôles de zoom.
- **FR-002**: Le système MUST afficher un bouton « Retour » tant qu'une vue précédente est mémorisée, et le masquer après son utilisation.
- **FR-003**: Le bouton « Retour » MUST restaurer la vue mémorisée, et ne conserver qu'un seul niveau (le zoom le plus récent).
- **FR-004**: Le système MUST proposer un bouton « Réorganiser » dans la barre d'outils de droite du canevas.
- **FR-005**: La réorganisation MUST placer les cartes de chaque groupe de canevas dans un bloc en grille, en respectant leur position actuelle (de haut-gauche vers bas-droite), et les cartes hors groupe dans un bloc séparé.
- **FR-006**: La réorganisation MUST ranger les cartes de chaque groupe en grille la plus carrée possible en nombre de cartes (colonnes = ceil(√n) : 3 cartes → 2×2, 5 → 3×2).
- **FR-007**: La réorganisation MUST NOT créer de chevauchement entre blocs, ni interrompre les processus des terminaux.
- **FR-008**: La réorganisation MUST enregistrer les nouvelles positions dans le board persistant.
- **FR-009**: Après une réorganisation, le système MUST cadrer la vue sur l'ensemble du workspace et mémoriser la vue précédente pour le bouton « Retour ».
- **FR-010**: Le système MUST exposer une commande de réorganisation dans le chat du workspace.
- **FR-011**: La commande du chat MUST produire le même résultat que le bouton « Réorganiser ».
- **FR-012**: Le système MUST NOT exposer la réorganisation au shell des agents ni en ligne de commande.

### Key Entities *(include if feature involves data)*

- **Vue mémorisée**: position et niveau de zoom du canevas juste avant un zoom ou une réorganisation. Un seul exemplaire existe à la fois.
- **Bloc de réorganisation**: ensemble de cartes d'un même groupe de canevas (ou des cartes hors groupe), placé en grille.
- **Commande de réorganisation**: point d'entrée du chat du workspace, qui déclenche la même logique que le bouton.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Après un clic sur un agent, l'utilisateur revient à la vue précédente en un seul clic sur « Retour » dans 100 % des cas testés.
- **SC-002**: Sur un board de 4 groupes et 10 cartes hors groupe, la réorganisation se termine en moins de 2 secondes (cadrage de la zone, cartes déplacées en séquence de 110 ms de décalage, puis cadrage final de 200 ms) et ne produit aucun chevauchement de blocs.
- **SC-003**: Après un rechargement du workspace, 100 % des positions réorganisées sont identiques à celles affichées avant le rechargement.
- **SC-004**: La commande du chat déclenche la réorganisation en une seule action, et le résultat correspond à celui du bouton dans 100 % des cas testés.

## Assumptions

- La branche 006 est empilée sur `feature/supervision` (PR #11), et non sur `main` : le bandeau, le panneau des agents et `useJumpToCard` n'existent que sur cette branche. La PR 006 vise `feature/supervision` tant que PR #11 n'est pas fusionnée.
- Le retour ne conserve qu'un seul niveau (décision de l'utilisateur) : un second zoom écrase la vue mémorisée.
- Le bouton « Retour » n'est pas persisté : il est perdu au rechargement du workspace.
- La réorganisation n'est pas exposée en ligne de commande ni au shell des agents (décision de l'utilisateur) : seuls le bouton de la barre d'outils et la commande du chat la déclenchent. Le mécanisme exact de la commande du chat est décidé en phase de plan.
- La disposition est une grille par groupe de canevas (décision de l'utilisateur) : chaque groupe est un bloc, les cartes hors groupe forment un bloc à part.
- La réorganisation est définitive : aucune annulation des positions n'est prévue. Le bouton « Retour » ne restaure que la vue (position et zoom), jamais la position des cartes.
- La réorganisation ne modifie ni la taille ni le contenu des cartes ; seuls leurs positions et les boîtes de groupe changent.
- La réorganisation est une action cadrée : elle se termine par un cadrage sur l'ensemble du workspace, ce qui rend le bouton « Retour » utile après coup.
- Les processus des terminaux ne sont jamais interrompus par une réorganisation.
- Les fonctionnalités de repli (collapse) des cartes ont été retirées et ne sont pas concernées.
