# Feature Specification: Design system et page de contrôles

**Feature Branch**: `agents/design-system-implementation`

**Created**: 2026-12-05

**Status**: Draft

**Input**: User description: "Mettre en place un design system : une page indépendante qui présente les contrôles, montre leur rendu, et s'adapte à plusieurs thèmes (un thème néon avec lumières et animations, un thème sobre, et un thème Symvibe chaud et animé comme Néon). Ne pas toucher à l'écran principal de Swarmify. Les contrôles serviront plus tard à la refonte de l'application."

## Contexte

Swarmify n'a aujourd'hui qu'un seul thème sombre, défini dans `DESIGN.md`. Pour préparer une refonte, l'équipe veut une page de référence qui réunit les contrôles de l'interface, montre leur rendu et leurs états, et permet de comparer plusieurs directions visuelles côte à côte. Cette page ne remplace pas l'écran principal et ne modifie pas son comportement. Elle sert de terrain d'essai et de catalogue.

## Clarifications

### Session 2026-12-05

- Q: Quand l'utilisateur choisit un thème sur la page design system, ce choix doit-il être conservé, et si oui jusqu'à quand ? → A: Atelier à chaque ouverture de la page (non mémorisé)
- Q: En plus du réglage « réduire les animations » du système, la page doit-elle proposer son propre interrupteur pour couper les animations ? → A: Seulement le réglage système, pas d'interrupteur dans la page
- Q: Le bouton qui ouvre la page design system doit-il apparaître dans les builds de production, ou seulement en développement ? → A: Visible dans toutes les builds, y compris la production
- Q: En thème Néon, avec neuf cartes agent affichées, à combien d'images par seconde la page doit-elle rester fluide pendant la saisie et le défilement ? → A: 60 images par seconde minimum

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Ouvrir la page design system depuis les Réglages (Priority: P1)

Un utilisateur ouvre l'écran Réglages et trouve un bouton qui ouvre la page design system. Il revient ensuite à l'écran précédent sans que l'écran principal ait changé.

**Why this priority**: sans point d'accès, la page n'existe pas pour l'utilisateur. C'est aussi le seul point de contact avec l'application existante.

**Independent Test**: depuis Réglages, cliquer sur le bouton, vérifier que la page s'affiche, la fermer et vérifier que l'écran précédent est intact.

**Acceptance Scenarios**:

1. **Given** l'écran Réglages est ouvert, **When** l'utilisateur clique sur le bouton design system, **Then** la page design system s'affiche.
2. **Given** la page design system est ouverte, **When** l'utilisateur la ferme, **Then** il revient à l'écran précédent sans perte d'état.
3. **Given** l'application est lancée, **When** l'utilisateur n'ouvre jamais la page, **Then** l'écran principal se comporte exactement comme avant cette feature.

---

### User Story 2 - Changer de thème et voir tous les contrôles s'adapter (Priority: P1)

Sur la page, l'utilisateur choisit un thème parmi Atelier (sombre et sobre, le thème actuel), Néon (lumières, halos, animations), Sobre clair et Symvibe (fond brun chaud, accents orange, animations comme Néon). Tous les contrôles présentés changent d'apparence immédiatement, sans recharger la page.

**Why this priority**: le besoin central est de comparer des directions visuelles sur les mêmes contrôles.

**Independent Test**: ouvrir la page, passer d'un thème à l'autre et vérifier que chaque contrôle reflète le nouveau thème.

**Acceptance Scenarios**:

1. **Given** la page est ouverte sur Atelier, **When** l'utilisateur choisit Néon, **Then** l'ensemble des contrôles affiche les couleurs, lumières et animations du thème Néon.
2. **Given** la page est ouverte sur Néon, **When** l'utilisateur choisit Sobre clair, **Then** les contrôles passent sur fond clair, sans effet lumineux ni animation décorative.
3. **Given** un dialogue est ouvert sur la page, **When** l'utilisateur change de thème, **Then** le dialogue reste ouvert et adopte le nouveau thème.

---

### User Story 3 - Voir chaque contrôle dans tous ses états (Priority: P2)

Pour chaque contrôle, l'utilisateur voit ses variantes et ses états : repos, survol, focus clavier, actif, désactivé et, pour les champs, erreur.

**Why this priority**: un contrôle n'est réutilisable que si ses états sont connus et visibles.

**Independent Test**: parcourir la liste des contrôles et vérifier que chacun affiche tous ses états dans le thème courant.

**Acceptance Scenarios**:

1. **Given** la page est ouverte, **When** l'utilisateur parcourt la section Boutons, **Then** il voit les variantes primaire, fantôme, pilule et icône, chacune dans ses états.
2. **Given** la page est ouverte, **When** l'utilisateur parcourt la section Champs, **Then** il voit au moins un champ à l'état repos, focus, désactivé et erreur.
3. **Given** un contrôle est au focus clavier, **When** l'utilisateur navigue au clavier, **Then** l'indicateur de focus est visible dans les quatre thèmes.

---

### User Story 4 - Voir les éléments propres à Swarmify (Priority: P2)

L'utilisateur retrouve, sur la page, les éléments spécifiques à Swarmify : barre de commande, rail d'outils, contrôle de zoom, cadre de groupe, carte agent, carte de module, et liens visuels entre cartes. Ils sont présentés avec leurs états dans chaque thème, comme des modèles à réutiliser plus tard. Ils ne sont pas branchés sur le canvas réel.

**Why this priority**: ce sont les composants les plus spécifiques de l'application, donc les plus coûteux à refondre.

**Independent Test**: vérifier que chaque élément Swarmify listé est présent sur la page, avec au moins un état actif et un état repos, dans les quatre thèmes.

**Acceptance Scenarios**:

1. **Given** la page est ouverte, **When** l'utilisateur parcourt la section Swarmify, **Then** il voit la barre de commande, le rail d'outils, le contrôle de zoom, le cadre de groupe et la carte agent.
2. **Given** la section des liens visuels est ouverte, **When** l'utilisateur affiche des cartes reliées, **Then** les liens s'affichent dans le thème courant, sans que le canvas de l'application change.
3. **Given** un élément Swarmify est présenté en thème Néon, **When** l'utilisateur regarde un fournisseur d'agent, **Then** la distinction Claude / Codex reste lisible.

---

### User Story 5 - Comprendre quand et comment utiliser chaque contrôle (Priority: P3)

Chaque contrôle présenté indique son rôle, son usage prévu et son comportement selon le thème, pour qu'un développeur sache le réutiliser plus tard.

**Why this priority**: utile pour la refonte, mais la page reste utile sans cette documentation.

**Independent Test**: vérifier que chaque section de contrôle affiche un titre, une description d'usage et, si le comportement varie selon le thème, une note sur cette variation.

**Acceptance Scenarios**:

1. **Given** la page est ouverte, **When** l'utilisateur ouvre une section de contrôle, **Then** il lit son rôle et son usage prévu.

---

### Edge Cases

- Que se passe-t-il si l'utilisateur a activé la réduction des animations du système ? Les animations en boucle sont arrêtées dans tous les thèmes, y compris Néon. Les états restent visibles.
- Que se passe-t-il si une étiquette est très longue ? Elle est tronquée ou revient à la ligne sans casser la mise en page du contrôle.
- Que se passe-t-il quand neuf cartes agent sont affichées en thème Néon ? La page maintient au moins 60 images par seconde (SC-007). Les effets lumineux ne doivent pas ralentir le défilement ni la saisie.
- Que se passe-t-il si l'utilisateur change de thème pendant une animation ? L'animation en cours se termine ou s'arrête proprement, sans rester bloquée dans l'ancien thème.
- Que se passe-t-il avec le texte du thème Sobre clair ou Néon ? Chaque texte respecte un contraste suffisant pour être lu.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: L'écran Réglages DOIT contenir un bouton qui ouvre la page design system.
- **FR-002**: La page design system DOIT être indépendante de l'écran principal. Ouvrir, utiliser ou fermer la page NE DOIT PAS modifier l'écran principal.
- **FR-003**: La page DOIT proposer quatre thèmes : Atelier (sombre et sobre, reprenant les valeurs actuelles de `DESIGN.md`), Néon (lumières, halos et animations), Sobre clair et Symvibe (fond brun chaud et accents orange inspirés de symvibe.com, animations expressives comme Néon ; aucun logo, police ni image du site n'est copié).
- **FR-004**: Le changement de thème DOIT mettre à jour tous les contrôles de la page immédiatement, sans rechargement.
- **FR-005**: La page DOIT présenter les contrôles suivants : boutons (primaire, fantôme, pilule, icône), champs de saisie et zone de texte, toggle, case à cocher et radio, select et menu, onglets, badges et chips (dont le statut d'agent), cartes, dialogues et popovers, tooltips et toasts.
- **FR-006**: La page DOIT présenter les éléments Swarmify : barre de commande, rail d'outils, contrôle de zoom, cadre de groupe, carte agent et carte de module.
- **FR-007**: La page DOIT présenter les liens visuels entre cartes, dans chaque thème, sans les brancher sur le canvas réel.
- **FR-008**: Pour chaque contrôle, la page DOIT montrer ses états : repos, survol, focus clavier, actif et désactivé. Les champs DOIVENT aussi montrer l'état erreur.
- **FR-009**: Les animations DOIVENT suivre le thème : discrètes dans Atelier et Sobre clair, expressives dans Néon et Symvibe.
- **FR-010**: Toutes les animations en boucle DOIVENT s'arrêter lorsque l'utilisateur a demandé la réduction des animations dans son système.
- **FR-011**: Les significations de couleur de `DESIGN.md` DOIVENT être conservées dans les quatre thèmes : distinction Claude et Codex, couleur de rôle de groupe, état des agents. Un thème ne peut pas supprimer une information portée par la couleur.
- **FR-012**: Le texte DOIT respecter un contraste suffisant dans les quatre thèmes.
- **FR-013**: L'indicateur de focus clavier DOIT être visible dans les quatre thèmes.
- **FR-014**: Le thème Néon DOIT rester confiné à la page design system. Il n'est pas proposé au reste de l'application par cette feature.
- **FR-015**: `DESIGN.md` NE DOIT PAS être modifié par cette feature.
- **FR-016**: Chaque section de contrôle DOIT indiquer son rôle, son usage prévu et, si le comportement varie selon le thème, la variation.

### Key Entities

- **Thème**: un ensemble nommé de valeurs visuelles (couleurs, lumières, rythme des animations) appliqué à toute la page. Quatre thèmes : Atelier, Néon, Sobre clair, Symvibe.
- **Contrôle**: un élément d'interface réutilisable (bouton, champ, badge, carte, dialogue, etc.) présenté avec ses variantes et ses états.
- **Élément Swarmify**: un contrôle propre à l'application (barre de commande, rail d'outils, zoom, cadre de groupe, carte agent, carte de module).
- **Lien visuel**: une liaison dessinée entre deux cartes, présentée comme modèle de design.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: L'utilisateur atteint la page design system en deux actions depuis l'écran Réglages.
- **SC-002**: 100 % des contrôles listés en FR-005 et FR-006 sont visibles dans chacun des quatre thèmes.
- **SC-003**: Un changement de thème met à jour l'ensemble de la page en moins d'une seconde, sans rechargement.
- **SC-004**: L'écran principal de Swarmify ne présente aucune différence visuelle ni comportementale avant et après cette feature, dans les parcours existants.
- **SC-005**: Le texte de la page respecte un contraste d'au moins 4,5:1 pour le texte courant dans les quatre thèmes.
- **SC-006**: Avec la réduction des animations activée, aucune animation en boucle n'est active sur la page, quel que soit le thème.
- **SC-007**: Dans le thème Néon, avec neuf cartes agent affichées, la page maintient au moins 60 images par seconde pendant la saisie et le défilement.

## Assumptions

- La page est accessible dans l'application, y compris dans les builds de production. Elle n'est pas réservée au mode développement.
- Le thème choisi n'est pas mémorisé : chaque ouverture de la page repart sur Atelier.
- Atelier reprend les valeurs de couleur actuelles de `DESIGN.md`. Sobre clair et Néon sont de nouvelles palettes conçues pour cette page.
- Le contraste minimal (4,5:1) reprend le niveau AA usuel. Aucune exigence d'accessibilité plus stricte n'est définie par le projet.
- Les couleurs des terminaux (sorties CLI) ne sont pas recolorées par les thèmes, conformément à `DESIGN.md`.
- L'écran Réglages existe et peut recevoir un bouton supplémentaire sans refonte de sa mise en page.

## Out of Scope

- Appliquer un thème, ou les contrôles de cette page, à l'écran principal ou aux autres écrans. Ce sera une feature de refonte distincte.
- Modifier `DESIGN.md` ou décider de l'adoption du thème Néon pour le produit.
- Brancher les liens visuels sur le canvas réel ou sur les données des agents.
- Recolorer les sorties des terminaux.
- Permettre à l'utilisateur de créer ses propres thèmes.
- Interrupteur d'animations propre à la page : seul le réglage système de réduction des animations s'applique.
