# Modèle de données : 009 Briefs et dispatch

Le format du dossier de review est défini par [008 `review-folder.md`](../../008-pr-report-card/contracts/review-folder.md). Ce document ne le répète pas : il ajoute ce que 009 écrit ou lit.

## Review (`review.json`)

Champs 008 inchangés, plus un champ optionnel ajouté par 009.

| Champ | Type | Source | Règle |
|---|---|---|---|
| `version` | number | 008 | `1`, inchangé |
| `reviewId` | string | 008 | `[A-Za-z0-9_-]` (FR-007) |
| `groupId` | string | 008 | groupe qui reçoit les reviewers (FR-005) |
| `prRef` | `{owner, repo, number}` | 008 | source du worktree |
| `state` | `running` \| `done` \| `error` | 008 | 009 écrit `done`, `error` ; `running` à la création |
| `startedAt`, `endedAt` | number, number \| null | 008 | `endedAt` renseigné à `done`, `error` |
| `errorReason` | string \| null | 008 | motif lisible (FR-014, FR-021) |
| `failedReviewers` | `[{name, reason}]` | 008 | reviewers en `error` (FR-015) |
| `dismissed` | boolean | 008 | jamais réinitialisé par une écriture (FR-019) |
| `modifiedFiles` | string[] | **009, nouveau** | fichiers suivis modifiés (FR-011). Absent ou vide tant que non vérifié. Champ optionnel, sans bump de version |

## ReviewPlan (`plan.json`)

Écrit par l'orchestrateur. Lu une seule fois par Swarmify. Contrat dans [contracts/plan-json.md](./contracts/plan-json.md).

| Champ | Règle |
|---|---|
| `version` | `1` |
| `actions` | liste d'au plus 4 `add_reviewer` (FR-004) |

Validation (refus total, FR-002) : version inconnue, action inconnue, action mal formée, plus de 4 actions, nom invalide, doublon de nom, brief absent, brief dont le chemin ne vaut pas `briefs/<reviewer>.md`.

## PlannedReviewer (un élément de `actions`)

| Champ | Type | Règle |
|---|---|---|
| `reviewer` | string | `[A-Za-z0-9_-]`, unique dans le plan et dans la review (FR-007, FR-008) |
| `title` | string | titre affiché sur la carte, non vide |
| `cli` | `copilot` | provider de la carte ; seul Copilot est accepté (reviewers en autopilot, sans shell) |
| `brief` | string | doit valoir `briefs/<reviewer>.md` |

Le groupe n'est pas un argument. Swarmify l'injecte à partir de `review.groupId`.

## ReviewerCard (carte du plateau)

Créée via `planLot` / `runLot` (action `add_reviewer`). Données ajoutées par 009 :

| Champ | Règle |
|---|---|
| `id` | UUID généré par Swarmify. Clé du signal hook `<cardId>.json` |
| `reviewId` | rattache la carte à sa review |
| `reviewer` | nom du reviewer dans le plan |
| `spawnedAt` | horodatage de la création. Un signal `idle` antérieur n'est pas une fin (§7 de research.md) |
| `terminal.cwd` | worktree de la review |
| `terminal.startCommand` | pointe vers `briefs/<reviewer>.md` (FR-006) |

Retirée du plateau : jamais, même après la fin de la review (FR-016).

## Brief (`briefs/<reviewer>.md`)

Écrit par l'orchestrateur, jamais par Swarmify (FR-006). Existence seule vérifiée. Ne jamais écraser (FR-008). Le brief contient la règle « une seule commande de build ou de test à la fois » (FR-010).

## Worktree

| Champ | Règle |
|---|---|
| chemin | `reviews/<reviewId>/worktree/` sous le dossier de données du workspace |
| HEAD | détaché, au `headRefOid` de la PR |
| partage | un seul par review, partagé par ses reviewers (FR-009) |
| création | `prepare_review_worktree` ; un échec passe la review en `error` (FR-014) |

## FinalCheck

Résultat unique, après la fin de tous les reviewers (FR-011) :

| Champ | Règle |
|---|---|
| `modifiedFiles` | liste de chemins suivis modifiés, sans attribution au reviewer |
| effet | écrit dans `review.json.modifiedFiles`. Ne bloque pas la review et ne change pas `state` |

## Transitions de `state`

```text
running --(plan refusé / JSON invalide après 5 lectures / worktree KO)--> error
running --(rapport.md écrit et valide)--> done
running --(au moins un reviewer en error, tous les autres terminés)--> error, failedReviewers renseigné (FR-015) ; pas de demande de rapport
running --(reviewer idle sans findings)--> error du reviewer (carte) ; la review continue jusqu'à la fin des autres
running --(Clore, FR-021)--> error "annulée par l'utilisateur"
```

Règle : `done` exige `rapport.md` valide (FR-017). Un reviewer en échec ne produit donc pas de `done`. Le choix de ne pas demander de rapport dans ce cas est consigné dans [research.md](./research.md) (O-4, tranché).

## Phase de dispatch (en mémoire, non persistée)

| Phase | Entrée | Sortie |
|---|---|---|
| `awaiting_plan` | review `running`, création de la review | `plan.json` valide consommé, ou refus |
| `dispatched` | cartes créées | tous les reviewers terminés |
| `awaiting_report` | tous les reviewers terminés, check fait | `rapport.md` valide |
| `closed` | `done`, `error` ou Clore | — |
