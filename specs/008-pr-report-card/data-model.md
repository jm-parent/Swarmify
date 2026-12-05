# Modèle de données : feature 008

Source : [spec.md](./spec.md) (entités) et [research.md](./research.md). Format disque : [contracts/review-folder.md](./contracts/review-folder.md).

## Review (sur disque)

Dossier `reviews/<reviewId>/` ; le fichier `review.json` en est la fiche.

| Champ | Type | Règle |
|---|---|---|
| `version` | `1` | Version du format. Une autre valeur fait ignorer la review, sans erreur bloquante. |
| `reviewId` | string | Identique au nom du dossier. Validé (R-008). |
| `groupId` | string | Identifiant du groupe reviewers sur le canvas. Une carte n'est recréée que si ce groupe existe. |
| `prRef` | `{ owner, repo, number }` | Référence de la PR, affichée dans l'en-tête de la carte. |
| `state` | `running` \| `done` \| `error` | Voir les transitions ci-dessous. |
| `startedAt` | number (ms) | Tri de l'affichage. |
| `endedAt` | number (ms), optionnel | Présent quand l'état est `done` ou `error`. |
| `errorReason` | string, optionnel | Présent quand l'état est `error`. Ex. « review interrompue ». |
| `failedReviewers` | `{ name, reason }[]` | Vide si aucun échec. Calculé par le producteur (R-009). |
| `dismissed` | boolean | `true` quand l'utilisateur a fermé la carte. Ces reviews ne sont pas recréées. |

### Transitions d'état

```
running ──(fin signalée par l'orchestrateur)──▶ done
running ──(échec d'un reviewer ou erreur)─────▶ error
running ──(premier listage au démarrage, sans review active)──▶ error   (raison : « review interrompue »)
done, error : états terminaux
```

Le passage à `error` pour interruption n'est fait qu'une fois par processus, au premier listage du dossier `reviews/` (démarrage de l'application). Un `running` écrit par le producteur pendant que l'application tourne n'est jamais réécrit par la transition de démarrage.

Une review `done` ou `error` n'est jamais repassée à `running`.

## Rapport (sur disque)

Fichier `rapport.md`, écrit une fois par la fin de review. Format : [contracts/review-folder.md](./contracts/review-folder.md#rapportmd).

| Élément | Règle |
|---|---|
| Niveau | Un des quatre : `critique`, `majeur`, `mineur`, `suggestion`. Ordre d'affichage : du plus grave au moins grave. |
| Constat | Une puce sous un niveau. Référence `chemin:ligne` facultative (FR-008). |
| Rapport mal formé | Un titre `##` hors des quatre niveaux. Affiché brut, avec un avertissement (FR-010). |

## Carte de rapport (en mémoire, Canvas)

Nœud `type: "pr-report"`. Ses données sont dans `data.review` (ajouté à `CardData` dans `src/canvas/types.ts`).

| Champ | Type | Source |
|---|---|---|
| `reviewId` | string | `review.json` |
| `groupId` | string | `review.json`, pour suivre le groupe (R-006) |
| `state` | `running` \| `done` \| `error` | `review.json` |
| `errorReason` | string, optionnel | `review.json` |
| `failedReviewers` | `{ name, reason }[]` | `review.json` |
| `report` | `{ kind: "ok", levels: Level[] } \| { kind: "malformed", raw: string } \| { kind: "missing", expectedPath: string } \| { kind: "unreadable", reason: string }` | `rapport.md`, via `rapportParser` (`unreadable` : fichier présent mais non lisible, renvoyé par `read_review_report`) |

`report.kind === "missing"` correspond à l'edge case « rapport introuvable ». `report.kind === "unreadable"` correspond à un `rapport.md` présent mais illisible. Un `rapport.md` vide donne `kind: "malformed"` avec `raw: ""` (edge case : contenu brut lisible et avertissement). Quand l'état est `error`, le rapport partiel reste affiché s'il existe.

`CardData.status` reste `idle` (R-007). La carte n'est jamais persistée dans `board.json`.

## Constat et niveau (en mémoire)

```ts
type Severity = "critique" | "majeur" | "mineur" | "suggestion";
interface Finding {
  severity: Severity;
  text: string;          // texte brut après le séparateur « — »
  location?: string;     // « chemin:ligne » si présent
}
interface Level {
  severity: Severity;
  findings: Finding[];
}
```

Le reviewer d'origine n'est pas dans le format minimal de V1. Il ne figure donc pas dans le modèle. Le rapport peut le citer dans le texte.

## Relations

- Un groupe reviewers (`groupId`) a zéro ou plusieurs reviews. Chaque review a au plus une carte de rapport par session du canvas.
- Une carte de rapport appartient à une seule review.
- Supprimer le groupe supprime ses cartes de rapport (R-006). Les dossiers sur disque restent. Cette suppression n'écrit pas `dismissed: true` : la review n'est pas fermée par l'utilisateur, et elle n'est pas recréée au redémarrage tant que son groupe n'existe pas.
- Position (A5) : la carte n'a pas de position stockée. Elle est calculée à la création, sous la sortie du groupe, la plus récente la plus proche. Elle n'est pas sauvegardée dans `board.json` ; une position déplacée à la main est perdue au redémarrage.
