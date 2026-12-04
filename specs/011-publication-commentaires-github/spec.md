# Feature Specification: Publication des commentaires GitHub validés

**Feature Branch**: `agents/pr-review-affecter-equipe`

**Created**: 2026-12-04

**Status**: Draft

**Input**: User description: "Publication des commentaires GitHub : l'orchestrateur propose des commentaires inline sur la PR, et l'utilisateur valide chacun avant publication. Le rapport local reste dans Swarmify. Numéro 011 selon le programme pr-review, avant 010 qui n'existe pas encore. Dépend de 008 (rapport), 009 (dossier de review et reviewers) et 010 (lien PR ↔ groupe)."

## Clarifications

### Session 2026-12-04

- Q: Le rapport local est-il remplacé par des commentaires GitHub ? → A: Non. Le rapport reste local dans Swarmify ; les commentaires GitHub sont une sortie séparée, optionnelle et validée (décision du programme `docs/programs/pr-review.md`, ligne 26).
- Q: Les commentaires sont-ils inline ou une seule review globale ? → A: Inline, un commentaire par proposition, chacun validé séparément (décision du programme, ligne 26).
- Q: Cette feature contredit-elle la lecture seule de la spec 007 ? → A: Oui, par exception explicite et limitée : la seule écriture autorisée est la publication d'un commentaire que l'utilisateur a validé (FR-014). Le reste de 007 reste en lecture seule.
- Q: Qui écrit les propositions de commentaires ? → A: L'orchestrateur, dans un fichier structuré du dossier de review. Swarmify ne déduit rien du texte du rapport.
- Q1: Une proposition vise une ligne hors du diff de la PR (GitHub refuse l'inline). Que fait Swarmify ? → A: Publier en commentaire général de la PR, avec le fichier et la ligne écrits dans le texte. Jamais en inline.
- Q2: Quel compte publie ? → A: Le compte gh actif de l'utilisateur. Swarmify ne stocke aucun identifiant.
- Q3: Peut-on modifier le texte avant publication ? → A: Non en v1. Le texte est accepté ou rejeté tel quel.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Valider puis publier un commentaire inline (Priority: P1)

Une review est terminée. Le rapport de PR affiche les commentaires proposés par l'orchestrateur, chacun avec le fichier, la ligne, le reviewer qui l'a proposé et son texte. L'utilisateur lit une proposition et clique sur « Publier ». Le commentaire apparaît sur la PR, à la ligne indiquée, et la carte affiche le lien vers ce commentaire.

**Why this priority**: C'est la valeur demandée : passer des retours de la review à la PR sur GitHub, sans copier-coller.

**Independent Test**: Terminer une review qui propose un commentaire sur un fichier et une ligne du diff. Cliquer sur « Publier ». Vérifier que le commentaire existe sur la PR, à la bonne ligne, et que la carte affiche son lien.

**Acceptance Scenarios**:

1. **Given** une review terminée avec une proposition valide, **When** l'utilisateur clique sur « Publier » pour cette proposition, **Then** un commentaire inline est créé sur la PR, sur la ligne proposée, et la proposition passe à l'état `publiée` avec le lien du commentaire.
2. **Given** une proposition à l'état `en attente`, **When** l'utilisateur ne clique sur rien, **Then** aucun commentaire n'est publié.
3. **Given** trois propositions valides, **When** l'utilisateur en publie une seule, **Then** seules cette proposition change d'état et les deux autres restent `en attente`.

---

### User Story 2 - Rien n'est publié sans validation (Priority: P1)

Swarmify ne publie jamais de commentaire de lui-même, ni à la fin de la review, ni à la lecture du fichier de propositions. Chaque publication demande un clic explicite sur la proposition concernée.

**Why this priority**: Un commentaire publié sur une PR d'équipe est visible de tous et ne se retire pas proprement. La validation humaine est la condition de sécurité de la feature.

**Independent Test**: Terminer une review avec cinq propositions valides, puis attendre. Vérifier qu'aucun commentaire n'est créé sur la PR tant qu'aucun clic n'a eu lieu.

**Acceptance Scenarios**:

1. **Given** une review terminée avec des propositions valides, **When** aucun clic n'a eu lieu, **Then** la PR n'a reçu aucun nouveau commentaire.
2. **Given** une proposition rejetée, **When** l'utilisateur tente de la publier ensuite, **Then** aucune publication n'a lieu et la proposition reste `rejetée`.

---

### User Story 3 - Propositions invalides signalées sans bloquer les autres (Priority: P2)

L'orchestrateur peut proposer une entrée mal formée (reviewer inconnu, champ manquant, ligne non numérique). Swarmify rejette cette entrée seule, en indique la raison sur le rapport, et laisse les autres propositions valides utilisables. Une proposition qui vise une ligne hors du diff de la PR suit la règle choisie en clarification (FR-003).

**Why this priority**: Contrairement au plan de dispatch (009), une mauvaise proposition ne doit pas empêcher la publication des bonnes : chaque commentaire est une action indépendante.

**Independent Test**: Fournir un fichier de propositions avec une entrée valide, une entrée sans ligne et une entrée avec un reviewer inconnu. Vérifier que l'entrée valide est proposée, que les deux autres sont affichées comme rejetées avec une raison.

**Acceptance Scenarios**:

1. **Given** un fichier de propositions avec une entrée valide et une entrée invalide, **When** la review est terminée, **Then** l'entrée valide est proposée et l'entrée invalide apparaît comme rejetée avec sa raison.
2. **Given** une proposition visant une ligne hors du diff, **When** elle est publiée, **Then** elle devient un commentaire général de la PR qui indique le fichier et la ligne, et aucun commentaire inline n'est créé.

---

### User Story 4 - Échec, reprise et absence de doublon (Priority: P2)

Si GitHub refuse la publication (droits insuffisants, réseau coupé, PR fermée), la proposition passe à l'état `échec` avec le message reçu. L'utilisateur peut réessayer en un clic, sans retaper le texte. Un double clic, ou un redémarrage de Swarmify pendant la publication, ne crée jamais deux commentaires pour la même proposition.

**Why this priority**: La publication touche un service externe. Sans reprise propre et sans doublon, l'utilisateur ne peut pas lui faire confiance.

**Independent Test**: Simuler un refus de GitHub, vérifier l'état `échec` et la reprise. Cliquer deux fois vite sur « Publier » et vérifier qu'un seul commentaire existe. Redémarrer Swarmify après une publication réussie et vérifier que la proposition n'est pas republiée.

**Acceptance Scenarios**:

1. **Given** GitHub refuse la publication d'une proposition, **When** le refus est reçu, **Then** la proposition passe à `échec` avec le message d'erreur, et son texte est inchangé.
2. **Given** une proposition à l'état `échec`, **When** l'utilisateur clique sur « Réessayer », **Then** une nouvelle tentative a lieu pour cette seule proposition.
3. **Given** une publication en cours, **When** l'utilisateur clique une seconde fois sur « Publier », **Then** aucun second commentaire n'est créé.
4. **Given** une proposition déjà `publiée`, **When** Swarmify redémarre, **Then** elle reste `publiée` et n'est pas republiée.

---

### User Story 5 - Garde-fous de la PR (Priority: P2)

Si la PR est fermée ou fusionnée, ou si elle provient d'un fork, la publication est refusée avec un message explicite, sans appel à GitHub. Si la PR a reçu de nouveaux commits depuis la review, l'utilisateur voit un avertissement, et le commentaire est publié sur le commit qui a été relu.

**Why this priority**: Ces cas sont fréquents et doivent être compris de l'utilisateur, mais ils ne bloquent pas le cœur de la feature.

**Independent Test**: Tester une PR fermée, une PR avec un nouveau commit depuis la review, puis une PR de fork. Vérifier le message et l'état dans chaque cas.

**Acceptance Scenarios**:

1. **Given** une PR fermée ou fusionnée, **When** l'utilisateur clique sur « Publier », **Then** la publication est refusée avec un message explicite et la proposition reste `en attente`.
2. **Given** une PR ayant reçu un nouveau commit depuis la review, **When** la carte rapport est affichée, **Then** un avertissement indique que le commentaire portera sur le commit relu.
3. **Given** une PR venant d'un fork, **When** l'utilisateur clique sur « Publier », **Then** la publication est refusée avec un message explicite.

---

### Edge Cases

- Le fichier de propositions est absent : zéro proposition, ce n'est pas une erreur.
- Le fichier de propositions est illisible (JSON invalide) : la section est vide avec une raison lisible, le rapport local reste affiché.
- Une proposition vise un fichier supprimé depuis le commit relu : traitée comme hors diff (commentaire général, FR-003).
- Le compte GitHub actif n'a pas le droit d'écrire sur le dépôt : GitHub refuse, la proposition passe à `échec` avec le message.
- Deux reviews de la même PR sont terminées : chaque review a ses propres propositions et ses propres états.
- Un redémarrage pendant une publication en cours : l'état est relu à la lecture (ouverture de la carte ou de la liste) ; une proposition restée `en cours` hors de tout appel en vol passe à `échec` avec la raison « interrompue » et peut être réessayée. Elle n'est pas republiée automatiquement.
- Le corps d'un commentaire est vide ou dépasse 65 536 caractères : la proposition est rejetée avant tout appel.
- Un chemin contient des espaces, des guillemets ou des caractères accentués : il est transmis tel quel à `gh` comme argument, jamais interprété par un shell.

## Glossaire

- **Revue** : une exécution de review d'une PR par l'équipe d'agents (dossier `reviews/<reviewId>/`).
- **Rapport** : le fichier `rapport.md` local, écrit par l'orchestrateur. Non modifié par cette feature (FR-018).
- **Proposition** : un commentaire suggéré par l'orchestrateur dans `commentaires.json`, jusqu'à sa publication.
- **État** : valeur d'une proposition parmi `en attente`, `en cours`, `publiée`, `rejetée`, `échec`. Le mot « statut » n'est utilisé que pour le statut de lecture du fichier.
- **Publication** : l'appel GitHub qui crée un commentaire à partir d'une proposition validée par clic.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST read the proposed comments from a file `commentaires.json` in the review folder (`reviews/<reviewId>/`). This file is optional: when absent, the review has zero proposals and this is not an error.
- **FR-002**: System MUST ask the orchestrator, through a message in its chat that gives the expected path and format, to write this file when it writes the report. Swarmify MUST NOT derive proposals from the text of the report.
- **FR-003**: System MUST check that each proposal's line is on the new side of the PR diff, as captured when the review started. A proposal whose line is outside that diff MUST NOT be published as an inline comment. It is published, once validated, as a general comment on the PR, with the file and line written in its text.
- **FR-004**: System MUST validate each proposal on its own: reviewer name, file path, line number, and non-empty body. An invalid proposal is rejected alone, with its reason shown on the report. Other valid proposals remain usable.
- **FR-005**: System MUST show each valid proposal on the PR report card with its reviewer, file, line, body, and state.
- **FR-006**: Proposals MUST have exactly one of these states: `en attente`, `en cours`, `publiée`, `rejetée`, `échec`. `publiée` and `rejetée` are final.
- **FR-007**: System MUST publish a proposal only after an explicit click on that proposal. No batch publication, and no automatic publication, is in scope.
- **FR-008**: A publication MUST create exactly one comment on the PR. When the line is on the new side of the diff, it is an inline review comment on the file and line of the proposal, anchored to the commit that was reviewed (the head recorded when the review started). Otherwise it is the general comment of FR-003.
- **FR-009**: The publishing account is the active GitHub CLI account of the user. Swarmify MUST NOT store any credential; it relies on the GitHub CLI already signed in. If that account cannot write to the repository, GitHub's refusal is shown (FR-011).
- **FR-010**: While a publication is in progress, the proposal is `en cours` and its button is disabled. A second click MUST NOT create a second comment.
- **FR-011**: When GitHub refuses a publication, the proposal becomes `échec` with GitHub's message. Its text is unchanged and the user can retry it with one click.
- **FR-012**: A proposal in `publiée` MUST never be published again, including after a restart of Swarmify.
- **FR-013**: When the PR is closed or merged, publication MUST be refused before any call to GitHub, with an explicit message. The proposal stays `en attente`.
- **FR-014**: This feature is an explicit, limited exception to the read-only rule of spec 007 (FR-014). The only GitHub write allowed is the validated publication of one inline or general comment (FR-007, FR-008). Any other write (global review, approval, merge, label change, comment edit or deletion) remains forbidden.
- **FR-015**: When the PR head has moved since the review, the proposal MUST show a warning. Publication still targets the reviewed commit.
- **FR-016**: Pull requests from forks MUST be refused with an explicit message, consistent with spec 009.
- **FR-017**: After a successful publication, the proposal MUST show the link to the GitHub comment.
- **FR-018**: The local report (`rapport.md`) MUST NOT be changed by this feature. Publishing a comment never replaces or edits the report.
- **FR-019**: Proposals of a review MUST stay readable after a restart, with their states, so that the user can see what was published.

### Key Entities

- **Proposition de commentaire**: a comment suggested by the orchestrator. Attributes: reviewer, file path, line, body, state (`en attente` / `en cours` / `publiée` / `rejetée` / `échec`), reason (for rejection or failure), GitHub comment link (once published), reviewed commit.
- **Fichier de propositions** (`commentaires.json`): the list of proposals written by the orchestrator in the review folder.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In automated tests, 0 comments are published on a PR without an explicit click on the matching proposal (100% of runs).
- **SC-002**: After a click on « Publier », the comment is visible on the PR within 10 seconds under normal network conditions.
- **SC-003**: A double click or a restart during publication produces at most one comment per proposal (0 duplicates in tests).
- **SC-004**: A failed publication can be retried with one click, and the user does not need to retype the body.
- **SC-005**: An invalid proposal never prevents the other valid proposals from being published.
- **SC-006**: A review with no proposals file shows no error and keeps the report unchanged.

## Out of Scope

- Publication en lot (« tout publier »).
- Edition du texte d'une proposition avant publication : le texte est accepté ou rejeté tel quel en v1.
- Suggestions de code GitHub (bloc `suggestion`).
- Réponses aux threads existants et résolution de threads.
- Review globale (approve, request changes, comment général sur la PR).
- Publication sur une PR d'un fork.
- Commentaires inline sur les lignes hors diff : ils deviennent des commentaires généraux (FR-003).
- Lien PR ↔ groupe et mémoire d'équipe (spec 010).

## Assumptions

- Specs 008 (rapport), 009 (dossier de review, reviewers, commit relu) et 010 (lien PR ↔ groupe) sont en place.
- Le CLI GitHub (`gh`) est installé et connecté au compte actif de l'utilisateur.
- Le format de `commentaires.json` est défini par cette spec et enregistré dans le dossier de review, comme `plan.json` et `rapport.md` en 009.
- Les lignes proposées sont celles du côté « nouveau » du diff de la PR, comme le fait GitHub pour les commentaires inline.
- Le corps d'un commentaire est du texte Markdown. Il est publié tel quel.
- Le texte publié est celui affiché sur la carte au moment du clic.

## Dependencies

- Spec 008 : carte « rapport de PR ».
- Spec 009 : dossier de review, commit relu, diff de la PR figé au démarrage.
- Spec 010 : lien entre la PR et le groupe.
- Spec 007 : exception explicite à FR-014 (lecture seule) ; à reporter dans `specs/007-github-issues-prs/spec.md`.
