# Feature Specification: Orchestrateur unique par PR et équipe recrutée en pieuvre

**Feature Branch**: `agents/orchestrator-team-octopus`

**Created**: 2026-12-11

**Status**: Draft

**Input**: User description: "Un orchestrateur unique par PR qui recrute reviewers, devs et testeurs, réaffecte le contrôle aux reviewers déjà recrutés après le travail des devs, et des liens visibles entre l'orchestrateur et ses équipes sur le tableau principal."

## Contexte

Aujourd'hui, l'orchestrateur est pris par une revue et libéré à son verdict final. Une revue de contrôle réutilise la carte de l'orchestrateur de la revue source, mais chaque revue reste une entité distincte, et les personnes recrutées (reviewers, devs) ne forment pas une équipe rattachée à la PR.

La demande : une PR est confiée à un seul orchestrateur, qui garde son prénom pendant tout le cycle de vie de la PR. Il est le point central de l'équipe. Il recrute des reviewers pour l'analyse initiale, recrute des devs et leur donne des tâches à partir de cette analyse, puis réaffecte le contrôle aux reviewers déjà recrutés une fois les devs revenus. Sur le tableau principal, l'équipe se lit autour de l'orchestrateur : des groupes (reviewers, devs, testeurs, autres) reliés à lui par des liens visibles.

## Clarifications

### Session 2026-12-11

- Q : Périmètre de l'orchestrateur ? → R : Un orchestrateur par PR (et non par revue), gardé pendant tout le cycle.
- Q : Qui décide du recrutement ? → R : L'orchestrateur décide librement de recruter, dans les limites des rôles reconnus.
- Q : Rôles reconnus ? → R : reviewer, dev, testeur, autre.
- Q : Où vit la vue en pieuvre ? → R (révisée) : vue retirée. Les liens et le statut de chaque personne sont sur le tableau principal, sans animation exigée.
- Q : Quels modèles ? → R : Orchestrateur sur Sonnet, recrues sur Haiku. Les règles Advisor ne concernent que le développement de Swarmify, pas les agents lancés par l'application.
- Q : Que fait le testeur ? → R : Il exécute la suite de tests du dépôt, ou une commande donnée par l'orchestrateur, et rapporte les échecs.
- Q : Que deviennent les devs après une correction ? → R : Ils restent recrutables et gardent leur prénom pour le cycle suivant.
- Q : Cadrage Git ? → R : Nouvelle spec, sur une nouvelle branche créée depuis la branche courante.
- Q : Quand un dev qui a corrigé redevient-il libre ? → R : Dès qu'il a remis sa correction à l'orchestrateur, sans attendre le verdict du contrôle.
- Q : Que se passe-t-il si un blocage survient pour le même motif qu'un blocage déjà acquitté ? → R : L'alerte réapparaît à chaque nouveau blocage, même si le motif est identique.
- Q : Que se passe-t-il quand le testeur signale un échec alors que le reviewer valide ? → R : L'échec bloque le verdict. L'orchestrateur reprend la main et peut recruter un dev pour corriger.
- Q : Quand l'orchestrateur est-il libéré ? → R : Il reste en mission jusqu'à son `verdict-final.json`, écrit quand la PR est entièrement revue (commentaires corrigés et vérifiés). Un échec de test bloque cette libération.
- Q : Peut-on lancer un nouveau cycle sur une PR terminée ? → R : Non. Une PR dont `verdict-final.json` existe ne reçoit plus de cycle : Swarmify refuse la nouvelle revue avec un message explicite.
- Q : Que se passe-t-il si la session de l'orchestrateur disparaît en plein cycle ? → R : Swarmify signale la panne sur la carte de la PR et propose à l'utilisateur de recréer un orchestrateur pour cette PR. Le nouvel orchestrateur reçoit la connaissance du cycle depuis les fichiers de la revue, pas depuis sa mémoire.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Un orchestrateur unique par PR (Priority: P1)

Quand une PR est confiée à Swarmify, un seul orchestrateur est affecté à cette PR, avec son prénom. Toutes les revues, tous les contrôles et tous les cycles de correction de cette PR sont menés par lui, sous le même nom, sans créer de nouvelle identité à chaque revue.

**Why this priority**: C'est le socle du modèle. Sans un orchestrateur stable par PR, les équipes ne peuvent pas être rattachées à une même PR, ni être lues comme une équipe.

**Independent Test**: Lancer une revue sur une PR, puis un cycle de correction, puis un contrôle. Vérifier que le même orchestrateur (même prénom) apparaît du début à son `verdict-final.json`, et qu'une seule carte représente la PR.

**Acceptance Scenarios**:

1. **Given** une PR sans orchestrateur, **When** la revue démarre, **Then** un orchestrateur lui est affecté avec un prénom, et il reste le même pour tout le cycle.
2. **Given** une PR avec un orchestrateur en cours de cycle, **When** un contrôle démarre après le travail des devs, **Then** c'est le même orchestrateur qui le conduit, sans nouvel orchestrateur.
3. **Given** une PR ayant plusieurs cycles, **When** l'utilisateur consulte le tableau de bord, **Then** la PR apparaît sur une seule carte.

---

### User Story 2 - Recruter des reviewers pour la première analyse (Priority: P1)

L'orchestrateur recrute des reviewers nommés pour analyser la PR. Il réutilise en priorité les reviewers libres de l'équipe, et ne recrute que s'il n'en a pas de disponible.

**Why this priority**: La première analyse produit la matière que l'orchestrateur utilise pour décider du travail des devs.

**Independent Test**: Démarrer une revue avec un reviewer libre dans le pool, et vérifier que ce reviewer est réutilisé et non recruté à nouveau.

**Acceptance Scenarios**:

1. **Given** l'orchestrateur a besoin de reviewers et qu'un reviewer libre existe, **When** il recrute, **Then** il affecte ce reviewer libre sans en recruter un nouveau.
2. **Given** aucun reviewer libre n'existe, **When** l'orchestrateur recrute, **Then** une nouvelle personne nommée est recrutée pour le rôle reviewer.
3. **Given** les reviewers ont terminé leur analyse, **When** l'orchestrateur reçoit leurs résultats, **Then** ils restent rattachés à l'équipe de la PR.

---

### User Story 3 - Recruter des devs et leur donner des tâches (Priority: P1)

À partir de l'analyse des reviewers, l'orchestrateur décide s'il faut des corrections. Si oui, il recrute des devs (ou réutilise des devs libres) et leur confie des tâches précises.

**Why this priority**: C'est la boucle centrale de correction, sans laquelle le cycle ne peut pas avancer.

**Independent Test**: Sur une analyse qui relève des erreurs, vérifier que l'orchestrateur recrute ou réaffecte des devs et que chacun reçoit une tâche explicite rattachée à la PR.

**Acceptance Scenarios**:

1. **Given** une analyse relève des erreurs, **When** l'orchestrateur décide de corriger, **Then** il affecte des devs à des tâches, chacun avec un prénom visible.
2. **Given** un dev libre existe dans l'équipe, **When** l'orchestrateur a une tâche, **Then** il réutilise ce dev plutôt que d'en recruter un nouveau.
3. **Given** une analyse ne relève aucune erreur, **When** l'orchestrateur conclut, **Then** aucun dev n'est recruté et la PR passe à la décision.

---

### User Story 4 - Réaffecter le contrôle aux reviewers déjà recrutés (Priority: P1)

Une fois les devs revenus, l'orchestrateur réaffecte le contrôle aux reviewers qu'il a déjà recrutés pendant l'analyse initiale. Il ne recrute de nouveaux reviewers que si aucun de ceux de l'équipe n'est disponible.

**Why this priority**: C'est la demande explicite de réutilisation des agents d'un cycle à l'autre, et elle évite de recréer une équipe à chaque passage.

**Independent Test**: Dérouler un cycle complet (analyse, correction par les devs, contrôle), et vérifier que le contrôle est conduit par les reviewers déjà recrutés, sans nouveau recrutement de reviewer.

**Acceptance Scenarios**:

1. **Given** les devs ont terminé leurs tâches, **When** le contrôle démarre, **Then** les reviewers déjà recrutés pendant l'analyse sont réaffectés au contrôle.
2. **Given** un reviewer de l'analyse n'est plus disponible, **When** le contrôle démarre, **Then** l'orchestrateur recrute un remplaçant nommé et le contrôle se poursuit.
3. **Given** le contrôle conclut, **When** l'orchestrateur rend sa décision, **Then** la PR reste rattachée au même orchestrateur.

---

### User Story 5 - Recruter des testeurs (Priority: P2)

L'orchestrateur peut recruter un testeur qui exécute la suite de tests du dépôt, ou une commande donnée par l'orchestrateur, puis rapporte les échecs dans le cycle en cours.

**Why this priority**: Les tests sont un signal objectif complémentaire de la revue. Ce n'est pas bloquant pour le modèle de base, donc il vient après.

**Independent Test**: Sur une PR contenant un test en échec, recruter un testeur et vérifier qu'il exécute la suite et rapporte l'échec à l'orchestrateur.

**Acceptance Scenarios**:

1. **Given** l'orchestrateur décide de tester, **When** le testeur est recruté, **Then** il exécute la suite de tests du dépôt, ou la commande donnée, et rapporte le résultat.
2. **Given** la suite échoue, **When** le testeur rapporte, **Then** l'échec figure dans le cycle en cours et ne se présente jamais comme un succès.
3. **Given** la commande de test est introuvable ou ne se lance pas, **When** le testeur tente de l'exécuter, **Then** il rapporte l'impossibilité de tester plutôt qu'un succès.

---

### User Story 6 - Voir les équipes reliées à l'orchestrateur sur le tableau (Priority: P2)

Sur le tableau principal, l'orchestrateur de la PR est relié à chacune de ses équipes (reviewers, devs, testeurs, autres) par un lien visible. Chaque recrue affiche son statut. Il n'y a pas de vue dédiée en pieuvre.

**Why this priority**: La vue rend le modèle compréhensible d'un coup d'œil, mais elle dépend d'un modèle d'équipe déjà en place (US1 à US4).

**Independent Test**: Ouvrir le canvas pour une PR ayant une équipe de trois reviewers et deux devs, et vérifier que les cinq personnes sont reliées à l'orchestrateur, groupées par rôle, et que le lien d'une personne en activité s'anime.

**Acceptance Scenarios**:

1. **Given** une PR avec une équipe, **When** l'utilisateur ouvre la vue, **Then** l'orchestrateur est au centre et chaque personne est reliée à lui, regroupée par rôle.
2. **Given** une personne change de statut (libre, en mission, en attente, bloquée), **When** la vue se met à jour, **Then** son nœud reflète le statut courant.
3. **Given** un reviewer est recruté pour la première fois sur une PR, **When** le tableau se met à jour, **Then** le groupe de reviewers est créé et relié à l'orchestrateur.
4. **Given** la PR n'a pas encore d'équipe, **When** l'utilisateur ouvre la revue, **Then** seul l'orchestrateur est affiché, sans groupe vide.

---

### User Story 7 - Les devs restent recrutables après correction (Priority: P2)

Une fois sa tâche de correction terminée, un dev reste dans l'équipe de la PR avec son prénom. Il peut être réaffecté à une nouvelle tâche dans le même cycle ou dans un cycle suivant, sans être recruté à nouveau.

**Why this priority**: Garder le même dev évite de repartir de zéro à chaque boucle de correction, et soutient la réutilisation demandée.

**Independent Test**: Faire corriger une erreur à un dev, puis demander une seconde correction dans un cycle suivant, et vérifier que c'est le même dev, avec le même prénom, qui reprend la tâche.

**Acceptance Scenarios**:

1. **Given** un dev a terminé une tâche, **When** l'orchestrateur ouvre une nouvelle tâche, **Then** le dev libre est réaffecté avec son prénom d'origine.
2. **Given** un dev a terminé une tâche et qu'aucune nouvelle tâche ne vient, **When** le cycle se termine, **Then** le dev reste dans l'équipe de la PR, à l'état libre.

---

### Edge Cases

- Que se passe-t-il si l'orchestrateur de la PR s'arrête ou perd sa session en plein cycle ? Le cycle est repris par le même orchestrateur, et son état reste rattaché à la PR.
- Que se passe-t-il si aucun reviewer n'est libre au moment du contrôle ? L'orchestrateur recrute un nouveau reviewer nommé, sans créer une nouvelle carte pour la PR.
- Que se passe-t-il si une recrue reste bloquée ? Le blocage est signalé à l'orchestrateur et reste visible dans la vue. La recrue n'est pas marquée comme ayant terminé.
- Que se passe-t-il si une recrue se bloque pour un motif identique à un blocage déjà acquitté ? Le blocage réapparaît dans la vue et doit être acquitté à nouveau.
- Que se passe-t-il si la PR reçoit de nouveaux commits entre deux cycles ? L'orchestrateur reste le même, et la revue suivante travaille sur l'état actuel de la PR.
- Que se passe-t-il si le pool de prénoms est épuisé ? Les prénoms sont recyclés selon la règle déjà en vigueur (spec 015).
- Que se passe-t-il si un testeur ne peut pas lancer la suite ? Il rapporte l'impossibilité de tester, jamais un succès.
- Que se passe-t-il si le testeur signale un échec alors que les reviewers ont validé ? L'échec bloque le verdict de la PR. L'orchestrateur reprend la main et peut recruter un dev pour corriger.
- Que se passe-t-il si une PR a été terminée (décision rendue) et qu'un nouveau cycle est demandé ? Swarmify refuse la nouvelle revue : la PR est terminée (voir clarifications). Une nouvelle décision sur de nouveaux commits n'est pas couverte par cette feature.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le système MUST affecter à chaque PR un seul orchestrateur, nommé par un prénom, qui conduit tous les cycles de cette PR jusqu'à son `verdict-final.json`.
- **FR-002**: Le système MUST conserver le même prénom d'orchestrateur pour toutes les revues, contrôles et cycles de correction d'une même PR.
- **FR-003**: Le système MUST n'afficher qu'une seule carte par PR dans le tableau de bord, quel que soit le nombre de cycles.
- **FR-004**: L'orchestrateur de la PR MUST pouvoir recruter librement des personnes pour les rôles reviewer, dev, testeur et autre. Il assure aussi la correction : il n'existe pas d'orchestrateur de correction distinct.
- **FR-005**: Chaque personne recrutée MUST recevoir un prénom unique au sein de l'équipe de la PR.
- **FR-006**: Avant de recruter, l'orchestrateur MUST réutiliser une personne libre de l'équipe ayant le rôle demandé.
- **FR-007**: Une personne recrutée pour l'analyse initiale MUST rester rattachée à l'équipe de la PR après la fin de son analyse.
- **FR-008**: Après le travail des devs, le contrôle MUST être réaffecté aux reviewers déjà recrutés pour la PR, lorsqu'ils sont disponibles.
- **FR-009**: L'orchestrateur MUST recruter un nouveau reviewer seulement si aucun reviewer de l'équipe n'est disponible au moment de réaffecter le contrôle.
- **FR-010**: Un dev MUST redevenir libre dès qu'il a remis sa correction à l'orchestrateur, rester dans l'équipe de la PR avec son prénom, et MUST pouvoir être réaffecté dans le même cycle ou dans un cycle suivant.
- **FR-011**: Un testeur MUST exécuter la suite de tests du dépôt, ou la commande donnée par l'orchestrateur, et rapporter le résultat à l'orchestrateur.
- **FR-012**: Un testeur MUST rapporter une impossibilité de tester lorsque la commande est introuvable ou ne se lance pas, sans présenter ce cas comme un succès.
- **FR-013**: Le tableau principal MUST relier l'orchestrateur de la PR à chaque équipe ayant au moins une recrue, sans vue dédiée en pieuvre.
- **FR-014**: Chaque recrue MUST afficher son statut courant sur sa carte et MUST mettre ce statut à jour sans rechargement manuel.
- **FR-015**: Retiré avec la vue pieuvre : pas d'animation de lien exigée.
- **FR-016**: Un groupe de reviewers MUST être créé au premier recrutement d'un reviewer, jamais à l'ouverture de la revue. Un groupe vide MUST ne pas apparaître.
- **FR-017**: Le système MUST garder l'équipe d'une PR associée à cette PR, de sorte qu'une même PR ne fasse pas apparaître deux équipes distinctes. Cette équipe est créée au premier recrutement.
- **FR-018**: Le modèle MUST suivre : orchestrateur sur Sonnet 5.5 par défaut, recrues sur Haiku 5.5. Les règles Advisor de `docs/superpowers/advisor-rules.md` ne concernent que le développement de Swarmify, pas les agents lancés par l'application. Le modèle par défaut de l'orchestrateur MUST pouvoir être changé dans les paramètres de Swarmify (Haiku 5.5, Sonnet 5.5 ou Opus 5.5).
- **FR-019**: Une recrue dont le blocage est signalé MUST rester visible dans la vue, avec son état de blocage. Un blocage au motif identique à un blocage déjà acquitté MUST réapparaître et devoir être acquitté à nouveau.
- **FR-020**: Un échec de la suite de tests rapporté par un testeur MUST bloquer le verdict de la PR, même si les reviewers ont validé. L'orchestrateur MUST reprendre la main et pouvoir recruter un dev pour corriger.

### Key Entities

- **Orchestrateur de PR**: Personne nommée qui conduit une PR de bout en bout. Unique par PR. Porte le prénom, la PR suivie et l'état du cycle en cours. Seul à pouvoir recruter ou réaffecter une personne de l'équipe.
- **Équipe de PR**: Ensemble des personnes recrutées pour une PR, rattaché à son orchestrateur. Regroupe les personnes par rôle.
- **Personne recrutée**: Personne nommée, avec un rôle (reviewer, dev, testeur, autre), un statut (libre, en mission, en attente, bloquée) et un historique de missions dans la PR.
- **Cycle**: Séquence analyse → correction par les devs → contrôle → décision, menée par l'orchestrateur de la PR. Une PR peut avoir plusieurs cycles.
- **Affectation**: Lien entre une personne recrutée et une tâche donnée par l'orchestrateur dans un cycle.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Pour 100 % des PR suivies, les revues, contrôles et cycles de correction sont conduits par le même orchestrateur, sous le même prénom, du début à la décision.
- **SC-002**: Dans un cycle analyse → correction → contrôle, le contrôle est repris par des reviewers déjà recrutés dans au moins 95 % des cas où au moins un d'entre eux est disponible.
- **SC-003**: Pour une PR, le tableau de bord affiche exactement une carte, quel que soit le nombre de cycles.
- **SC-004**: Un utilisateur identifie, en moins de 10 secondes depuis le tableau principal, qui est sur la PR, quel rôle il tient et s'il est en train d'agir.
- **SC-005**: Un échec de la suite de tests est toujours rapporté dans le cycle en cours, jamais présenté comme un succès.
- **SC-006**: Un dev corrigé dans un cycle est réaffecté avec son prénom d'origine dans un cycle suivant, sans nouveau recrutement, dans 100 % des cas où il est libre.

## Assumptions

- Le périmètre est une PR, et non une revue : une revue est une étape de la vie d'une PR, et l'orchestrateur est attaché à la PR.
- Les règles de prénoms et de recyclage de la spec 015 restent en vigueur.
- Le rôle « autre » est un rôle générique : l'orchestrateur lui donne un libellé court lors du recrutement.
- Le testeur n'a pas à corriger le code. Il exécute et rapporte.
- La publication des résultats sur GitHub, la fusion et la fermeture des PR ne font pas partie de cette spec.
- Les trois points ouverts de la session du 2026-12-11 sont tranchés dans la section Clarifications.
- Le modèle des recrues suit `DEFAULT_AGENT_MODEL`. Les règles d'Advisor (`docs/superpowers/advisor-rules.md`) ne concernent que le développement de Swarmify.
