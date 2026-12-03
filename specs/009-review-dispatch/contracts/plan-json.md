# Contrat : `plan.json`

Fichier écrit par l'agent orchestrateur dans `reviews/<reviewId>/plan.json`. Lu par Swarmify une seule fois, puis validé. Un plan refusé fait passer la review en `error` (FR-014).

## Forme

```json
{
  "version": 1,
  "actions": [
    {
      "name": "add_reviewer",
      "args": {
        "reviewer": "securite",
        "title": "Sécurité",
        "cli": "copilot",
        "brief": "briefs/securite.md"
      }
    }
  ]
}
```

## Règles

| Règle | Source |
|---|---|
| `version` vaut `1`. Toute autre valeur est refusée | 008 `review-folder.md` |
| `actions` contient au plus 4 éléments (`max_reviewers = 4`) | FR-004 |
| `name` vaut `add_reviewer` ; toute autre valeur est refusée | FR-003 |
| `reviewer` respecte `^[A-Za-z0-9_-]+$` | FR-007 |
| `reviewer` est unique dans le plan | FR-007 |
| `title` est une chaîne non vide | FR-003 |
| `cli` vaut `copilot`, `claude`, `codex` ou `shell` | FR-003 |
| `brief` vaut exactement `briefs/<reviewer>.md` | FR-006 |
| Le fichier `briefs/<reviewer>.md` existe | FR-006 |
| Aucun reviewer de ce nom n'existe déjà sur le plateau de la review | FR-008 |
| Le champ `group` n'est pas accepté : le groupe vient de `review.groupId` | research.md §5 |
| Les champs inconnus sont ignorés (pas de `deny_unknown_fields`) | Code Rust |

## Refus

Un seul défaut refuse tout le plan. Aucune carte n'est créée (FR-002). Le motif est écrit dans `review.json.errorReason`, en français, et nomme le premier défaut trouvé. Exemple : `Plan refusé : reviewer "securite" : brief absent (briefs/securite.md).`

## Plan unique

Le plan est consommé une fois par review. Un second `plan.json` après le premier est ignoré et ne crée rien. Swarmify ne le signale que dans le journal.

## Ordre de vérification

1. Lecture du fichier (absent ou illisible → `error`, FR-014).
2. Parse JSON et forme (version, actions, noms, champs).
3. Règles de nom, unicité, plafond.
4. Existence des briefs (`review_files_exist`, Rust).
5. Pas de doublon avec le plateau.
6. Exécution via `planLot` / `runLot`.

Les étapes 2 à 5 ne créent rien. L'étape 6 ne démarre qu'après le succès des précédentes.
