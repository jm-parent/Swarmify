# Contrat : dossier de review

Ce contrat lie la feature 008 (lecture) aux features 009 et 010 (écriture par l'orchestrateur). Il est la seule interface entre les deux.

## Emplacement

```text
<dossier de données du workspace>/reviews/<reviewId>/
├── review.json      # fiche de la review (obligatoire)
├── rapport.md       # rapport final (présent à la fin)
├── plan.json        # lot d'actions de l'orchestrateur (009)
├── briefs/<reviewer>.md
├── findings/<reviewer>.md
└── memory.md        # mémoire d'équipe (010)
```

Seuls `review.json` et `rapport.md` sont lus par 008. Les autres fichiers sont décrits par 009 et 010.

`reviewId` et `<reviewer>` ne contiennent que `[A-Za-z0-9_-]`. Tout autre caractère est rejeté.

## review.json

```json
{
  "version": 1,
  "reviewId": "rev-20261203-a1b2",
  "groupId": "node-42",
  "prRef": { "owner": "jm-parent", "repo": "Swarmify", "number": 123 },
  "state": "running",
  "startedAt": 1785715200000,
  "endedAt": null,
  "errorReason": null,
  "failedReviewers": [{ "name": "securite", "reason": "processus en erreur" }],
  "dismissed": false
}
```

Règles :

- `version` inconnue : la review est ignorée (pas d'erreur sur le canvas).
- `state` est `running`, `done` ou `error`. Les autres valeurs sont invalides et la review est ignorée.
- Le producteur écrit `done` ou `error` avec `endedAt`. Il n'écrit jamais `running` après un état terminal.
- `dismissed` n'est écrit que par la carte (commande `dismiss_review_report`). Le producteur ne le réinitialise pas.

## rapport.md

Format minimal, fixé par 008 pour le rendu. 009 et 010 doivent le produire.

```markdown
# Rapport de review PR #123

## critique
- `src/auth/session.ts:42` — Le jeton n'est pas invalidé à la déconnexion.

## majeur
- `src/api/users.ts:17` — Pas de vérification de l'appartenance du compte.

## mineur

## suggestion
- `src/ui/Login.tsx:88` — Extraire le formulaire dans un composant dédié.
```

Règles d'analyse (module `rapportParser`) :

- Titre `#` : ignoré pour le regroupement, affiché tel quel en en-tête.
- Titre `##` : doit être l'un des quatre niveaux (`critique`, `majeur`, `mineur`, `suggestion`), insensible à la casse. Un autre titre `##` rend le rapport **mal formé** (FR-010) : affichage du contenu brut avec un avertissement.
- Puce `- ` sous un niveau : constat. Si elle commence par `` `chemin:ligne` `` suivi de ` — `, la référence est extraite. Le reste est le texte.
- Un niveau sans constat est omis du rendu. Les niveaux sont toujours rangés dans l'ordre critique → suggestion.

## Écriture atomique (producteur)

1. Écrire le contenu dans un fichier temporaire du même dossier (`review.json.tmp`, `rapport.md.tmp`).
2. Renommer sur la cible.

La carte n'a donc jamais à lire un fichier partiel. Si la lecture échoue malgré tout, la carte garde son état précédent et réessaie au tick suivant.

## Commandes Tauri exposées à la carte

| Commande | Entrée | Sortie | Effet |
|---|---|---|---|
| `list_review_reports` | `workspaceId` | liste de fiches `review.json` non fermées | Au démarrage : marque `interrompue` les reviews `running` absentes du registre actif. |
| `read_review_report` | `workspaceId`, `reviewId` | fiche + contenu de `rapport.md` (ou absence) | Lecture seule. |
| `dismiss_review_report` | `workspaceId`, `reviewId` | `()` | Écrit `dismissed: true` dans `review.json`. |

Erreurs : identifiant invalide, ou dossier absent, renvoient une erreur explicite. La carte l'affiche sans bloquer le canvas (SC-004).
