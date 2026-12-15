# Modèle de données : Orchestrateur unique et équipe en pieuvre

Ce modèle ne crée aucun fichier. Il étend les structures existantes du board (`src/canvas/types.ts`) et du dossier de revue (`reviews/<reviewId>/`).

## Équipe de PR (dérivée)

Ensemble des cartes d'une même PR, identifiées par `reviewId`. Aucune structure persistée à part.

| Champ | Source | Règle |
|---|---|---|
| `reviewId` | `CardData.reviewId` | Clé de la PR. Une seule équipe par `reviewId`. |
| `orchestrateur` | `CardData.orchestrator` (`OrchestratorRole`) | Exactement un. Reste stable pour toute la PR (FR-001, FR-002). |
| `recrues` | cartes de l'équipe, hors orchestrateur | Rôles `reviewer`, `dev`, `testeur`, `autre`. |

## Personne recrutée (étend `CardData`)

| Champ | Type | Règle |
|---|---|---|
| `personId` | string ASCII | Identifiant de chemin. Refusé s'il est non ASCII (`is_valid_id`). |
| `displayName` | string | Prénom unique dans l'équipe (FR-005). |
| `role` | `PersonRole` | Étendu à `"testeur" \| "autre"` (en plus de `orchestrateur`, `architecte`, `reviewer`, `dev`). |
| `assignment` | `"libre" \| "en mission" \| "en attente" \| "bloquée"` | `libre` : disponible. `en mission` : travaille. `en attente` : mission affectée, pas encore démarrée. `bloquée` : `blocage.json` non acquitté pour cette recrue (dérivé, FR-019). Passe à `libre` à la fin de sa tâche (verdict pour un reviewer, remise pour un dev — FR-010). |
| `reviewId` | string | Rattache la recrue à la PR (FR-017). |

Transitions d'un reviewer : `libre` → `en mission` (analyse) → `libre` (verdict) → `en mission` (contrôle, réaffecté, FR-008).
Transitions d'un dev : `libre` → `en mission` (correction) → `libre` (remise, FR-010) → `en mission` (nouvelle correction, FR-006).
Transitions de l'orchestrateur : `en mission` jusqu'à son `verdict-final.json` (FR-001, section Verdict final), jamais `libre` pendant un cycle.

## Cycle

Un cycle est une passe analyse → correction → contrôle. Il n'a pas de carte propre : il se lit dans les dossiers `reviews/<reviewId>/` (`correction.json`, `plan.json`). Le contrôle reste un `reviewId` distinct (`<source>-control-<n>`), mais il est rattaché à la même équipe et n'ajoute pas de carte (FR-003, SC-003).

## Affectation (rôle dans un cycle)

Lien entre une recrue et une tâche d'un cycle. Porté par `plan.json` (voir `contracts/dispatch-plan.md`).

| Champ | Règle |
|---|---|
| `role` | `reviewer`, `dev`, `testeur`, `autre`. |
| `name` | Prénom de la recrue. Réutilisée si libre (FR-006). |
| `brief` | Consigne donnée par l'orchestrateur. |

## Résultat de test

Produit par une recrue `testeur`. Un résultat est exactement un des trois états :

| État | Effet |
|---|---|
| `reussi` | Aucun blocage. |
| `echec` | Verdict bloquant (FR-020). L'orchestrateur reprend la main et peut recruter un dev. |
| `non_execute` | Impossibilité rapportée (FR-012). Ne compte jamais comme réussi (SC-005). |

## Verdict final

Fichier `reviews/<reviewId>/verdict-final.json`, écrit par l'orchestrateur quand la PR est entièrement revue (commentaires corrigés et vérifiés, A1). Format proposé : `{ "decision": "pr_complete", "date": "<ISO 8601>" }`. Une PR dont ce fichier existe ne reçoit plus de cycle : l'affectation est refusée (T044).

Swarmify ne libère l'orchestrateur que si ce fichier existe **et** que le dernier `test-result.json` n'est ni `echec` ni `non_execute` (FR-001, FR-020).

## Blocage et acquittement

| Champ | Règle |
|---|---|
| `cleAlerte` | `<reviewId>:<kind>:<id>` pour une décision. Pour un blocage : ajouter un identifiant d'occurrence (horodatage ou compteur). |
| `alertesAcquittees` | Liste des clés acquittées. Une clé avec une nouvelle occurrence n'est pas acquittée (clarification `reapparait_toujours`, FR-019). |

## Liens du tableau (dérivés, sans état)

Calculés à partir de l'équipe de la PR : un lien de l'orchestrateur vers chaque groupe ayant au moins une recrue (`liensOrchestrateurs`). Pas de groupe vide (FR-016). Statut lu sur la carte.
