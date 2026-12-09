# Modèle de données : tableau de bord des actions PR (013)

Entrées : [spec.md](./spec.md) (Key Entities), [research.md](./research.md).

Ce modèle décrit la vue calculée côté frontend. Les sources sont des enregistrements existants. Le seul ajout persisté est `mergeOutcome`.

## Sources existantes

### ReviewRecord (lu via `list_review_reports`)

Source : [reviews.rs](../../src-tauri/src/reviews.rs):57-70.

| Champ | Type | Usage dans le tableau de bord |
|---|---|---|
| `reviewId` | string | Clé de l'action |
| `groupId` | string | Filtre groupe de canvas |
| `prRef` | `{owner, repo, number}` | PR, dépôt, lien GitHub |
| `state` | `running \| done \| error` | État de la review |
| `startedAt` | number (ms) | Heure de début |
| `errorReason` | string? | Message d'erreur (FR-009) |
| `failedReviewers` | `{name, reason}[]` | Détail des erreurs |
| `dismissed` | boolean | Mention « rapport ignoré » |
| `modifiedFiles` | string[] | Fichiers touchés |

### CorrectionRecord (lu via `read_correction`)

Source : [types.ts](../../src/canvas/reviews/correction/types.ts), `CorrectionRecord`.

| Champ | Usage |
|---|---|
| `state` | `en attente`, `en cours`, `terminée`, `arrêtée`, `interrompue`, `alerte` |
| `cycles` | Cycles utilisés, limite 2 (FR-003) |
| `controlRuns` | Revues de contrôle lancées |
| `triage: Constat[]` | Constats par sévérité et statut (FR-003, FR-005) |
| `tasks: Tache[]` | Étapes des agents dev |
| `rejected: ConstatEcarte[]` | Constats écartés et justification |
| `alertes?: Alerte[]` | Décisions ouvertes ou blocages (FR-005) |
| `controlReview?` | Verdict du contrôle (`green`/`red`) |
| `createdAt`, `updatedAt` | Heure de début, heure de fin |
| `mergeOutcome?` (nouveau) | Résultat du merge (FR-003), voir ci-dessous |

### Ajout : `mergeOutcome` (Rust et TypeScript)

- Champ optionnel `mergeOutcome` dans `CorrectionRecord` (Rust, avec `#[serde(default)]`), miroir TypeScript optionnel.
- Forme retenue : `mergeOutcome: { result: "merged" | "refused" | "failed", reason?: string }`, avec `result` tiré de `MergeDecision` ([review_merge.rs](../../src-tauri/src/review_merge.rs):52) et `reason` (`stop_phrase`) quand il existe. Écriture dans le flux de merge de [review_correction.rs](../../src-tauri/src/review_correction.rs) (branche `GateStep::Decide`).
- Absent tant que le merge n'a pas tourné. Les enregistrements antérieurs restent valides.

## Vue calculée : `DashboardAction`

Construite par une fonction pure à partir de `ReviewRecord` et de `CorrectionRecord` (optionnel).

| Champ | Type | Règle |
|---|---|---|
| `key` | string | `reviewId` |
| `kind` | `review \| correction \| controle \| merge` | Dérivé de l'étape courante |
| `prRef` | `PrRef` | Depuis `ReviewRecord` |
| `groupId` | string | Depuis `ReviewRecord` |
| `status` | `en attente \| en cours \| terminée \| en erreur \| PR fermée` | Voir la table de transitions |
| `step` | string | Libellé de l'étape courante. `En attente de démarrage` si inconnue (edge case) |
| `startedAt` | number? | `ReviewRecord.startedAt`, sinon `CorrectionRecord.createdAt` |
| `endedAt` | number? | `CorrectionRecord.updatedAt` quand terminée. Sinon absent |
| `durationMs` | number? | `now - startedAt` si en cours ; `endedAt - startedAt` si terminée avec `endedAt` ; sinon `null` (affiché « — »). Négatif → `null` |
| `verdict` | `green \| red`? | `controlReview.outcome.verdict` |
| `constats` | `{ bloquant, majeur, mineur, information }` par statut | Compté depuis `triage` |
| `cycles` | `{ used: number, max: 2 }` | `cycles` et constante `max` |
| `fils` | `{ resolus, enAttente }` | Depuis `read_review_thread_counts` (research 3) |
| `alertes` | `Alerte[]` | Ouvertes ou répondues |
| `errorMessage` | string? | `errorReason`, ou le premier `failedReviewers.reason` |
| `dismissed` | boolean | Mention « rapport ignoré » |
| `reportAvailable` | boolean | Faux si `read_review_report` renvoie `missing` ou `unreadable` |
| `github` | `{ prUrl, commentsUrl? }` | Liens du FR-006 |

## Transitions d'état

Le statut est dérivé, il n'est jamais stocké.

| `ReviewRecord.state` | `CorrectionRecord.state` | `status` affiché | Étape (`step`) |
|---|---|---|---|
| `running` | absent | `en cours` | Review en cours |
| `done` | absent | `terminée` | Review terminée, correction non lancée |
| `done` | `en attente` | `en attente` | En attente de démarrage |
| `done` | `en cours` | `en cours` | Correction (dev) ou contrôle, selon `tasks` et `controlReview` |
| `done` | `alerte` | `en cours` | Décision ouverte, à traiter |
| `done` | `terminée` | `terminée` | Merge fait, lire `mergeOutcome` |
| `done` | `arrêtée` ou `interrompue` | `en erreur` | Message depuis `alertes` ou `errorReason` |
| `error` | any | `en erreur` | `errorReason` |
| any | any, PR fermée | `PR fermée` | Action conservée (edge case) |

Le libellé de l'étape s'obtient en parcourant `tasks` (dev), `controlReview.status` (contrôle) et `mergeOutcome` (merge).

## Règles de validation

- `cycles.used` est borné : `0 <= used <= 2`. Au-delà, afficher la valeur brute et ne pas la corriger.
- `durationMs` négatif est rejeté (null), comme les durées invalides de `tool_executions`.
- Un constat sans `severity` est affiché comme `information`.
- Un enregistrement de correction illisible ne fait pas disparaître l'action : elle reste, marquée « rapport indisponible ».
