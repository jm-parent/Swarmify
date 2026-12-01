# Feature Specification: Bandeau de supervision et états des cartes agent

**Feature Branch**: `feature/supervision`

**Numéro de feature**: 004

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "Bandeau de supervision en haut à droite listant les agents actifs et en attente, avec un clic qui centre la caméra sur la carte. États visibles sur chaque carte agent : actif, en attente, erreur, inactif, replié. Source : docs/superpowers/specs/2026-11-24-swarmify-design.md §2 et §6 étape 5."

## Clarifications

### Session 2026-12-01

- Q: Comment détecter qu'un agent attend une décision (FR-007) ? → A: Hooks installés dans la config de Claude Code (`~/.claude/settings.json`) et de Codex (`~/.codex/hooks.json`), qui écrivent sur un canal local. Config d'origine sauvegardée, désactivable depuis l'app (design §6bis). Dans cette spec, pas dans une spec 005.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Voir les agents qui demandent de l'attention (Priority: P1)

En tant qu'utilisateur qui fait tourner plusieurs agents, je veux voir en haut à droite combien d'agents tournent, combien attendent une décision, pour savoir d'un coup d'œil s'il faut que j'aille voir l'un d'eux.

**Why this priority**: C'est l'objectif central de la supervision. Sans bandeau, l'utilisateur doit parcourir le board pour savoir si un agent a besoin de lui. Le bandeau seul apporte déjà de la valeur, même si les états fins ne sont pas encore affinés.

**Independent Test**: Lancer deux agents, puis vérifier que le bandeau affiche les bons compteurs et se met à jour quand un agent termine.

**Acceptance Scenarios**:

1. **Given** deux agents en cours et un en attente, **When** le board est affiché, **Then** le bandeau en haut à droite indique le nombre d'agents actifs et d'agents en attente.
2. **Given** un agent qui passe de « en cours » à « terminé », **When** le changement a lieu, **Then** le bandeau se met à jour sans rechargement de la page.
3. **Given** aucun agent en cours, **When** le board est affiché, **Then** le bandeau affiche des compteurs à zéro et ne masque pas les autres éléments de l'interface.

---

### User Story 2 - Aller directement à une carte depuis le bandeau (Priority: P1)

En tant qu'utilisateur, je veux cliquer sur un agent listé dans le bandeau pour que la vue s'ajuste sur sa carte, afin de ne pas chercher l'agent sur un board qui peut être grand.

**Why this priority**: Le bandeau sans navigation oblige à chercher la carte à la main. Le clic est l'action qui rend le bandeau utile.

**Independent Test**: Avec dix cartes réparties sur le board et la caméra à l'opposé d'un agent, cliquer sur cet agent dans le bandeau et vérifier que la vue s'ajuste sur sa carte.

**Acceptance Scenarios**:

1. **Given** un agent en attente hors de l'écran, **When** l'utilisateur clique son entrée dans le bandeau, **Then** la vue s'ajuste sur la carte de cet agent.
2. **Given** un agent déjà visible au centre, **When** l'utilisateur clique son entrée, **Then** la caméra ne bouge pas de manière visible et la carte est mise en évidence.

---

### User Story 3 - Repérer l'état de chaque agent sur sa carte (Priority: P2)

En tant qu'utilisateur, je veux que chaque carte agent affiche son état (actif, en attente, erreur, inactif), pour comprendre ce qui se passe sans ouvrir le terminal.

**Why this priority**: Les états donnent le détail que le bandeau ne donne pas. Ils sont utiles, mais l'utilisateur peut déjà travailler avec le bandeau et la navigation de la story 2.

**Independent Test**: Provoquer chacun des quatre états sur une carte et vérifier que l'affichage change et reste lisible.

**Acceptance Scenarios**:

1. **Given** un agent en cours d'exécution, **When** la carte est affichée, **Then** elle indique l'état « actif ».
2. **Given** un agent qui a terminé avec une erreur, **When** la carte est affichée, **Then** elle indique l'état « erreur » et reste distinguable d'un agent en cours.
3. **Given** un agent qui attend une décision de l'utilisateur, **When** la carte est affichée, **Then** elle indique l'état « en attente ».
4. **Given** un agent actif que l'utilisateur a sélectionné ou ouvert, **When** la carte est affichée, **Then** elle indique l'état « actif ».

---

### User Story 4 - Replier une carte agent (Priority: P3)

En tant qu'utilisateur avec beaucoup d'agents, je veux replier une carte agent pour ne garder que son en-tête et son état visibles, afin de libérer de la place sur le board.

**Why this priority**: Utile avec de nombreux agents, mais pas nécessaire pour superviser. Peut être livré après les autres stories.

**Independent Test**: Replier une carte, vérifier que seul son en-tête reste visible avec son état, puis la déplier et vérifier que le contenu revient.

**Acceptance Scenarios**:

1. **Given** une carte agent dépliée, **When** l'utilisateur la replie, **Then** seul l'en-tête reste visible, avec le nom de l'agent et son état.
2. **Given** une carte repliée, **When** l'utilisateur la déplie, **Then** le contenu revient tel qu'il était.

---

### Edge Cases

- Que se passe-t-il quand l'application est fermée puis rouverte ? Les processus des agents ne survivent pas, donc les états « actif » et « en attente » sont ramenés à « inactif » au chargement. Le bandeau doit alors afficher zéro pour ces états.
- Que se passe-t-il quand un agent est fermé pendant qu'il est en attente ? Il sort du bandeau immédiatement.
- Que se passe-t-il avec plus de dix agents ? Le bandeau reste lisible : il liste les agents par groupe d'état, et les compteurs restent exacts.
- Que se passe-t-il quand un état change plusieurs fois en quelques secondes ? Le bandeau affiche le dernier état, sans clignotement entre les changements intermédiaires.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le système MUST afficher un bandeau de supervision en haut à droite du board, visible à tout moment sans fermer de panneau.
- **FR-002**: Le bandeau MUST afficher deux compteurs sur deux groupes disjoints, par ordre de priorité : en attente, actif (tout agent en cours d'exécution, avec ou sans focus). Un agent inactif ou en erreur n'est compté dans aucun groupe.
- **FR-003**: Chaque entrée du bandeau MUST afficher le nom de l'agent et son état, et MUST être cliquable. Les entrées MUST être regroupées par groupe de canevas, sous le titre du groupe ; les agents sans groupe sont listés en dernier, sous « Sans groupe ».
- **FR-004**: Un clic sur une entrée du bandeau MUST ajuster la vue sur la carte correspondante (fit sur cette seule carte, avec marge), pour que la carte occupe l'écran.
- **FR-005**: Chaque carte agent MUST afficher l'un des états suivants : actif (agent en cours d'exécution), en attente, erreur, ou inactif quand l'agent n'est pas lancé. Le repli est un indicateur distinct de l'état (voir FR-008).
- **FR-006**: L'état « erreur » MUST être distinguable de « en cours » et de « en attente » sans dépendre de la couleur seule.
- **FR-007**: L'état « en attente » MUST être détecté automatiquement quand l'agent attend une décision de l'utilisateur, via des hooks installés dans la config de Claude Code, de Codex et de Copilot CLI. La config d'origine MUST être sauvegardée avant toute modification, et l'utilisateur MUST pouvoir désactiver les hooks depuis l'app. Pour Copilot CLI, le fichier de hooks est dédié (`~/.copilot/hooks/swarmify.json`) : les hooks de l'utilisateur ne sont jamais modifiés. Pour Copilot, « en attente » couvre uniquement la question posée via `ask_user` (événement `preToolUse`) ; Copilot ne documente pas de hook pour les demandes d'approbation d'outil.
- **FR-008**: Un agent replié MUST garder son état visible dans son en-tête.
- **FR-009**: Les états MUST être remis à « inactif » au chargement d'un board, comme le fait déjà la restauration existante pour « en cours », « actif » et « en attente ».
- **FR-010**: Le bandeau MUST se mettre à jour quand l'état d'un agent change, sans action de l'utilisateur.
- **FR-011**: Chaque nouvel agent MUST recevoir un prénom, tiré d'une liste d'origines et de genres variés. Le prénom devient le titre de la carte. Tant que des prénoms ne sont pas utilisés sur le board, deux agents ne reçoivent pas le même ; ensuite, les prénoms peuvent se répéter.

### Key Entities *(include if feature involves data)*

- **Agent**: carte agent sur le board, avec un nom, un état et un indicateur replié. L'état fait partie des données du board déjà sauvegardées.
- **État de l'agent**: une valeur parmi inactif, actif, en attente, erreur. Une seule valeur à la fois.
- **Bandeau de supervision**: vue dérivée des agents du workspace actif. Ne stocke rien.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: L'utilisateur identifie qu'un agent attend une décision en moins de 3 secondes à partir du bandeau, sans parcourir le board.
- **SC-002**: Un clic sur une entrée du bandeau ajuste la vue sur la carte en une seule action.
- **SC-003**: Le bandeau reflète un changement d'état d'agent en moins de 2 secondes.
- **SC-004**: Avec dix agents sur le board, le bandeau et les états restent à jour sans ralentissement perceptible du déplacement de la caméra.
- **SC-005**: Les quatre états (inactif, actif, en attente, erreur) sont distinguables sur la carte par au moins deux indices (couleur, forme, texte), y compris pour un utilisateur daltonien.

## Assumptions

- Le périmètre est le design du 2026-11-24 (§2 et §6, étape 5). Les cartes image et les groupes ne sont pas concernés par cette feature.
- Le bandeau compte les agents du workspace actif uniquement. Les agents des autres workspaces ne sont pas listés.
- « Actif » désigne tout agent en cours d'exécution, qu'il ait le focus ou non. Décision de l'utilisateur, qui remplace la règle du focus (research §6). Le groupe « arrière-plan » et le libellé « En cours » sont retirés.
- Le replié est une préférence par carte, sauvegardée avec le board.
- Les processus d'agents ne survivent pas à la fermeture de l'application : aucune reprise automatique des états n'est prévue.
- La détection « en attente » repose sur les hooks des CLI : si un CLI ne supporte pas les hooks, son agent n'aura jamais l'état « en attente ». Swarmify n'écrit que dans `~/.codex/hooks.json`, jamais dans `config.toml`. Codex active les hooks par défaut depuis la v0.124 (T039, source non officielle) ; sur une version plus ancienne, l'utilisateur doit les activer lui-même. Copilot CLI : seul `ask_user` (via `preToolUse`) produit « en attente » ; une demande d'approbation d'outil n'est pas détectée.
