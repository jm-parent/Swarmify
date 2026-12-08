# Modèle de données : Correction et fusion de PR (spec 012)

Tous les fichiers sont écrits avec `write_atomic` et sérialisés en camelCase, comme `review.json`. Ils vivent dans le dossier de la review, à côté de `review.json` et `publications.json`.

## CorrectionRecord (`correction.json`)

Un fichier par review corrigée. Il porte le compteur de cycles et l'état du verrou.

| Champ | Type | Règle |
|-------|------|-------|
| `version` | entier | `1`. Un autre numéro est refusé à la lecture, comme pour `review.json`. |
| `reviewId` | texte | Identifiant de la review. |
| `headSha` | texte | Tête de branche de la PR au moment du cycle. Un nouveau push remet `cycles` à zéro (FR-032). |
| `state` | `en attente` \| `en cours` \| `terminée` \| `arrêtée` \| `interrompue` \| `alerte` | Voir la machine d'états ci-dessous. |
| `cycles` | entier 0 à 2 | Nombre de cycles de correction sur ce `headSha`. Plafond : 2 (FR-032). |
| `triage` | liste de `Constat` | Un élément par constat du rapport. |
| `tasks` | liste de `Tache` | Tâches données aux agents de dev. |
| `rejected` | liste de `ConstatEcarte` | Constats écartés, avec justification (FR-003). |
| `alertes` | liste d'`Alerte`, optionnel | Alertes ouvertes : `blocage` jusqu'à relance humaine acceptée, `decision` jusqu'à réponse. Absent quand vide. |
| `createdAt`, `updatedAt` | entier (ms) | Horodatage Unix en ms, comme `now_ms`. |

## Constat

| Champ | Type | Règle |
|-------|------|-------|
| `id` | texte | Identifiant du constat dans le rapport du reviewer. |
| `severity` | `bloquant` \| `majeur` \| `mineur` | `bloquant`, `majeur` et `mineur` entrent dans le périmètre (FR-002) ; `mineur` est retenu d'office, sans décision de l'orchestrateur. |
| `path`, `line` | texte, entier | Emplacement dans la PR. |
| `commentId` | texte, optionnel | Identifiant du commentaire GitHub publié par 011, s'il existe. Sert à retrouver le fil pour FR-021. |
| `status` | `a_traiter` \| `corrige` \| `ecarte` \| `echec` | Mis à jour à chaque tâche. |

## Tache

| Champ | Type | Règle |
|-------|------|-------|
| `id` | texte | Identifiant de tâche. |
| `constatIds` | liste de texte | Constats couverts. Plusieurs constats peuvent partager une tâche. |
| `agent` | texte | Nom de l'agent de dev affiché sur la carte (FR-034). |
| `state` | `en attente` \| `en cours` \| `terminée` \| `échec` | Un échec déclenche le délai et le retry (FR-035). |
| `commitSha` | texte, optionnel | Renseigné une fois le commit fait. |
| `fichiers` | liste de texte, optionnel | Fichiers touchés par la tâche, utilisés pour séquencer les tâches qui partagent un fichier. |
| `dependsOn` | liste de texte, optionnel | Identifiants des tâches à terminer avant celle-ci. Calculé par l'ordonnancement. |

## ConstatEcarte

| Champ | Type | Règle |
|-------|------|-------|
| `constatId` | texte | Constat écarté. |
| `justification` | texte | Obligatoire, non vide. Affichée dans le rapport (FR-003). |

## Alerte

Pas de fichier dédié : les alertes sont stockées dans `correction.json`, dans le champ `alertes` (absent tant qu'il est vide). Une alerte est une entrée dans la supervision (`deriveSupervision.ts`) avec un `kind` de `decision` ou `blocage`. Tout arrêt crée une alerte `blocage` avec son rapport (FR-025). Un échec de réponse au push ou de résolution après contrôle (FR-022) ouvre une décision à l'orchestrateur. Un échec de fil au merge crée aussi une alerte `blocage`. Un agent qui demande une décision crée une alerte `decision` immédiatement, sans délai ni retry (FR-026, FR-035). Les succès n'alertent pas (FR-027). Une alerte `blocage` reste active jusqu'à une relance humaine acceptée, qui la retire de `correction.json` ; aucune commande dédiée ne la retire (FR-028).

| Champ | Type | Règle |
|-------|------|-------|
| `kind` | `decision` \| `blocage` | Obligatoire. |
| `message` | texte | Raison de l'arrêt, ou explication de la décision. |
| `agent` | texte, optionnel | Nom de l'agent qui s'en occupe (FR-034). |
| `question` | texte | Pour `decision` seulement. Obligatoire. |
| `options` | liste de `{ id, libelle }` | Pour `decision` seulement. Au moins deux, `id` unique. |
| `reponse` | `id` d'une option, vide tant que non choisi | Pour `decision` seulement. Ne peut être renseigné qu'une fois, et doit figurer dans `options`. |

## Machine d'états de la correction

```text
en attente ──(lancement, verrou libre)──▶ en attente  (plan émis, attend le rapport du board)
en attente ──(rapport `started` du board)──▶ en cours
en attente ──(rapport `refused` du board)──▶ arrêtée  (rapport + alerte blocage)
en attente ──(cycles épuisés au lancement ou au rapport started)──▶ arrêtée  (rapport + alerte blocage)
en cours ──(build, tests, contrôle OK)──▶ terminée
en cours ──(constat bloquant après revue de contrôle, cycles < 2)──▶ en attente  (relance du cycle suivant, FR-032)
en cours ──(constat bloquant après revue de contrôle, cycles = 2)──▶ alerte  (question d'extension « prolonger » / « arreter », FR-032)
en cours ──(zone sensible, conflit, cycles épuisés au lancement ou au rapport started)──▶ arrêtée  (rapport + alerte blocage)
en cours ──(échec après délai + retry)──▶ alerte                (alerte)
en cours ──(décision demandée, FR-026)──▶ alerte                (alerte decision)
alerte ──(réponse « continuer » à la décision, cycles < 2, relance de l'orchestrateur)──▶ en attente (FR-026, FR-022)
alerte ──(réponse « prolonger » à la question d'extension, cycles ≥ 2)──▶ en attente  (cycle compté, FR-032)
alerte ──(réponse « arreter » à la question d'extension)──▶ arrêtée  (alerte blocage)
alerte ──(réponse « arreter » à la décision)──▶ arrêtée  (alerte blocage : fils restés ouverts à traiter à la main)
en cours ──(redémarrage)──▶ interrompue                         (alerte, FR-031)
arrêtée | alerte (échec) | interrompue ──(relance humaine)──▶ en attente
en attente ──(relance humaine, plan réémis)──▶ en attente
```

Règle : `cycles` n'augmente qu'au lancement d'un cycle. Il passe de 1 à 2 au second cycle. Si un troisième est demandé, la correction passe à `arrêtée` avec une alerte `blocage` (FR-025).

Verdicts par fil (FR-021) : le reviewer de contrôle écrit `fils.json` dans le dossier de contrôle, au format `{ "fils": [{ "constatId", "corrige": bool, "motif" }] }`. À l'enregistrement de l'issue de contrôle, Swarmify résout le fil de chaque constat `corrige: true` qui a un fil publié ; les autres fils restent ouverts. Un fichier absent ne résout rien. Un fichier invalide ne résout rien et écrit une erreur dans le rapport. La résolution a lieu même si le verdict est rouge, et n'attend pas la fusion.

## Config du workspace

Lue depuis la branche de base, jamais depuis la PR (FR-008). Format dans [research.md](./research.md), section 1.

| Champ | Type | Règle |
|-------|------|-------|
| `build`, `test` | texte, optionnel | Remplace la détection automatique si présent. |
| `retryDelayMs` | entier, optionnel | Défaut 2000 (FR-035). |
