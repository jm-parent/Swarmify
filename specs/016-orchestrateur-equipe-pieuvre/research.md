# Recherche : Orchestrateur unique et équipe en pieuvre

Toutes les questions techniques de la spec sont tranchées. Le choix du modèle (R7) a été confirmé par l'utilisateur. La reprise du contrôle par l'orchestrateur a été vue fonctionner par l'utilisateur.

## R1 — Durée de vie de l'orchestrateur

**Décision** : l'orchestrateur reste `en mission` jusqu'à la fin de la PR (verdict final accepté ou PR fermée), pas seulement jusqu'au verdict de revue.

**Raison** : FR-001/FR-002 et l'entretien : l'orchestrateur est le point central, il reprend la main après les devs. Aujourd'hui `releaseOrchestrator` (`src/canvas/reviews/reviewDispatch.ts` l.238–242) le libère au verdict, ce qui ne permet pas la reprise.

**Alternatives rejetées** :
- Libérer à chaque fin de cycle puis reprendre par recherche : ajoute une étape de réaffectation fragile et permet de perdre le fil.
- Créer un orchestrateur par cycle : contredit FR-001 et SC-003.

## R2 — Où l'équipe est mémorisée

**Décision** : l'appartenance à l'équipe reste portée par les cartes du board (`CardData.reviewId`, `orchestrator`, `groupId`), dérivée au besoin. Pas de nouveau fichier d'équipe.

**Raison** : précédent de la spec 015 (roster dérivé des cartes). `freeReviewers` (`reviewDispatch.ts` l.223) et `assignReview.ts` (`ORCHESTRATOR_PRESET`) travaillent déjà sur les cartes.

**Alternatives rejetées** : un `team.json` par PR. Il dupliquerait l'état du board et créerait une source de vérité en plus (FR-017 demande un lien, pas un nouveau stockage).

## R3 — Réutilisation des devs

**Décision** : avant de créer un dev, choisir un dev libre de l'équipe de la PR, sur le modèle de `freeReviewers` (l.223) et de `planRequest` (l.112). Libération à la remise de correction (`apres_remise`, `src/canvas/reviews/correction/devCards.ts` l.200).

**Raison** : clarification Session 2026-12-11 et FR-006/FR-010. Aujourd'hui `correctionDispatch.ts` crée toujours un dev (spawn l.67–70) et libère en fin de cycle (`endCycle`, l.103).

**Alternatives rejetées** : libérer à la fin du cycle complet. Un dev resterait occupé pendant le contrôle alors qu'il n'a plus rien à faire.

## R4 — Rôle testeur et rôle autre

**Décision** : étendre `PersonRole` (`src/canvas/types.ts` l.17) et `DispatchRole` (`src/canvas/reviews/correction/types.ts` l.106) avec `testeur` et `autre`. Le testeur lance la commande de test dans le worktree de correction. Un échec est un verdict bloquant (FR-020), une impossibilité est rapportée comme telle (FR-012, SC-005).

**Raison** : clarification et FR-011/FR-012. Un résultat « non exécuté » ne doit jamais être lu comme « réussi ».

**Alternatives rejetées** : faire tester par le dev lui-même. Cela mélange l'auteur et le vérifieur, et l'orchestrateur ne pourrait pas le recruter séparément.

## R5 — Rendu de la pieuvre

**Décision** : vue en `@xyflow/react` (déjà présent, `src/canvas/cards/AgentCard.tsx` l.3), orchestrateur au centre, un groupe par rôle (`GROUP_ROLES`, `src/canvas/groups/groupOps.ts` l.5), liens animés lorsqu'un échange est en cours, aucun groupe vide affiché (FR-016).

**Raison** : la spec demande un rendu visuel proche de Symvibe. Réutiliser xyflow évite une nouvelle dépendance. Les groupes existent déjà.

**Alternatives rejetées** : SVG maison. Plus de code à maintenir pour les mêmes effets, et pas de gain.

## R6 — Clé d'acquittement d'un blocage

**Décision** : la clé d'acquittement d'un blocage devient `cleAlerte` plus un identifiant d'occurrence (horodatage du blocage ou compteur). Un blocage identique réapparaît donc à chaque nouvelle occurrence (clarification `reapparait_toujours`).

**Raison** : aujourd'hui `cleAlerte` (`src/canvas/reviews/correction/types.ts` l.75) ne distingue pas deux occurrences d'un même blocage, et les blocages `blocage.json` n'ont pas d'identifiant. `alertesAcquittees` stocke déjà des clés (commit `e3b65f3`).

**Alternatives rejetées** : un hash du contenu. Deux blocages identiques dans le temps auraient la même clé, ce que la clarification refuse.

## R7 — Choix du modèle au lancement (tranché)

**Décision** : l'orchestrateur est lancé sur Sonnet 5.5 par défaut. Le réglage par défaut est modifiable dans les paramètres de Swarmify (Haiku 5.5, Sonnet 5.5 ou Opus 5.5). Les recrues restent sur Haiku 5.5. Les règles Advisor (`docs/superpowers/advisor-rules.md`) ne concernent que le développement de Swarmify, pas les agents de l'application (FR-018).

**Source** : réponse de l'utilisateur à la question de planification (« Sonnet 5.5 en tant qu'orchestrateur global, possibilité de changer le modèle par défaut dans les paramètres de Swarmify »).

**Reste à faire (tasks.md)** : localiser où le preset du terminal fixe le modèle (`ORCHESTRATOR_PRESET = "copilot"`, `src/canvas/reviews/assignReview.ts` l.12) et ajouter le réglage. Le mécanisme n'a pas été retrouvé dans `src/canvas/reviews` ni dans `src/canvas/cards`, donc la tâche doit commencer par cette recherche.
