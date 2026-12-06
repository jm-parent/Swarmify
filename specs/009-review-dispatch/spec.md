# Feature Specification: Briefs et dispatch des reviewers de PR

**Feature Branch**: `agents/pr-review-orchestrator-009`

**Created**: 2026-12-04

**Status**: Draft

**Input**: User description: "Briefs et dispatch des reviewers : l'orchestrateur d'un groupe reçoit une PR, crée les cartes reviewers dans le groupe avec leurs briefs, puis les dispatche sur un worktree isolé en lecture seule, avec un plafond de 4 reviewers. Périmètre : briefs, dispatch, plan.json, action add_reviewer, worktree, contrôle lecture seule, plafond. La mémoire d'équipe (memory.md) et le lien PR ↔ groupe sont hors périmètre (010)."

## Clarifications

### Session 2026-12-03

- Q: Quand deux reviewers tournent en même temps sur le même worktree, comment Swarmify attribue-t-il une modification de fichier suivi à un reviewer précis ? → A: Un seul contrôle à la fin de la review, sans attribution à un reviewer.
- Q: Qui écrit le fichier de brief de chaque reviewer (`briefs/<reviewer>.md`) ? → A: L'orchestrateur écrit chaque brief avant de demander la création du reviewer ; Swarmify vérifie seulement que le fichier existe.
- Q: Comment fait-on respecter « un seul build ou test à la fois » sur le worktree partagé ? → A: Consigne dans chaque brief, sans verrou Swarmify ; la règle est vérifiée seulement par l'état final (FR-011).
- Q: Comment Swarmify demande-t-il à l'orchestrateur d'écrire son plan puis son rapport ? → A: Par un message dans le chat de l'orchestrateur, avec le chemin attendu ; le système de fichiers sert seulement à vérifier l'écriture.
- Q: Que se passe-t-il si l'orchestrateur, un reviewer ou le rapport ne répond pas dans un délai raisonnable ? → A: Aucun délai ; la review reste en cours jusqu'à une action manuelle de l'utilisateur.
- Q: Comment l'utilisateur clôt-il une review bloquée, faute de délai ? → A: Un bouton « Clore » sur la carte rapport passe la review en `error` avec la raison « annulée par l'utilisateur ».
- Q: Qu'est-ce qu'un reviewer passé en idle sans `findings/<reviewer>.md` ? → A: Il passe immédiatement en `error`, sans délai d'attente.
- Q: Les fichiers non suivis créés par un reviewer (sorties de build) sont-ils contrôlés ? → A: Non ; seules les modifications de fichiers suivis par git comptent.
- Q: Les artefacts `specs/009-review-dispatch/` sont-ils committés dans la PR 009 ? → A: Oui.
- Q: Les PR venant d'un fork sont-elles hors périmètre ? → A: Oui, confirmé.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - L'orchestrateur crée l'équipe de reviewers (Priority: P1)

L'utilisateur a une PR et un groupe contenant un agent orchestrateur. Il lance une review sur cette PR. L'orchestrateur écrit un plan d'actions qui crée une carte reviewer par angle de revue (par exemple sécurité, tests, lisibilité). Chaque carte reçoit un brief décrivant la PR, le périmètre à examiner et les règles de lecture seule. Les cartes apparaissent dans le groupe, sans confirmation de l'utilisateur.

**Why this priority**: Sans équipe créée et briefée, aucune review ne peut avoir lieu. C'est le cœur de la demande.

**Independent Test**: Lancer une review sur une PR avec un plan valide de 2 reviewers. Vérifier que deux cartes reviewers apparaissent dans le groupe, que chacune pointe vers un brief existant et que les briefs contiennent la référence de la PR.

**Acceptance Scenarios**:

1. **Given** un groupe contenant un orchestrateur et une PR déposée dessus, **When** l'orchestrateur écrit un plan avec deux actions `add_reviewer`, **Then** deux cartes reviewers apparaissent dans ce groupe sans confirmation et chacune a un brief dans le dossier de review.
2. **Given** un brief créé par l'orchestrateur, **When** la carte reviewer est ouverte, **Then** la commande de démarrage de la carte pointe vers ce brief.
3. **Given** un plan qui demande un reviewer dont le nom contient des caractères hors `[A-Za-z0-9_-]`, **When** le plan est validé, **Then** cette action est refusée et aucune carte n'est créée pour elle.

---

### User Story 2 - Les reviewers travaillent en lecture seule sur un worktree isolé (Priority: P1)

Pour une review, Swarmify crée un worktree isolé depuis la branche de la PR. Les reviewers de cette review y travaillent en parallèle, sans toucher au dépôt de l'utilisateur. Un seul reviewer lance un build ou des tests à la fois. Une fois tous les reviewers terminés, Swarmify vérifie que les fichiers suivis du worktree n'ont pas été modifiés. Toute modification est signalée sur la review, sans attribution à un reviewer précis.

**Why this priority**: La review ne doit ni modifier le code de la PR ni le dépôt de l'utilisateur. Sans cette garantie, la review n'est pas fiable.

**Independent Test**: Lancer une review avec un reviewer dont le brief demande de modifier un fichier suivi. Vérifier que la modification est détectée à la fin de la review et que la review porte le signalement. Vérifier que le dépôt de l'utilisateur n'est pas modifié.

**Acceptance Scenarios**:

1. **Given** une review lancée sur une PR, **When** le worktree est prêt, **Then** un seul worktree existe pour cette review et tous ses reviewers l'utilisent.
2. **Given** des fichiers suivis du worktree ont été modifiés pendant la review, **When** tous ses reviewers sont terminés, **Then** la review signale les fichiers concernés, sans attribution à un reviewer.
3. **Given** aucun fichier suivi n'a été modifié pendant la review, **When** tous ses reviewers sont terminés, **Then** aucun signalement n'est ajouté.
4. **Given** deux reviewers de la même review, **When** ils sont dispatchés, **Then** ils démarrent sans attendre l'un l'autre, mais un seul lance build ou tests à la fois.

---

### User Story 3 - Les garde-fous protègent l'équipe (Priority: P2)

Le plafond de 4 reviewers par review est appliqué par Swarmify, pas seulement par le texte envoyé à l'orchestrateur. Un plan invalide n'est jamais exécuté à moitié. Si un reviewer échoue, les autres continuent et la review se termine avec un état d'erreur explicite.

**Why this priority**: Ces règles empêchent un orchestrateur défaillant de saturer le canvas ou de laisser une review bloquée.

**Independent Test**: Émettre un plan avec 5 actions `add_reviewer`, puis un plan avec une action inconnue. Vérifier qu'aucune carte n'est créée dans les deux cas et que la raison du refus est renvoyée à l'orchestrateur. Faire échouer un reviewer et vérifier que les autres se terminent.

**Acceptance Scenarios**:

1. **Given** un plan de 5 actions `add_reviewer`, **When** il est validé, **Then** le plan est refusé entièrement, aucune carte n'est créée, et la raison du refus est visible sur la review et renvoyée à l'orchestrateur.
2. **Given** un plan contenant une action inconnue, **When** il est validé, **Then** le plan est refusé entièrement et aucune carte n'est créée.
3. **Given** une review avec trois reviewers dont un échoue, **When** les autres se terminent, **Then** la review passe à l'état `error` avec la liste des reviewers en échec, et l'orchestrateur ne reçoit aucune demande de `rapport.md`.
4. **Given** un plan présent mais illisible (JSON invalide), **When** Swarmify le relit à chaque sondage et que 5 lectures consécutives sont invalides, **Then** aucun reviewer n'est créé et la review passe à `error` avec une raison lisible.

---

### User Story 4 - La review se termine proprement (Priority: P2)

Quand tous les reviewers ont fini, Swarmify demande à l'orchestrateur de rédiger le rapport. La review passe à `done` une fois `rapport.md` écrit et valide. Le rapport est lu par la carte « rapport de PR » définie en 008.

**Why this priority**: Sans cette fin de boucle, la carte rapport de 008 ne reçoit jamais de contenu.

**Independent Test**: Simuler la fin de trois reviewers, puis l'écriture de `rapport.md` valide par l'orchestrateur. Vérifier que `review.json` passe à `done` avec `endedAt` renseigné et que la carte rapport affiche le contenu.

**Acceptance Scenarios**:

1. **Given** trois reviewers marqués terminés, **When** Swarmify détecte la fin, **Then** l'orchestrateur est invité à rédiger `rapport.md` et la review reste `running` jusqu'à ce que le rapport soit écrit.
2. **Given** un `rapport.md` écrit par l'orchestrateur, **When** Swarmify le valide, **Then** `review.json` passe à `done` avec `endedAt` renseigné.
3. **Given** une carte rapport de review qui a été fermée par l'utilisateur, **When** la review se termine, **Then** le drapeau `dismissed` reste à `true`.

---

### Edge Cases

- Le plan n'arrive jamais : aucun délai n'est appliqué, la review reste `running` sans reviewer créé jusqu'à ce que l'utilisateur la clôture (FR-021).
- Un second plan est écrit après un premier plan accepté : il est ignoré, la review n'accepte qu'un plan.
- La branche de la PR est introuvable : la review passe à `error` avant la création de tout reviewer.
- Swarmify redémarre pendant le dispatch : la review est traitée comme interrompue (comportement de 008), les reviewers déjà créés restent visibles.
- Deux écritures concurrentes de `review.json` (fin d'un reviewer et réconciliation au démarrage) : aucune écriture ne doit être perdue, et `dismissed: true` n'est jamais réinitialisé.
- Un reviewer crée des fichiers non suivis dans le worktree (sortie de build) : ces fichiers ne sont pas signalés. Seules les modifications de fichiers suivis par git comptent.
- Un reviewer dont le nom est déjà utilisé dans la même review : l'action est refusée, le brief existant n'est pas écrasé.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST ask the orchestrator, through a message in the group's chat that gives the expected path, to write its plan in `plan.json` inside the review folder. System MUST validate that file before running any action.
- **FR-002**: System MUST refuse a whole plan when any action is invalid, unknown, or exceeds the cap. A refused plan MUST NOT create any card.
- **FR-003**: System MUST support the action `add_reviewer` with a target group, a title, a CLI, and a brief path. The brief file MUST already exist at that path when the action runs, otherwise the action is refused. Its execution MUST go through the existing action pipeline (`planLot` / `runLot`).
- **FR-004**: System MUST cap a review at 4 reviewers and enforce the cap on Swarmify's side, whatever the orchestrator writes.
- **FR-005**: System MUST create reviewer cards directly in the target group, without asking the user for confirmation.
- **FR-006**: The orchestrator MUST write each reviewer's brief at `briefs/<reviewer>.md` in the review folder before requesting its `add_reviewer` action. System MUST NOT generate or edit brief content, and MUST point the card's start command to that brief.
- **FR-007**: System MUST accept reviewer and review identifiers only when they contain `[A-Za-z0-9_-]`, and MUST reject any other value.
- **FR-008**: System MUST refuse an action that reuses the name of an existing reviewer in the same review, and MUST NOT overwrite an existing brief.
- **FR-009**: System MUST create one isolated worktree per review, from the branch of the pull request, and MUST share it between all reviewers of that review.
- **FR-010**: Each reviewer's brief MUST tell it to run at most one build or test command at a time on the shared worktree, and not to start one while another reviewer's build or test is running. Swarmify neither enforces nor verifies this rule; FR-011 only checks tracked-file modifications.
- **FR-011**: System MUST check once, after all reviewers of a review have finished, whether a tracked file of the worktree was modified, and MUST record any modification on the review with the affected files. Modifications are not attributed to a reviewer. Untracked files are not checked.
- **FR-012**: System MUST NOT modify the user's repository or the pull request branch as part of a review. Exception: the fast-forward of spec 012 (`specs/012-correction-merge-pr/`, FR-020) is a correction, not a review, and is allowed only after its gates pass.
- **FR-013**: System MUST treat a reviewer as finished when its hook reports idle AND `findings/<reviewer>.md` exists. When the hook reports idle and the file is missing, the reviewer MUST be set to `error` immediately, with no waiting period.
- **FR-014**: System MUST mark the review `error` with a readable reason when the plan is unreadable or refused, or when the worktree cannot be created. In these cases no reviewer is created.
- **FR-015**: System MUST keep a reviewer that fails as an error on its card, let the other reviewers finish, and end the review in `error` with the list of failed reviewers.
- **FR-016**: System MUST keep reviewer cards on the canvas after the review ends.
- **FR-017**: System MUST ask the orchestrator, through a message in the group's chat, to write `rapport.md` once all reviewers are finished, and MUST set the review to `done` only when `rapport.md` is written and valid according to the format fixed in 008.
- **FR-018**: System MUST serialise every write to `review.json`, so that no concurrent write (reviewer end, startup reconciliation, dismissal) is lost. This closes the open items T022-m1 and T026-m1 from 008.
- **FR-019**: System MUST preserve `dismissed: true` whenever it rewrites `review.json`.
- **FR-020**: System MUST write every file of the review folder atomically (temporary file, then rename), following the contract in 008.
- **FR-021**: System MUST offer a "Clore" action on the report card of a review that is still `running`. Using it MUST set the review to `error` with the reason « annulée par l'utilisateur », and MUST NOT create reviewers or write `rapport.md`.

### Key Entities

- **Review**: one run of the team on one pull request. Has an identifier, the target group, the pull request reference, a state (`running`, `done`, `error`), the list of failed reviewers, and the dismissal flag. Stored in `review.json`.
- **Reviewer**: a card in the group that carries one angle of review. Has a name, a CLI, a brief, a status (running, finished, failed), and optionally a finding file.
- **Brief**: the instructions given to one reviewer. Contains the pull request reference, the scope to review, and the read-only rules. Stored in `briefs/<reviewer>.md`.
- **Plan**: the list of actions the orchestrator emits for a review. Stored in `plan.json`, read once, validated as a whole.
- **Worktree**: the isolated copy of the pull request branch shared by the reviewers of one review.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A pull request dropped on the orchestrator produces its reviewer cards and their briefs without any further user action.
- **SC-002**: 100% of plans with more than 4 reviewers, or containing an unknown action, are refused with no card created.
- **SC-003**: 100% of modifications made to tracked files in the worktree during a review are reported on that review.
- **SC-004**: Zero modifications to the user's repository or the pull request branch come from a review. Exception: the correction fast-forward of spec 012 (FR-020).
- **SC-005**: In a test run of 20 concurrent write sequences on `review.json`, no write is lost and `dismissed: true` is never reset.
- **SC-006**: A review with 4 reviewers ends with a `rapport.md` that the report card of 008 displays without a malformed-report warning.

## Assumptions

- The orchestrator is a Copilot agent in the group. It writes `plan.json` and `rapport.md` and does not touch the pull request code itself.
- The pull request branch is on the repository the user has open. Pull requests from forks are out of scope for 009.
- The orchestrator is invited to write the report once; Swarmify does not retry the synthesis automatically.
- The reviewer angles (for example security, tests, readability) are proposed by the orchestrator in its plan. 009 does not impose a fixed list.
- Reviewers start as soon as their cards are created. No separate confirmation step exists between creation and dispatch.
- Read-only rules are written in each brief and verified by Swarmify through the worktree check in FR-011. The CLI configuration is not relied on.
- Team memory (`memory.md`) and the link between a pull request and a group are out of scope and belong to 010.
- Publishing comments to GitHub is out of scope and belongs to 011.
- The contract `reviews/<reviewId>/` and the commands defined in 008 (`contracts/review-folder.md`) are the shared interface. 009 writes what 008 reads and does not change the report format.
