# Feature Specification: Recrutement nommé des agents et réutilisation entre cycles

**Feature Branch**: `agent-naming-revision-and-recruitment`

**Created**: 2026-12-09

**Status**: Draft

**Input**: User description: "Revoir la manière dont les agents sont utilisés. Chaque agent créé (orchestrateur, relecteurs, devs, architecte, orchestrateur de correction) est une personne recrutée avec un prénom. Un registre persistant par espace de travail permet de réutiliser une personne libre au lieu d'en créer une nouvelle, notamment pour un contrôle après les devs."

## Contexte

Aujourd'hui, chaque cycle de revue ou de correction crée de nouvelles cartes d'agents. Les relecteurs reçoivent un prénom via l'orchestrateur, les devs prennent un prénom dans leur plan, mais l'orchestrateur et l'architecte de correction portent des noms fixes (« orchestrateur », « architecte »). Aucune personne n'est réutilisée d'un cycle à l'autre.

Décisions retenues avec l'humain :

- Le vocabulaire est « recruter » : créer un agent revient à recruter une personne, qui a un prénom, un rôle et une CLI.
- Une carte est seulement la présence visuelle d'une personne sur le canvas.
- Le registre des personnes (le « roster ») est propre à chaque espace de travail et persiste entre les revues.
- Une personne libre peut être réutilisée dans un cycle, y compris pour un contrôle alors qu'elle a déjà relu la PR. Elle garde le contexte de sa conversation précédente.
- L'orchestrateur et l'architecte affichent un logo de rôle sur leur carte. Les autres personnes n'en affichent pas.
- Le plafond de 4 relecteurs compte les relecteurs en mission dans la revue en cours.
- Quand il n'y a plus de prénom libre dans le pool, un chiffre est ajouté au prénom (ex. « Léo 2 »).
- Une carte d'agent créée à la main sur le canvas rejoint le registre. Supprimer une carte retire la personne du registre.
- Les fichiers de contrat par relecteur utilisent un identifiant stable, distinct du prénom affiché.
- L'activité en direct passe par un fichier de statut écrit par l'agent (`status/<id>.md`), pas par l'analyse de la sortie du terminal. Le statut running / waiting / idle reste issu du terminal.

## Clarifications

### Session 2026-12-09

- Q: Faut-il garder deux informations distinctes sur la carte : l'affectation (« libre » ou « en mission ») et l'activité du terminal (running, waiting ou idle) ? → A: Oui, deux axes séparés, affichés ensemble sur la carte.
- Q: Faut-il limiter la taille du journal CLI d'une personne, ou le garder en entier jusqu'à la suppression de cette personne ? → A: Limite de taille par personne ; les lignes les plus anciennes sont supprimées au-delà. Le seuil exact est fixé en phase de plan.
- Q: Que doit afficher la carte d'une personne en mission tant que son fichier de statut n'existe pas encore ou n'a pas été mis à jour ? → A: Une ligne neutre, sans texte inventé, tant qu'aucune ligne d'état n'a été écrite.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Recruter des personnes nommées pour chaque rôle (Priority: P1)

En lançant une revue de PR, l'humain voit un orchestrateur recruté avec un prénom. Cet orchestrateur recrute ses relecteurs, eux aussi nommés par prénom. Pendant la correction, les devs, l'orchestrateur de correction et l'architecte sont aussi recrutés avec un prénom.

**Why this priority**: C'est le changement de vocabulaire et d'affichage demandé. Il est visible à chaque revue et sert de base aux autres stories.

**Independent Test**: Lancer une revue sur une PR et vérifier que chaque carte d'agent créée porte un prénom distinct, que l'orchestrateur et l'architecte affichent un logo de rôle, et que les relecteurs et devs n'en affichent pas.

**Acceptance Scenarios**:

1. **Given** une revue de PR lancée, **When** l'orchestrateur est créé, **Then** sa carte affiche un prénom du registre et un logo de rôle.
2. **Given** un orchestrateur qui recrute deux relecteurs, **When** les cartes apparaissent, **Then** chaque relecteur porte un prénom distinct, sans logo de rôle.
3. **Given** une correction lancée, **When** l'orchestrateur de correction et l'architecte sont créés, **Then** ils portent un prénom du registre et un logo de rôle, et ne portent plus les noms fixes « orchestrateur » et « architecte ».

---

### User Story 2 - Réutiliser une personne libre au lieu de recruter (Priority: P1)

Après les devs, la revue reprend pour un contrôle. Si une personne de rôle relecteur est libre dans le registre, elle est réaffectée à ce contrôle avec un nouveau brief, sur sa carte existante. Aucune nouvelle carte n'est créée.

**Why this priority**: C'est le gain principal demandé : arrêter de créer des agents à chaque cycle.

**Independent Test**: Terminer une revue avec deux relecteurs libres, puis lancer un contrôle. Vérifier qu'aucune carte n'est ajoutée et qu'une personne libre reprend la mission.

**Acceptance Scenarios**:

1. **Given** un relecteur libre dans le registre, **When** un contrôle est lancé, **Then** ce relecteur est réaffecté au contrôle, reçoit un nouveau brief, et sa carte existante repasse en mission.
2. **Given** un relecteur libre qui a déjà relu la PR, **When** un contrôle est lancé, **Then** il peut être réaffecté à ce contrôle.
3. **Given** une personne réaffectée, **When** elle reprend sa mission, **Then** elle conserve le contexte de sa conversation précédente.
4. **Given** aucune personne libre du rôle requis, **When** un agent de ce rôle est nécessaire, **Then** une nouvelle personne est recrutée et ajoutée au registre.

---

### User Story 3 - Libérer les personnes en fin de mission et tenir le registre (Priority: P2)

Quand une mission se termine (un relecteur remet son finding, un dev a commité ou échoué), la personne redevient libre. Sa carte reste sur le canvas. Les cartes créées à la main rejoignent le registre, et supprimer une carte retire la personne.

**Why this priority**: Sans libération, la réutilisation de US2 n'a pas lieu. Sans le registre complet, des personnes restent fantômes.

**Independent Test**: Terminer une mission de relecteur, vérifier son statut « libre » et sa carte encore visible. Supprimer une carte et vérifier qu'elle disparaît du registre.

**Acceptance Scenarios**:

1. **Given** un relecteur qui a remis son finding, **When** la mission se termine, **Then** son statut passe à « libre » et sa carte reste sur le canvas.
2. **Given** un dev qui a commité, **When** sa mission se termine, **Then** son statut passe à « libre ».
3. **Given** une carte d'agent créée à la main sur le canvas, **When** elle est ajoutée, **Then** sa personne apparaît dans le registre avec le statut « libre ».
4. **Given** une personne du registre, **When** sa carte est supprimée, **Then** la personne est retirée du registre.

---

### User Story 4 - Recycler les prénoms quand le pool est épuisé (Priority: P2)

Quand le pool de prénoms est épuisé, la personne recrutée reçoit un prénom du pool suivi d'un chiffre (ex. « Léo 2 »), distinct de tous les noms déjà présents dans le registre.

**Why this priority**: Garde des noms lisibles et distincts même pour un workspace qui recrute beaucoup de personnes.

**Independent Test**: Remplir le pool, recruter une personne de plus. Vérifier qu'elle reçoit le même prénom suivi d'un chiffre, et qu'aucun nom du registre n'est dupliqué.

**Acceptance Scenarios**:

1. **Given** un pool de prénoms épuisé, **When** une personne est recrutée, **Then** elle reçoit un prénom du pool suivi d'un chiffre, par exemple « Léo 2 ».
2. **Given** deux personnes du registre, **When** un prénom est recruté, **Then** il est distinct de ceux déjà présents dans le registre.

---

### User Story 5 - Suivre le statut et l'historique de chaque personne (Priority: P2)

Chaque personne du canvas affiche son affectation, son statut terminal et la dernière ligne d'état écrite par son CLI. Un clic droit ouvre un menu radial qui donne accès au brief et à l'historique CLI, lequel se met à jour en direct.

**Why this priority**: Permet de suivre une personne sans ouvrir son terminal, et de retrouver ce qu'elle a fait après la fermeture de sa carte.

**Independent Test**: Lancer une mission, vérifier que la carte affiche l'affectation et la ligne d'état écrite par le CLI, puis ouvrir le brief et l'historique par clic droit. Vérifier que l'historique continue de se remplir et reste accessible après fermeture de la carte.

**Acceptance Scenarios**:

1. **Given** une personne en mission qui a écrit son fichier de statut, **When** sa carte s'affiche, **Then** elle montre « en mission », son statut terminal et la dernière ligne d'état.
2. **Given** une personne qui n'a encore écrit aucune ligne d'état, **When** sa carte s'affiche, **Then** elle montre une ligne neutre, sans texte inventé.
3. **Given** un clic droit sur la carte d'un orchestrateur, d'un relecteur, d'un dev ou d'un architecte, **When** l'action « Voir le brief » est choisie, **Then** le brief remis à cette personne s'ouvre en lecture seule.
4. **Given** un clic droit sur la carte d'une personne, **When** l'action « Voir l'historique CLI » est choisie, **Then** la sortie et les saisies s'affichent, se mettent à jour en direct, et restent disponibles après fermeture de la carte.
5. **Given** une personne qui change de statut, **When** le changement a lieu, **Then** une ligne le consigne dans l'historique CLI, et le workspace n'affiche que la couleur de statut.

---

### Edge Cases

- Que se passe-t-il si un relecteur réaffecté est encore en train de tourner au moment du nouveau brief ? Il ne peut être réaffecté que s'il est libre.
- Comment le plafond de 4 relecteurs s'applique-t-il quand des relecteurs libres existent d'une revue précédente ? Seuls les relecteurs en mission dans la revue en cours comptent.
- Que se passe-t-il si une carte est supprimée pendant sa mission ? La personne est retirée du registre et la mission est arrêtée.
- Que se passe-t-il si le registre contient une personne d'un rôle différent du rôle requis ? Elle n'est pas réaffectée, une nouvelle personne du bon rôle est recrutée.
- Que se passe-t-il si un espace de travail n'a encore aucune personne recrutée ? Le registre démarre vide et se remplit au premier recrutement.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le système MUST donner à chaque personne recrutée un prénom du pool, distinct de ceux déjà présents dans le registre de l'espace de travail.
- **FR-002**: Le système MUST présenter la création d'un agent comme un recrutement : une personne avec un prénom, un rôle et une CLI. Une carte est seulement sa présence sur le canvas.
- **FR-003**: Le système MUST tenir un registre des personnes par espace de travail, persistant entre les revues, avec pour chaque personne son rôle, sa CLI, son statut (« libre » ou « en mission ») et la carte liée.
- **FR-004**: Le système MUST nommer par prénom toutes les personnes recrutées : orchestrateur, relecteurs, devs, architecte et orchestrateur de correction. (remplacée par 016 FR-004 sur ce point)
- **FR-005**: Le système MUST afficher un logo de rôle uniquement sur les cartes de l'orchestrateur et de l'architecte.
- **FR-006**: Le système MUST réaffecter une personne libre du rôle requis avant de recruter une nouvelle personne, à chaque nouveau cycle (contrôle, correction, relance).
- **FR-007**: Le système MUST permettre de réaffecter un relecteur libre à un contrôle même s'il a déjà relu la PR.
- **FR-008**: Le système MUST donner à une personne réaffectée un nouveau brief et reprendre sa conversation précédente (session CLI déjà stockée dans la carte, `terminal.sessionId`), sur sa carte existante, sans créer de nouvelle carte.
- **FR-009**: Le système MUST faire passer une personne en « en mission » à son affectation et en « libre » à la fin de sa mission (finding remis pour un relecteur ; commit ou échec pour un dev ; fin de session pour l'orchestrateur et l'architecte, qui restent alors réutilisables d'un cycle à l'autre sans recréation de carte). Chaque changement de statut est écrit dans l'historique CLI de la personne. Le workspace n'affiche rien de plus que la couleur de statut.
- **FR-010**: Le système MUST conserver les cartes sur le canvas après la fin d'une mission.
- **FR-011**: Le système MUST appliquer le plafond de 4 relecteurs au nombre de relecteurs en mission dans la revue en cours.
- **FR-012**: Le système MUST ajouter un chiffre au prénom (ex. « Léo 2 ») quand le pool de prénoms est épuisé, de sorte que le nom reste distinct de ceux présents dans le registre.
- **FR-013**: Le système MUST ajouter au registre toute carte d'agent créée à la main sur le canvas.
- **FR-014**: Le système MUST retirer une personne du registre quand sa carte est supprimée.
- **FR-015**: Le système MUST utiliser un identifiant stable pour les fichiers de contrat par relecteur (dossier de revue et findings), distinct du prénom affiché.
- **FR-016**: Le système MUST conserver le comportement actuel des cycles de correction et de contrôle (limite à quatre cycles, contrôle dans son dossier propre) à l'exception de la réutilisation et du nommage décrits ci-dessus.
- **FR-017**: Le système MUST permettre à chaque personne en mission d'écrire son activité courante dans un fichier de statut propre à son identifiant stable (`status/<id>.md`), mis à jour à chaque étape, avec une ligne d'état lisible et l'heure de la dernière mise à jour.
- **FR-018**: Le système MUST afficher sur la carte de chaque personne deux informations distinctes : son affectation (« libre » ou « en mission ») et son statut de supervision (en attente / actif / erreur / inactif, soit waiting / active / error / idle), ainsi que la dernière ligne d'état de son fichier de statut pour une personne en mission. Tant qu'aucune ligne d'état n'a été écrite, la carte affiche une ligne neutre, sans texte inventé.
- **FR-019**: Le système MUST proposer, par clic droit sur la carte d'un orchestrateur (de review ou de correction), d'un relecteur, d'un dev ou d'un architecte, un menu radial de même type que celui du clic droit dans le workspace. L'action « Voir le brief » ouvre dans une modale en lecture seule le brief remis à cette personne (`briefs/<id>.md`).
- **FR-020**: Le système MUST proposer, par clic droit sur la carte d'une personne, un menu radial de même type que celui du workspace. L'action « Voir l'historique CLI » ouvre dans une modale le journal de la session terminal de cette personne (sortie et saisies). Le journal est écrit dans un fichier par personne (`logs/<id>.log`), Le journal se met à jour en direct et reste disponible après fermeture de la carte ou redémarrage. Il a une limite de taille par personne : au-delà de 1 Mio, les lignes les plus anciennes sont supprimées (réécriture dès 2 Mio). Il est supprimé quand la personne est retirée du registre (FR-014). La carte n'affiche pas le terminal vivant : c'est un résumé (statut, dernière ligne d'état). Le processus CLI continue de tourner en arrière-plan ; l'historique est le seul accès à sa sortie depuis la carte.

### Key Entities

- **Personne**: un agent recruté. Attributs : prénom, rôle (orchestrateur, relecteur, dev, architecte, orchestrateur de correction), CLI, statut (« libre » ou « en mission »), carte liée, identifiant stable.
- **Registre**: l'ensemble des personnes d'un espace de travail, persistant entre les revues.
- **Carte**: la présence visuelle d'une personne sur le canvas. Une personne a au plus une carte active ; une carte reste visible après sa mission.
- **Mission**: un travail confié à une personne dans une revue ou une correction (brief, cycle, résultat).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100 % des agents recrutés lors d'une revue ou d'une correction portent un prénom visible sur leur carte.
- **SC-002**: Un contrôle lancé après les devs ne crée aucune nouvelle carte quand au moins une personne du rôle requis est libre.
- **SC-003**: Une personne réaffectée reprend sa conversation précédente dans 100 % des cas où elle est réutilisée.
- **SC-004**: Après la fin d'une mission, la personne est libre et sa carte reste visible dans 100 % des cas.
- **SC-005**: Aucun prénom n'apparaît en double dans le registre d'un espace de travail à un instant donné.

## Assumptions

- Le registre est propre à chaque espace de travail et n'est pas partagé entre espaces.
- Le pool de prénoms existant est conservé. Quand le pool est épuisé, un chiffre est ajouté au prénom (ex. « Léo 2 »).
- La légende des statuts n'apparaît que dans le Panneau des agents (carte `agents-panel`).
- Le contrôle peut être confié à un relecteur qui a déjà relu la PR : le contexte est une aide, pas une contrainte.
- Seules les personnes en CLI copilot sont recrutées comme relecteurs, comme aujourd'hui.
- Les dossiers de cycles existants (briefs, findings) restent lisibles ; seule la façon de nommer les fichiers par relecteur change.
- Les détails d'implémentation (structure du registre, format de persistance, mécanisme de reprise de session) sont traités en phase de plan.
