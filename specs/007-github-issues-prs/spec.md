# Feature Specification: Modules GitHub Issues et Pull Requests

**Feature Branch**: `007-github-issues-prs`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "Intégrer 2 nouveaux types de module : un module qui affiche la liste des issues d'un repo GitHub, et un module qui affiche la liste des PR d'un repo GitHub. Ces modules doivent être uniques sur un workspace."

## Clarifications

### Session 2026-12-01

- Q: Que signifie « unique sur un workspace » ? → A: Un module Issues et un module PR par workspace, soit deux au maximum.
- Q: D'où vient le repo affiché ? → A: Du remote git du dossier du workspace. Si ce remote est absent ou n'est pas sur github.com, l'utilisateur saisit owner/repo.
- Q: Comment l'app accède-t-elle à GitHub ? → A: Elle réutilise la connexion GitHub déjà active sur la machine. Aucun token n'est saisi ni stocké par Swarmify.
- Q: Quels filtres en V1 ? → A: L'état seulement (ouvert, fermé, tous). Labels, assigné, auteur et brouillon sont hors V1.
- Q: Quand la liste est-elle rechargée ? → A: Bouton manuel et rechargement automatique toutes les 5 minutes.
- Q: Que se passe-t-il au clic sur un élément ? → A: La page GitHub s'ouvre dans le navigateur.
- Q: Les modules permettent-ils d'agir sur GitHub ? → A: Non en V1. Lecture seule : aucune création, commentaire ni fusion.
- Q: Ces modules remplacent-ils la carte Git prévue en V2 ? → A: Oui. Ce sont les cartes Git de la V2, avec ce périmètre.
- Q: Le repo d'un module peut-il être changé après sa création ? → A: Oui, depuis le module, sans perdre le filtre ni la position.
- Q: Quand le dossier a plusieurs remotes GitHub, lequel utiliser ? → A: Le remote « origin » s'il pointe vers github.com. Sinon, saisie owner/repo.
- Q: La V1 doit-elle gérer GitHub Enterprise, ou seulement github.com ? → A: github.com uniquement. Un remote vers un autre hôte est traité comme absent.
- Q: Après une erreur de chargement, le rechargement automatique continue-t-il ? → A: Oui, sauf quota atteint : il est alors suspendu jusqu'à l'actualisation manuelle.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Consulter les issues du repo du workspace (Priority: P1)

En tant qu'utilisateur, je veux voir les issues du repo GitHub de mon workspace dans un module du board, pour garder mes sujets ouverts sous les yeux à côté de mes agents et de mes notes.

**Why this priority**: C'est le premier module demandé et la base de la feature. Sans liste d'issues, le module n'a pas de valeur.

**Independent Test**: Sur un workspace dont le dossier pointe vers un repo GitHub, ajouter un module Issues et vérifier que la liste des issues ouvertes s'affiche, puis qu'un clic ouvre la bonne page GitHub.

**Acceptance Scenarios**:

1. **Given** un workspace dont le dossier a un remote GitHub, **When** l'utilisateur ajoute un module Issues, **Then** le module affiche les issues ouvertes de ce repo, les plus récemment mises à jour en premier.
2. **Given** un module Issues affiché, **When** l'utilisateur clique sur une issue, **Then** la page de cette issue s'ouvre dans le navigateur.
3. **Given** un workspace dont le dossier n'a pas de remote GitHub, **When** l'utilisateur ajoute un module Issues, **Then** le module demande de saisir owner/repo avant d'afficher la liste.
4. **Given** un module Issues affiché, **When** la liste est chargée, **Then** chaque élément montre son numéro, son titre, son état, son auteur et sa date de mise à jour.

---

### User Story 2 - Consulter les pull requests du repo du workspace (Priority: P1)

En tant qu'utilisateur, je veux voir les pull requests du même repo dans un module distinct, pour suivre les revues en cours sans quitter le board.

**Why this priority**: Demandé au même titre que les issues. Il réutilise le même mécanisme de liste et de repo.

**Independent Test**: Sur un workspace avec un repo GitHub, ajouter un module PR et vérifier que la liste des PR ouvertes s'affiche, puis qu'un clic ouvre la PR dans le navigateur.

**Acceptance Scenarios**:

1. **Given** un workspace dont le dossier a un remote GitHub, **When** l'utilisateur ajoute un module PR, **Then** le module affiche les PR ouvertes de ce repo, les plus récemment mises à jour en premier.
2. **Given** un module PR affiché, **When** l'utilisateur clique sur une PR, **Then** la page de cette PR s'ouvre dans le navigateur.
3. **Given** un module PR et un module Issues dans le même workspace, **When** l'utilisateur consulte les deux, **Then** chacun affiche ses propres éléments et les deux utilisent le même repo.

---

### User Story 3 - Un seul module de chaque type par workspace (Priority: P2)

En tant qu'utilisateur, je veux qu'un workspace ne contienne qu'un module Issues et qu'un module PR, pour ne pas multiplier les listes identiques.

**Why this priority**: C'est une règle explicite de la demande, mais elle ne bloque pas la consultation des listes.

**Independent Test**: Dans un workspace qui a déjà un module Issues, tenter d'en ajouter un second et vérifier que l'ajout est refusé. Vérifier qu'un module PR reste ajoutable dans ce même workspace.

**Acceptance Scenarios**:

1. **Given** un workspace avec un module Issues, **When** l'utilisateur tente d'en ajouter un second, **Then** l'ajout est refusé et un message indique que le module existe déjà.
2. **Given** un workspace avec un module Issues, **When** l'utilisateur ajoute un module PR, **Then** l'ajout réussit.
3. **Given** deux workspaces différents, **When** chacun ajoute un module Issues, **Then** les deux ajouts réussissent.
4. **Given** un module Issues supprimé, **When** l'utilisateur en ajoute un nouveau dans le même workspace, **Then** l'ajout réussit.

---

### User Story 4 - Filtrer par état et actualiser (Priority: P2)

En tant qu'utilisateur, je veux choisir si je vois les éléments ouverts, fermés ou tous, et recharger la liste à la demande ou automatiquement, pour que le module reflète l'état réel du repo.

**Why this priority**: Améliore l'usage des modules P1 sans bloquer leur première livraison.

**Independent Test**: Fermer une issue sur GitHub, puis vérifier qu'elle disparaît de la liste « ouverts » après actualisation, et qu'elle apparaît dans « fermés ».

**Acceptance Scenarios**:

1. **Given** un module Issues, **When** l'utilisateur choisit « fermés », **Then** seules les issues fermées s'affichent.
2. **Given** un module affiché avec le filtre « ouverts », **When** l'utilisateur clique sur le bouton d'actualisation, **Then** la liste reflète l'état actuel sur GitHub.
3. **Given** un module affiché, **When** 5 minutes se sont écoulées, **Then** la liste est rechargée sans action de l'utilisateur.

---

### Edge Cases

- Le dossier du workspace n'est pas un dépôt git, ou son remote n'est pas sur github.com : saisie manuelle de owner/repo.
- Le repo saisi n'existe pas ou n'est pas accessible avec la connexion GitHub de la machine : le module affiche un message d'erreur clair, sans bloquer le reste du board.
- L'utilisateur n'est pas connecté à GitHub sur cette machine : le module indique qu'il faut se connecter, avec la liste vide.
- Pas de réseau ou GitHub indisponible : le module affiche l'erreur et propose l'actualisation manuelle.
- Quota de requêtes GitHub atteint : le module affiche un message et suspend le rechargement automatique jusqu'à l'actualisation manuelle.
- Repo sans aucune issue ou PR : le module affiche un état vide explicite.
- Le dossier du workspace change ou est supprimé après création du module : le module garde le repo enregistré et signale l'erreur au premier chargement qui échoue.
- Le fichier de board contient deux modules du même type (import ou édition manuelle) : le premier est conservé, les suivants sont écartés avec un avertissement, et le board se charge.
- Un élément apparaît et disparaît pendant le rechargement automatique : la liste est remplacée sans perdre le défilement ni le filtre choisi.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le système MUST proposer deux types de module : « Issues » et « Pull requests ».
- **FR-002**: Le système MUST n'autoriser qu'un module Issues et un module Pull requests par workspace.
- **FR-003**: Une tentative d'ajout d'un second module du même type dans un workspace MUST être refusée avec un message explicite.
- **FR-004**: Le repo affiché MUST être déduit du remote git du dossier du workspace lorsqu'il pointe vers github.com. Si le dossier a plusieurs remotes, c'est le remote « origin » qui est utilisé, s'il pointe vers github.com.
- **FR-005**: Lorsque le repo ne peut pas être déduit, le système MUST demander à l'utilisateur de saisir owner/repo avant d'afficher la liste.
- **FR-006**: Le système MUST afficher les issues (module Issues) ou les pull requests (module Pull requests) du repo, sans les mélanger.
- **FR-007**: Chaque élément MUST afficher son numéro, son titre, son état, son auteur et sa date de dernière mise à jour.
- **FR-008**: Par défaut, la liste MUST montrer les éléments ouverts, du plus récemment mis à jour au plus ancien.
- **FR-009**: Le filtre d'état MUST proposer « ouverts », « fermés » et « tous ». Aucun autre filtre n'est proposé en V1.
- **FR-010**: Un clic sur un élément MUST ouvrir sa page GitHub dans le navigateur.
- **FR-011**: Le système MUST utiliser la connexion GitHub déjà active sur la machine. Swarmify MUST NOT demander, afficher ni stocker de token.
- **FR-012**: Le module MUST proposer un bouton d'actualisation manuelle.
- **FR-013**: Le module MUST recharger sa liste automatiquement toutes les 5 minutes. Après une erreur, ce rechargement continue, sauf si le quota GitHub est atteint : il est alors suspendu jusqu'à l'actualisation manuelle.
- **FR-014**: Les modules MUST être en lecture seule : aucune création, modification, commentaire ou fusion depuis Swarmify. Exception explicite, limitée à la spec 011 (`specs/011-publication-commentaires-github/`) : la publication automatique, à la fin d'une review, d'un commentaire inline ou général proposé par l'orchestrateur (sans validation humaine, voir spec 011 US2). Exception explicite, limitée à la spec 012 (`specs/012-correction-merge-pr/`, FR-020) : le fast-forward de la branche de la PR après une correction, uniquement quand toutes les conditions de merge sont vraies. Toute autre écriture GitHub (revue globale, approbation, fusion, label, édition ou suppression de commentaire) reste interdite.
- **FR-015**: Une erreur de chargement (non connecté, repo introuvable, hors ligne, quota atteint) MUST s'afficher dans le module avec un message compréhensible, sans bloquer les autres cartes.
- **FR-016**: Le module MUST conserver son repo, son filtre et sa position sur le board lors d'un redémarrage de l'application.
- **FR-017**: Les deux modules MUST faire partie du board de leur workspace : ils sont sauvegardés et restaurés avec lui, et suivent son export et son import.
- **FR-018**: L'utilisateur MUST pouvoir changer le repo d'un module depuis ce module. Ce changement conserve le filtre d'état et la position du module sur le board.

### Key Entities *(include if feature involves data)*

- **Module GitHub**: une carte du board de type Issues ou Pull requests. Attributs : type, workspace de rattachement, repo (owner/repo), filtre d'état choisi.
- **Élément de liste**: une issue ou une pull request vue depuis le module. Attributs : numéro, titre, état, auteur, date de dernière mise à jour, adresse de la page GitHub. Il n'est pas stocké par Swarmify : il est toujours rechargé depuis GitHub.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Sur un workspace relié à un repo GitHub, la liste des éléments ouverts s'affiche en moins de 3 secondes après l'ajout du module, connexion normale.
- **SC-002**: 100 % des tentatives d'ajout d'un second module du même type dans un workspace sont refusées avec un message.
- **SC-003**: Un élément de la liste ouvre sa page GitHub en un seul clic.
- **SC-004**: Un changement d'état fait sur GitHub apparaît dans le module après une actualisation manuelle, ou au plus 5 minutes plus tard sans action.
- **SC-005**: Dans 100 % des cas d'erreur listés dans les cas limites (non connecté, repo introuvable, hors ligne, quota), le module affiche un message et le reste du board reste utilisable.
- **SC-006**: Un utilisateur peut configurer un module Issues ou PR pour un workspace sans aide, en moins de 30 secondes, lorsque le dossier a un remote GitHub.

## Assumptions

- Les workspaces sont livrés : le board est stocké par workspace (`Workspace.folder`, `save_board` / `load_board`). Cette feature s'appuie sur ce stockage sans le modifier. `BOARD_FILE_VERSION` reste à 1 : une version antérieure de Swarmify refuse un board contenant des modules GitHub (risque accepté, mono-utilisateur).
- L'utilisateur a déjà une connexion GitHub active sur sa machine, et ses droits suffisent pour lire le repo.
- Seuls les dépôts hébergés sur github.com sont concernés en V1. GitHub Enterprise est hors V1.
- La liste affiche les 30 éléments les plus récemment mis à jour ; la pagination est hors V1.
- Le repo d'un module se change depuis ce module (voir FR-018) ; il n'est pas nécessaire de le supprimer.
- Les listes ne sont pas conservées hors ligne : sans réseau, le module affiche l'erreur.
- Les modules Issues et Pull requests sont les cartes Git de la V2 annoncée dans le [design initial](C:/Devs/Swarmify/docs/superpowers/specs/2026-11-24-swarmify-design.md) ; leur périmètre se limite à issues et PR.
