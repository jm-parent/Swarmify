# Feature Specification: Carte « rapport de PR » en sortie du groupe reviewers

**Feature Branch**: `008-pr-report-card`

**Created**: 2026-12-03

**Status**: Draft

**Input**: User description: "Ajouter un module « rapport de PR » qui apparaît en sortie du groupe de reviewers quand l'orchestrateur signale qu'une review de PR est terminée. Il affiche le rapport de la review."

**Programme**: [docs/programs/pr-review.md](../../docs/programs/pr-review.md), feature 008.

## Clarifications

### Session 2026-12-03

- Q: Quand un reviewer doit-il être compté comme « en échec » (FR-006) ? → A: Quand son processus se termine en erreur, ou quand il se termine sans écrire son fichier de constats dans le dossier de review.
- Q: Quels niveaux de sévérité utiliser pour classer les constats du rapport (FR-007) ? → A: Quatre niveaux fixes, du plus grave au moins grave : critique, majeur, mineur, suggestion. Un constat hors de ces niveaux est classé comme rapport mal formé (FR-010).
- Q: Que doit afficher la carte si l'application est fermée ou plante pendant une review, sans fin signalée ? → A: Elle passe à « terminée avec erreur », avec la raison « review interrompue ». Aucun nouvel état n'est ajouté.
- Q: Après un redémarrage de Swarmify, les cartes de rapport des reviews passées doivent-elles réapparaître sur le canvas ? → A: Oui. Chaque carte est recréée au démarrage depuis le dossier de review sur disque, sans dépendre du canvas sauvegardé.
- Q: Quelle forme doit prendre le lien visible entre le groupe reviewers et sa carte « rapport de PR » (FR-002) ? → A: Une flèche tracée sur le canvas entre la sortie du groupe et la carte.
- Q: Dans quel ordre les rapports d'un même groupe s'empilent-ils sous sa sortie (FR-002) ? → A: La plus récente est la plus proche du groupe, les anciennes descendent en dessous.
- Q: La flèche animée doit-elle tourner seulement pendant que la review est en cours (FR-002) ? → A: Oui, animée pendant « en cours » seulement. Elle est figée quand la review est terminée ou en erreur, et désactivée si l'utilisateur réduit les animations.
- Q: Une carte rapport déplacée à la main doit-elle revenir à sa place automatique (FR-002) ? → A: Non. La position manuelle est conservée, et le décalage automatique n'est réappliqué que lorsque le groupe est déplacé.
- Q: La position manuelle d'une carte rapport doit-elle survivre à un redémarrage de Swarmify (FR-002) ? → A: Non. Après un redémarrage, la carte revient à sa place calculée. La position n'est pas sauvegardée dans le canvas.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Lire le rapport d'une review terminée (Priority: P1)

En tant qu'utilisateur, quand l'équipe de reviewers a fini de revoir une PR, je veux trouver le rapport de la review sur le canvas, relié au groupe qui l'a produit, pour le lire sans chercher de fichier.

**Why this priority**: C'est le résultat attendu de toute la feature de review. Sans lui, le travail des reviewers n'est pas consultable depuis Swarmify.

**Independent Test**: Créer un groupe reviewers avec un rapport de review déjà écrit, déclencher la signalisation de fin, et vérifier qu'une carte « rapport de PR » apparaît en sortie du groupe avec le contenu du rapport.

**Acceptance Scenarios**:

1. **Given** un groupe reviewers dont la review est terminée et dont le rapport est écrit, **When** l'orchestrateur signale la fin de la review, **Then** une carte « rapport de PR » apparaît en sortie du groupe et affiche le rapport.
2. **Given** une carte « rapport de PR » affichée, **When** l'utilisateur la fait défiler, **Then** il lit tout le rapport sans que la carte ne sorte de son cadre.
3. **Given** une carte « rapport de PR » affichée, **When** l'utilisateur la déplace, **Then** elle reste liée au groupe reviewers et suit le groupe s'il est déplacé.

---

### User Story 2 - Suivre l'avancement de la review (Priority: P2)

En tant qu'utilisateur, je veux voir qu'une review est en cours, terminée ou en échec, directement sur la carte de rapport, pour savoir où en est l'équipe sans ouvrir chaque reviewer.

**Why this priority**: Utile dès que la review dure, mais le rapport final (P1) suffit à la valeur de base.

**Independent Test**: Créer une carte de rapport dans l'état « en cours », puis la faire passer à « terminée », et vérifier que son affichage change sans rechargement.

**Acceptance Scenarios**:

1. **Given** une review en cours, **When** la carte de rapport est affichée, **Then** elle indique « review en cours » et n'affiche pas encore de rapport.
2. **Given** une review dont un reviewer a échoué, **When** l'orchestrateur signale la fin, **Then** la carte indique « terminée avec erreur » et affiche le rapport partiel avec la raison de l'échec.

---

### User Story 3 - Comprendre un rapport en un coup d'œil (Priority: P3)

En tant qu'utilisateur, je veux que les constats du rapport soient classés par sévérité et pointent vers un fichier et une ligne, pour savoir quoi corriger en premier.

**Why this priority**: Améliore la lecture, mais le contenu brut du rapport reste utilisable sans ce classement.

**Independent Test**: Afficher un rapport contenant des constats de sévérités différentes, et vérifier qu'ils sont regroupés par sévérité, les plus graves en premier.

**Acceptance Scenarios**:

1. **Given** un rapport avec des constats de plusieurs sévérités, **When** la carte l'affiche, **Then** les constats sont regroupés par sévérité, du plus grave au moins grave.
2. **Given** un constat qui cite un fichier et une ligne, **When** l'utilisateur le lit, **Then** la référence fichier:ligne est visible.

---

### Edge Cases

- Que se passe-t-il si le fichier de rapport n'existe pas quand la fin est signalée ? La carte affiche « rapport introuvable » avec le chemin attendu, sans bloquer le canvas.
- Que se passe-t-il si le rapport est vide ou mal formé ? La carte affiche le contenu brut lisible et un avertissement, sans planter.
- Que se passe-t-il si le groupe reviewers est supprimé pendant la review ? La carte de rapport est supprimée avec lui, comme les autres cartes du groupe. Cette suppression n'écrit pas de fermeture : la review n'est pas marquée comme fermée par l'utilisateur.
- Que se passe-t-il si une deuxième review tourne dans le même groupe ? Chaque review a sa propre carte de rapport. Les anciennes cartes restent sur le canvas.
- Que se passe-t-il si le rapport est très long (plusieurs centaines de constats) ? La carte reste utilisable avec défilement vertical, sans bloquer l'interface.
- Que se passe-t-il si l'application est fermée ou plante pendant la review, sans fin signalée ? Au redémarrage, la carte passe à « terminée avec erreur » avec la raison « review interrompue ». Elle ne reste pas « en cours ».
- Que se passe-t-il si l'utilisateur ferme la carte pendant la review ? Elle n'est pas recréée. Le rapport reste consultable dans le dossier de review.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le système DOIT proposer un type de carte « rapport de PR ».
- **FR-002**: Le système DOIT placer une carte « rapport de PR » en sortie d'un groupe reviewers, la relier à ce groupe par une flèche visible sur le canvas, et la faire suivre quand le groupe est déplacé. Les cartes de rapport d'un même groupe s'empilent verticalement sous la sortie du groupe, la plus récente étant la plus proche. La flèche est animée pendant que la review est en cours, et figée quand elle est terminée ou en erreur ; l'animation est désactivée si l'utilisateur réduit les animations. Une carte déplacée à la main garde sa position jusqu'au prochain déplacement du groupe, et revient à sa place calculée après un redémarrage.
- **FR-003**: Le système DOIT créer la carte quand l'orchestrateur signale le début d'une review, dans l'état « en cours ». Au démarrage de Swarmify, chaque carte de rapport est recréée depuis le dossier de review sur disque, sans dépendre du canvas sauvegardé.
- **FR-004**: Le système DOIT faire passer la carte à l'état « terminée » quand l'orchestrateur signale la fin de la review.
- **FR-005**: Le système DOIT afficher, dans l'état terminé, le contenu du rapport de la review, en lecture seule.
- **FR-006**: Le système DOIT indiquer, dans l'état terminé avec erreur, qu'au moins un reviewer a échoué, avec la raison. Un reviewer est en échec quand son processus se termine en erreur, ou quand il se termine sans écrire son fichier de constats dans le dossier de review.
- **FR-007**: Le système DOIT regrouper les constats du rapport par sévérité, du plus grave au moins grave, quand le rapport suit le format attendu. Les quatre niveaux fixes sont : critique, majeur, mineur, suggestion.
- **FR-008**: Le système DOIT afficher la référence fichier:ligne de chaque constat quand elle est fournie.
- **FR-009**: Le système NE DOIT PAS permettre de modifier le contenu du rapport depuis la carte.
- **FR-010**: Le système DOIT afficher un message d'erreur explicite sur la carte si le rapport est absent ou illisible, sans bloquer le canvas. Si le rapport est lisible mais mal formé (par exemple un constat hors des quatre niveaux de sévérité), il DOIT afficher le contenu brut avec un avertissement.
- **FR-011**: Le système DOIT permettre à l'utilisateur de déplacer et de fermer la carte comme les autres cartes du canvas.

### Key Entities

- **Review**: une revue d'une PR par un groupe reviewers. Attributs : identifiant, référence de la PR, groupe propriétaire, état (en cours, terminée, terminée avec erreur), date de fin.
- **Rapport de PR**: le document de synthèse d'une review. Attributs : identifiant de la review, contenu, liste de constats.
- **Constat**: un point relevé par un reviewer. Attributs : sévérité, description, référence fichier:ligne facultative, reviewer d'origine.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Quand l'orchestrateur signale la fin d'une review, la carte de rapport affiche le contenu complet dans les 5 secondes.
- **SC-002**: 100 % des reviews terminées dont le groupe existe sur le canvas ont une carte de rapport visible, reliée à ce groupe.
- **SC-003**: Un rapport de 100 constats reste lisible et défilable sans sortir de la carte ni bloquer l'interface.
- **SC-004**: Un rapport absent ou mal formé produit un message d'erreur explicite dans 100 % des cas, sans fermer ni figer l'application.

## Assumptions

- Une carte de rapport est créée par review. Les cartes des reviews précédentes restent sur le canvas.
- La carte de rapport est placée en sortie du groupe reviewers et reste liée à lui. La spec 002 ne couvre que les agents membres d'un groupe, pas les cartes de sortie : ce lien est donc défini ici, et le plan précise le mécanisme de suivi.
- Le rapport est un fichier markdown écrit par l'orchestrateur dans le dossier de review. Son format exact est défini par la feature 009 ou 010, pas ici. Cette spec suppose seulement des constats regroupés par sévérité, avec une référence fichier:ligne facultative.
- La carte est en lecture seule en V1. Il n'y a ni édition du rapport, ni publication depuis la carte. La publication sur GitHub relève de la feature 011.
- Les cartes reviewers restent sur le canvas après la review. Leur gestion relève de la feature 009.
- La carte ne refait pas le travail de la review. Elle affiche seulement ce que l'orchestrateur a produit.
- Une seule review est affichée à la fois par carte. Pas de comparaison entre deux reviews dans cette feature.
- Dépendance : groupes (spec 002). La carte de rapport n'a pas besoin de la PR elle-même pour s'afficher, seulement du dossier de review.
