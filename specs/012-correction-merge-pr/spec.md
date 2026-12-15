# Feature Specification: Correction des constats de review et merge automatique

**Feature Branch**: `agents/spec-012-correction-merge-pr`

**Created**: 2026-12-05

**Status**: Draft

**Input**: User description: "Après la review d'une PR, une équipe de dev dirigée par un orchestrateur de dev lit le rapport et les commentaires, définit des tâches de correction, les exécute avec un ou plusieurs agents de dev, vérifie le résultat par une nouvelle review, puis fusionne la correction dans la PR sans action humaine. Swarmify évite autant que possible toute validation humaine tout en gardant un bon niveau de sécurité et de qualité. Quand un arrêt est nécessaire, Swarmify produit un rapport destiné à l'humain et un agent peut signaler un besoin de décision. Numéro 012 selon le programme pr-review, après 011."

## Clarifications

### Session 2026-12-05

- Q: Quel mécanisme de merge ? → A: Fast-forward direct de la branche de la PR, poussé par Swarmify avec le compte Git de l'utilisateur (même règle que 011, Q2). Pas de PR intermédiaire. Cette écriture est une exception explicite à 009 FR-012 et SC-004, et à 007 FR-014 (voir FR-020).
- Q: Le code corrigé est-il revu avant le merge ? → A: Oui. Une review de contrôle tourne sur la branche corrigée. Le merge n'a lieu que si elle ne remonte aucun constat bloquant.
- Q: Que se passe-t-il si un commit arrive sur la PR pendant la correction ? → A: Rebase automatique sur le nouveau head, puis tests et review de contrôle à nouveau. Un conflit de rebase arrête le cycle et le signale.
- Q: Quels constats sont corrigés ? → A: Les constats de gravité bloquant, majeur et mineur. Les mineurs sont corrigés d'office, sans décision de l'orchestrateur. Les informatifs restent dans le rapport.
- Q: Qui attribue la gravité ? → A: Le reviewer, dans son fichier de constats. Le format de constat de 008 et le contrat de 009 gagnent donc un champ de gravité.
- Q: Que fait Swarmify des fils de commentaires GitHub après correction ? → A: Le dev répond dans le fil à son push, sans le résoudre. La revue de contrôle décide fil par fil si le correctif est présent ; Swarmify ne résout que les fils validés par la revue de contrôle et les fils des constats écartés justifiés (voir FR-021). Cela sort du périmètre de 011, qui excluait les threads.
- Q: Comment sont trouvés build et tests ? → A: Détection automatique (scripts de `package.json`, `Makefile`, etc.), surchargeable par un fichier de configuration du workspace.
- Q: Que fait Swarmify si le repo n'a aucun test ? → A: Il s'arrête et signale. Aucun merge sans filet de tests.
- Q: Que fait Swarmify si une zone sensible est modifiée ? → A: Il s'arrête et signale, même si tout est vert. Aucun merge automatique.
- Q: Comment l'humain est-il averti d'un arrêt ? → A: Par le bandeau de supervision (état « en attente ») et par le rapport de correction sur la carte de la PR. Pas de notification système en v1.
- Q: Quels cas déclenchent une alerte ? → A: Uniquement les besoins de décision et les blocages. Les succès et les constats hors périmètre n'alertent pas : ils restent dans le rapport.
- Q: Que se passe-t-il si Swarmify redémarre pendant une correction ? → A: Le cycle est marqué interrompu, le rapport l'indique, une alerte de blocage est créée, et seul un humain peut relancer la correction. Swarmify ne relance pas seul, pour éviter un second push non voulu.
- Q: Combien de cycles de correction avant d'arrêter ? → A: Quatre cycles au maximum par tête de branche. Au-delà, arrêt, rapport et alerte de blocage. Un nouveau push remet le compteur à zéro.
- Q: Comment est jugé un constat valide ? → A: L'orchestrateur tranche seul et justifie chaque rejet dans le rapport.
- Q: Que se passe-t-il si une correction est déjà en cours sur la PR ? → A: La seconde attend la fin de la première.
- Q: Qui est indiqué sur les commits de correction ? → A: Le nom de l'agent de dev qui les a produits.
- Q: Où la config build/tests est-elle lue ? → A: Depuis la branche de base, jamais depuis la branche de la PR (FR-008).
- Q: Que devient un échec de réponse ou de résolution d'un fil au push d'un dev ? → A: La correction continue, l'échec va dans le rapport et ouvre une décision à l'orchestrateur (continuer ou arrêter) ; si la décision est impossible, une alerte de blocage (FR-022).
- Q: Que conserve-t-on après un redémarrage ? → A: Triage, tâches déjà faites et cycle en cours, pour reprise à la main (FR-031).
- Q: Faut-il un délai avant d'alerter l'humain ? → A: Oui. Délai configurable puis un retry, et l'alerte n'est créée que si l'échec persiste (FR-035).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Corriger les constats bloquants et majeurs sans action humaine (Priority: P1)

Une review de PR est terminée et le rapport contient des constats. L'orchestrateur de dev lit le rapport et les constats, retient ceux de gravité bloquant ou majeur, écrit une tâche de correction par constat retenu, et les agents de dev exécutent ces tâches sur une branche de correction isolée. Aucune action de l'utilisateur n'est nécessaire pour lancer ce travail.

**Why this priority**: C'est le cœur de la feature. Sans elle, les constats restent des textes à corriger à la main.

**Independent Test**: Sur une PR de test qui contient un constat bloquant et un constat mineur, la correction démarre seule après la review, traite les deux, et produit une branche de correction contenant les correctifs.

**Acceptance Scenarios**:

1. **Given** une review terminée avec un rapport valide, **When** la review se termine, **Then** la correction démarre sans action de l'utilisateur.
2. **Given** des constats bloquants, majeurs, mineurs et informatifs, **When** l'orchestrateur fait le triage, **Then** les bloquants, majeurs et mineurs donnent une tâche de correction (les mineurs sans décision de l'orchestrateur), et les informatifs sont listés comme hors périmètre dans le rapport de correction.
3. **Given** des tâches de correction définies, **When** les agents de dev travaillent, **Then** ils travaillent dans un worktree dédié sur une nouvelle branche, sans toucher ni au dépôt de l'utilisateur ni à la branche de la PR.

---

### User Story 2 - Vérifier le code corrigé avant tout merge (Priority: P1)

Avant de fusionner, Swarmify lance build et tests de la branche corrigée, puis une review de contrôle. Le merge n'a lieu que si les tests sont verts, qu'aucune zone sensible n'a été touchée et que la review de contrôle ne remonte aucun constat bloquant.

**Why this priority**: Sans cette vérification, la correction automatique peut introduire une régression directement dans la PR. C'est le garde-fou qualité du flow.

**Independent Test**: Une correction qui casse un test ne doit jamais atteindre la branche de la PR. Une correction verte, sans bloquant restant, doit être fusionnée.

**Acceptance Scenarios**:

1. **Given** une branche corrigée avec tests verts et aucun bloquant à la review de contrôle, **When** les contrôles se terminent, **Then** Swarmify fusionne la correction dans la PR.
2. **Given** une branche corrigée dont les tests échouent, **When** le dev termine, **Then** il ne pousse rien, la tâche est en échec et l'arrêt est signalé.
3. **Given** une review de contrôle qui remonte encore un bloquant au premier cycle, **When** elle se termine, **Then** le commit déjà poussé par le dev reste sur la PR, un second cycle de correction démarre (FR-032), et le rapport le indique.
4. **Given** une review de contrôle terminée, **When** elle publie ses propres commentaires, **Then** ces commentaires sont publiés selon la règle de 011, qu'il y ait merge ou arrêt.

---

### User Story 3 - Signaler à l'humain les arrêts et les besoins de décision (Priority: P1)

Quand Swarmify ne peut pas aller jusqu'au merge, ou quand un agent a besoin d'une décision humaine, l'utilisateur doit le savoir dans Swarmify. Il ne doit jamais découvrir un arrêt en regardant la PR. L'alerte donne la raison de l'arrêt et l'action attendue.

**Why this priority**: Swarmify évite la validation humaine, mais un arrêt silencieux serait pire qu'une validation demandée. Le système de rapport est ce qui rend l'automatisation acceptable.

**Independent Test**: Chaque cas d'arrêt listé ci-dessous produit une alerte visible dans le bandeau de supervision et une raison écrite dans le rapport de correction.

**Acceptance Scenarios**:

1. **Given** un repo sans tests, **When** la correction atteint les contrôles, **Then** l'alerte apparaît dans le bandeau et le rapport indique « aucun test détecté ».
2. **Given** une branche qui modifie un fichier de zone sensible, **When** les contrôles se terminent, **Then** l'alerte apparaît et le rapport liste les fichiers concernés.
3. **Given** un agent de dev qui juge qu'un choix dépasse la correction (par exemple une décision d'architecture), **When** il le signale, **Then** une alerte de décision est créée et un signal in-app ouvre une popup avec la question, les options proposées par l'agent et un bouton par option, et l'agent s'arrête sur ce point jusqu'au choix de l'humain.
4. **Given** une correction fusionnée sans problème, **When** elle se termine, **Then** aucune alerte n'est créée, et le rapport indique le résultat.

---

### User Story 4 - Suivre les mouvements de la PR pendant la correction (Priority: P2)

Un commit peut arriver sur la PR pendant que la correction travaille. Swarmify rebase la correction sur le nouveau head, rejoue tests et review de contrôle, puis fusionne si tout est vert. Un conflit de rebase arrête le cycle et le signale.

**Why this priority**: Les PR bougent souvent. Un rebase automatique évite un arrêt pour chaque commit, mais un conflit demande une décision humaine.

**Independent Test**: Pousser un commit sur la PR pendant la correction, puis vérifier que le merge se fait après rebase, ou que l'arrêt est signalé en cas de conflit.

**Acceptance Scenarios**:

1. **Given** un commit sans conflit arrivé sur la PR pendant la correction, **When** Swarmify fusionne, **Then** il rebase, rejoue tests et review de contrôle, puis fusionne si tout est vert.
2. **Given** un commit en conflit avec la correction, **When** le rebase échoue, **Then** rien n'est poussé, aucune résolution automatique n'est tentée, et l'arrêt est signalé.

---

### User Story 5 - Répondre aux fils GitHub après correction (Priority: P2)

Dès qu'un dev a poussé un commit vérifié sur la PR, Swarmify publie la réponse du dev dans le fil de chaque commentaire GitHub correspondant à un constat corrigé par ce commit, sans résoudre le fil. Après la revue de contrôle, Swarmify résout les fils dont le reviewer de contrôle a validé le correctif. Les constats non corrigés ne sont pas touchés.

**Why this priority**: Sans ce retour, les commentaires restent ouverts sur une PR déjà corrigée, et l'humain doit faire le ménage à la main.

**Independent Test**: Après le push vérifié d'un dev, chaque fil lié à un constat corrigé par ce commit porte une réponse et reste ouvert ; après la revue de contrôle, seuls les fils validés sont résolus ; les fils des constats hors périmètre restent intacts.

**Acceptance Scenarios**:

1. **Given** un dev a poussé un commit vérifié sur la PR, **When** Swarmify enregistre ce résultat, **Then** chaque fil d'un constat corrigé par ce commit reçoit une réponse et reste ouvert.
2. **Given** le reviewer de contrôle a validé un constat dans `fils.json`, **When** l'issue de contrôle est enregistrée, **Then** son fil est résolu.
3. **Given** un constat hors périmètre, **When** la correction se termine, **Then** son fil n'est ni répondu ni résolu.

---

### Edge Cases

- L'orchestrateur ne trouve aucun constat bloquant ou majeur : aucune tâche, pas de branche, rapport « rien à corriger ».
- Un constat n'a pas de gravité (format non respecté) : il n'entre pas dans le périmètre, il est listé dans le rapport comme « gravité absente ».
- Deux tâches touchent les mêmes fichiers : elles s'exécutent l'une après l'autre, pas en parallèle.
- Un agent de dev échoue (erreur d'agent, ou tâche sans correction valide : commit absent, build ou tests rouges) : sa tâche est marquée `échec`, les autres tâches vont au bout, puis le cycle s'arrête (arrêt différé) si une tâche bloquante reste non corrigée.
- La PR est fermée, fusionnée ou provient d'un fork pendant la correction : aucun push, arrêt signalé.
- Le head bouge une seconde fois pendant le rebase ou les contrôles : arrêt signalé, pas de boucle de rebase.
- Swarmify redémarre pendant la correction : la correction est traitée comme interrompue, le rapport l'indique, une alerte est créée pour l'humain, et seul un humain peut relancer la correction.
- La publication d'un fil GitHub échoue : la réponse suit la politique de 011 (trois tentatives), et l'échec apparaît dans le rapport et crée une alerte de blocage, sans bloquer le merge déjà fait.

## Glossaire

- **Constat** : une observation du rapport de review, avec une gravité, un fichier, une ligne et une description.
- **Gravité** : bloquant, majeur, mineur ou information. Attribuée par le reviewer.
- **Triage** : décision de l'orchestrateur de dev de retenir ou non chaque constat.
- **Tâche de correction** : instruction donnée à un agent de dev pour corriger un constat retenu.
- **Architecte** : agent consultatif de l'équipe de dev. Il donne un avis à l'orchestrateur, sans décider.
- **Cycle de correction** : une passe complète tâches, contrôles, merge. Quatre cycles au maximum par tête de branche (FR-032).
- **Review de contrôle** : review de la branche corrigée, avec le contrat de 009.
- **Zone sensible** : fichier dont la modification impose un arrêt (voir FR-010).
- **Arrêt signalé** : fin de la correction sans nouveau push de Swarmify sur la PR, avec rapport et alerte. Les commits déjà poussés par les devs restent sur la PR.
- **Alerte** : état « en attente » sur le bandeau de supervision, avec la raison et l'action attendue.
- **Rapport de correction** : document du dossier de review qui décrit le triage, les tâches, les contrôles et le résultat.

## Requirements *(mandatory)*

### Functional Requirements

**Déclenchement et triage**

- **FR-001**: Swarmify DOIT lancer le cycle de correction automatiquement quand une review passe à `done`, sans action de l'utilisateur.
- **FR-002**: Chaque constat écrit par un reviewer DOIT porter une gravité parmi bloquant, majeur, mineur et information. Le contrat de constat de 008 et de 009 est étendu en conséquence.
- **FR-003**: L'orchestrateur de dev DOIT retenir les constats bloquants et majeurs jugés valides, écrire une tâche de correction pour chacun, et lister les autres dans le rapport de correction. L'orchestrateur DOIT justifier clairement chaque constat écarté dans le rapport. Un constat écarté ne crée pas d'alerte.
- **FR-004**: L'orchestrateur PEUT consulter l'Architecte pendant le triage. L'avis de l'Architecte est consigné dans le rapport et n'est pas contraignant.
- **FR-005**: Le nombre total d'agents actifs d'une correction ne DOIT pas dépasser 4, Architecte compris. L'orchestrateur n'est pas compté. Une équipe de correction comprend toujours l'orchestrateur, l'Architecte et de 1 à 3 agents de dev. Cela donne au plus 3 agents de dev.

**Correction**

- **FR-006**: Les agents de dev DOIVENT travailler dans un worktree dédié, sur une branche de correction créée à partir du head de la PR au moment de la review. Ils ne DOIVENT modifier ni le dépôt de l'utilisateur, ni la branche de la PR.
- **FR-007**: Les tâches qui touchent des fichiers communs DOIVENT s'exécuter séquentiellement. Les autres peuvent s'exécuter en parallèle.
- **FR-008**: Swarmify DOIT détecter automatiquement les commandes de build et de tests du projet. Un fichier de configuration du workspace DOIT pouvoir les surcharger. Ce fichier DOIT être lu depuis la branche de base du dépôt, jamais depuis la branche de la PR, pour qu'une PR ne puisse pas modifier ses propres contrôles.
- **FR-009**: Si aucun test n'est détecté, Swarmify DOIT arrêter le cycle et le signaler. Aucun merge n'a lieu.
- **FR-010**: Si la branche corrigée modifie une zone sensible, Swarmify DOIT arrêter le cycle et le signaler. Les zones sensibles sont : workflows CI, manifests de dépendances, fichiers de configuration et de secrets, suppression ou désactivation de tests.

**Contrôle avant merge**

- **FR-011**: Avant tout merge, Swarmify DOIT lancer build et tests sur la branche corrigée, puis une review de contrôle.
- **FR-012**: Swarmify NE DOIT fusionner que si les trois conditions sont vraies : build et tests verts, aucune zone sensible touchée, aucun constat bloquant à la review de contrôle.
- **FR-013**: Les commentaires de la review de contrôle DOIVENT être publiés selon la règle de 011, qu'il y ait merge ou arrêt.
- **FR-014**: Un cycle de correction est limité par FR-032 : quatre cycles au maximum par tête de branche. Si la review de contrôle remonte encore un bloquant après le quatrième cycle, Swarmify DOIT demander à l'utilisateur un cycle de plus (option « prolonger ») avant tout arrêt ; sans accord, Swarmify DOIT arrêter et signaler.

**Mouvement de la PR et merge**

- **FR-015**: Avant le merge, Swarmify DOIT vérifier que la PR est ouverte, n'est pas issue d'un fork, et que la branche de correction se fonde sur le head actuel de la PR.
- **FR-016**: Si le head de la PR a bougé, Swarmify DOIT rebaser la branche de correction sur le nouveau head, puis rejouer build, tests et review de contrôle. Ce rebase ne consomme pas de cycle de correction supplémentaire. Si le head bouge encore pendant cette passe, Swarmify DOIT arrêter et signaler.
- **FR-017**: Si le rebase produit un conflit, Swarmify DOIT arrêter et signaler. Il NE DOIT tenter aucune résolution automatique de conflit.
- **FR-018**: Chaque push sur la branche de la PR DOIT être un fast-forward, fait par le dev avec le compte Git de l'utilisateur, après ses tests. Swarmify vérifie ensuite que le commit est sur la PR. Swarmify NE DOIT jamais faire de force-push.
- **FR-019**: Si le fast-forward est refusé par Git, Swarmify DOIT arrêter et signaler, sans retenter avec une autre méthode.
- **FR-020**: Cette feature introduit une exception explicite à 009 FR-012 et SC-004, et à 007 FR-014. Elle se limite au fast-forward de FR-018, uniquement après que toutes les conditions de FR-012 et FR-015 sont vraies.

**Réponse aux fils GitHub**

- **FR-021**: Après qu'un dev a poussé un commit et que Swarmify a vérifié qu'il est sur la PR, Swarmify DOIT répondre dans le fil de chaque commentaire publié pour un constat corrigé par ce commit : la réponse est celle du dev, préfixée par « [dev: <agent>] », avec « Corrigé : … » en repli. Ce fil NE DOIT PAS être résolu à ce moment. Après la revue de contrôle, Swarmify DOIT résoudre les fils des constats que le reviewer de contrôle a marqués corrigés dans `fils.json`. Pour chaque constat écarté avec justification (FR-003), Swarmify DOIT répondre dans le fil avec cette justification et résoudre ce fil dès le dispatch, sans attendre la revue de contrôle : le rejet est tranché par l'orchestrateur seul. Au merge, ces fils sont repris en simple nouvelle tentative. Les fils des constats ni corrigés ni écartés NE DOIVENT pas être modifiés, et un fil déjà résolu ne l'est plus une seconde fois.
- **FR-022**: La réponse et la résolution suivent la politique d'échec de 011 (trois tentatives). L'échec ne bloque pas la correction en cours. Si la réponse d'un fil échoue après trois tentatives au push d'un dev, ou si la résolution d'un fil validé échoue après trois tentatives après le contrôle, Swarmify DOIT écrire l'échec dans le rapport et ouvrir une décision à l'orchestrateur (continuer ou arrêter) qui nomme le fil concerné ; si la décision est impossible, une alerte de blocage nomme le fil. Le choix « arrêter » fait passer la correction à `arrêtée` avec une alerte de blocage, sans relancer l'orchestrateur ; cet identifiant (`arreter`) est réservé aux décisions ouvertes par Swarmify, un dev ne peut pas le proposer dans son bloc `decision`. Le choix « continuer » relance l'orchestrateur, qui mène la correction à son terme. La résolution d'un fil validé n'attend pas la fusion : une fusion refusée laisse ces fils résolus, et le rapport le dit. Au merge, l'échec crée une alerte de blocage.

**Rapport et alertes**

- **FR-023**: Chaque cycle DOIT produire un rapport de correction dans le dossier de review, avec le triage, les tâches et leur résultat, les contrôles, la review de contrôle et l'issue (merge ou arrêt, avec la raison).
- **FR-024**: Le rapport de correction DOIT être visible sur la carte de la PR (008).
- **FR-025**: Chaque arrêt signalé DOIT créer une alerte dans le bandeau de supervision (état « en attente ») avec la raison et l'action attendue.
- **FR-026**: Un agent de dev ou l'orchestrateur DOIT pouvoir signaler lui-même un besoin de décision humaine, en fournissant la question et les options proposées. Ce signalement crée une alerte `decision` selon FR-025, ainsi qu'un signal in-app qui ouvre une popup avec les explications et un bouton par option (pas de notification système). L'agent concerné s'arrête sur ce point jusqu'au choix de l'humain. Le choix est renvoyé à l'orchestrateur, qui relance l'agent avec ce choix. Tant qu'une alerte `decision` est ouverte, la relance d'une correction est refusée.
- **FR-027**: Les succès NE DOIVENT créer aucune alerte. Ils n'apparaissent que dans le rapport.
- **FR-028**: Une alerte de blocage reste active jusqu'à ce que l'utilisateur relance la correction ou ferme la review. Une alerte `decision` reste active jusqu'à la réponse de l'utilisateur, donnée par la popup. Fermer la popup sans choisir ne supprime pas l'alerte.

**Fiabilité**

- **FR-029**: Les fichiers du dossier de review DOIVENT être écrits de façon atomique, selon le contrat de 008 et 009.
- **FR-030**: Les écritures de `review.json` DOIVENT être sérialisées, selon 009 FR-018.
- **FR-031**: Un redémarrage pendant la correction DOIT traiter la correction comme interrompue. Le rapport l'indique, une alerte de type blocage est créée sur le bandeau de supervision, et les alertes déjà créées restent visibles. Le triage, les tâches déjà faites et le cycle en cours sont conservés dans le dossier de review, pour permettre une reprise à la main. Swarmify NE DOIT PAS relancer la correction seul : seule une relance déclenchée par l'humain reprend le cycle.
- **FR-032**: Une correction DOIT s'arrêter après quatre cycles de correction au maximum pour une même tête de branche. Au-delà, aucune décision de l'orchestrateur ni de l'agent ne relance un cycle : Swarmify DOIT ouvrir une question d'extension à l'utilisateur (« prolonger » ou « arrêter »). Seule la réponse « prolonger » lance un cycle de plus, compté dans les cycles ; sans accord, l'arrêt produit un rapport et une alerte de blocage. Un nouveau push de la PR remet le compteur à zéro.
- **FR-033**: Une seule correction DOIT tourner à la fois sur une PR. Si une autre correction démarre pendant une correction en cours, elle attend la fin de la première. La correction en cours n'est pas interrompue.
- **FR-034**: Chaque commit de correction DOIT indiquer le nom de l'agent de dev qui l'a produit. Le merge reste fait avec le compte Git de l'utilisateur.
- **FR-035**: Avant de créer une alerte de blocage pour un arrêt, Swarmify DOIT attendre un délai configurable puis retenter l'action qui a échoué une fois. L'alerte n'est créée que si l'échec persiste. Ce délai et ce retry s'appliquent aux agents de dev, aux exécutions de build et de tests, et à la review de contrôle. Une alerte `decision` (FR-026) est créée immédiatement, sans délai ni retry.

### Key Entities *(include if feature involves data)*

- **Constat** : une entrée de review avec sa gravité, son fichier, sa ligne et son texte. Porte l'identifiant du commentaire GitHub publié, s'il existe.
- **Tâche de correction** : un constat retenu, avec son agent de dev, son statut et son résultat.
- **Cycle de correction** : une passe unique, avec sa branche de correction, ses contrôles, sa review de contrôle et son issue.
- **Rapport de correction** : le document de synthèse d'un cycle, stocké dans le dossier de review.
- **Alerte** : un besoin de décision ou un blocage, avec sa raison, son origine (agent ou arrêt système) et son état. Pour une décision, l'alerte porte aussi la question, les options et la réponse retenue.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Zéro merge dans la PR quand il reste un bloquant, quand les tests échouent, ou quand une zone sensible est touchée.
- **SC-002**: 100 % des arrêts produisent à la fois une alerte visible dans le bandeau et une raison écrite dans le rapport. Aucun arrêt n'est silencieux.
- **SC-003**: Sur une PR de test sans zone sensible, avec des tests et un constat bloquant, la correction se termine par un merge sans aucune action de l'utilisateur.
- **SC-004**: Zéro force-push sur la branche de la PR.
- **SC-005**: Un cycle de correction n'utilise jamais plus de 4 agents actifs en même temps, Architecte compris, orchestrateur non compté.
- **SC-006**: Chaque constat corrigé a un fil répondu au push et résolu après validation du contrôle, ou un échec écrit dans le rapport.

## Out of Scope

- Correction des constats informatifs.
- Modification humaine d'une correction avant merge.
- Résolution automatique des conflits de rebase.
- Force-push, et merge par une PR intermédiaire.
- Troisième cycle de correction ou plus sur une même tête de branche.
- Notification système hors de Swarmify.
- Réponse ou résolution des fils de constats non corrigés.
- Correction sur un repo sans tests (il s'arrête, FR-009).
- Modification du format de rapport au-delà du champ de gravité.

## Assumptions

- Les quatre niveaux de gravité (bloquant, majeur, mineur, information) suffisent. Un niveau plus fin n'est pas nécessaire en v1.
- Un constat sans gravité valide est traité comme hors périmètre et listé comme tel, plutôt que comme bloquant par défaut.
- Un rebase ne compte pas comme un cycle de correction : il rejoue les contrôles, sans nouvelle tâche de dev.
- Les commandes de build et de tests sont détectées depuis les fichiers standard du projet. Un fichier de configuration du workspace permet de les surcharger.
- L'Architecte est un agent de l'équipe de dev, et son avis n'est pas contraignant.
- L'alerte de blocage reste active jusqu'à ce que l'utilisateur relance la correction ou ferme la review. L'alerte `decision` reste active jusqu'à la réponse de l'utilisateur. Ce choix garde la décision humaine visible.
- La correction utilise le compte Git de l'utilisateur, comme la publication de 011.
- Les commentaires GitHub publiés par 011 gardent un lien vers le constat, pour que FR-021 retrouve le bon fil.

## Dependencies

- **008** (carte de rapport et format de constat) : le format de constat reçoit le champ de gravité. La spec 008 est désormais sur `main` (`specs/008-pr-report-card/`), pas dans ce worktree.
- **009** (dossier de review, dispatch des reviewers) : la review de contrôle réutilise son contrat. Cette feature introduit l'exception à FR-012 et SC-004.
- **011** (publication des commentaires) : fournit les commentaires à répondre, la politique de tentatives et les garde-fous de la PR (FR-013 à FR-016).
- **007** (lecture seule) : exception FR-014 ici, comme pour 011.
