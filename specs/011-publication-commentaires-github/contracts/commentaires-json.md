# Contrat : `commentaires.json`

Fichier écrit par l'orchestrateur dans le dossier de la review, à côté de `plan.json` et de `rapport.md`. Optionnel (FR-001) : absent signifie zéro proposition.

## Format

```json
{
  "version": 1,
  "comments": [
    {
      "reviewer": "security",
      "path": "src/canvas/reviews/reviewDispatch.ts",
      "line": 431,
      "body": "Le chemin est écrit dans le prompt sans validation : …"
    }
  ]
}
```

| Champ | Obligatoire | Règle |
|-------|-------------|-------|
| `version` | oui | Entier, valeur `1`. Autre valeur : fichier illisible. |
| `comments` | oui | Tableau. Vide autorisé. |
| `comments[].reviewer` | oui | Nom d'un reviewer présent dans `plan.json` de la review. |
| `comments[].path` | oui | Chemin relatif au dépôt, sans `..`, non absolu. |
| `comments[].line` | oui | Entier ≥ 1. Une valeur hors diff n'est pas une erreur : la proposition devient un commentaire général (FR-003). |
| `comments[].body` | oui | Texte Markdown non vide après `trim`, ≤ 65 536 caractères. |

## Validation

- Fichier absent : zéro proposition, aucune erreur affichée.
- JSON illisible ou `version` inconnue : zéro proposition, raison affichée sur la carte ; le rapport local reste visible.
- Entrée invalide : rejetée seule, avec son index et sa raison ; les autres restent utilisables (FR-004, SC-005).

## Message à l'orchestrateur

Ajouté au message de rapport (`reportRequest` dans `src/canvas/reviews/reviewDispatch.ts`). Texte cible :

> En plus de `rapport.md`, écris `commentaires.json` dans le dossier de la revue, au format ci-dessus. Une entrée par point à commenter sur une ligne précise de la PR. Chaque `reviewer` doit correspondre à un reviewer de `plan.json`. N'écris pas de commentaire pour un point général : il reste dans le rapport. Si aucun point ne mérite un commentaire, écris `"comments": []`. Ne demande rien à l'utilisateur.

Swarmify ne déduit jamais les propositions du texte du rapport (FR-002).
