# Contrat : commandes Tauri et événements de correction

Interface entre le backend Rust (`review_correction.rs`, `review_merge.rs`) et le frontend (`src/canvas/reviews/correction/`). Les noms suivent les commandes existantes de `reviews.rs` (`create_review`, `close_review`, `read_review_report`).

## Commandes

| Commande | Entrée | Sortie | Erreur |
|----------|--------|--------|--------|
| `start_correction` | `workspaceId`, `reviewId` | `CorrectionRecord` | `"verrou occupé"` si une correction tourne déjà pour la PR (la requête est mise en file, FR-033) |
| `read_correction` | `workspaceId`, `reviewId` | `CorrectionRecord` \| `null` | `"correction.json invalide : ..."` si le fichier est corrompu |
| `resume_correction` | `workspaceId`, `reviewId` | `CorrectionRecord` | Refusée si l'état n'est pas `arrêtée`, `alerte` ou `interrompue` |
| `dismiss_correction_alert` | `workspaceId`, `reviewId` | `()` | Ferme l'alerte sans relancer la correction. Refusée pour une alerte `decision` : seule une réponse la ferme |
| `answer_decision` | `workspaceId`, `reviewId`, `optionId` | `CorrectionRecord` | Refusée s'il n'y a pas d'alerte `decision` ouverte, si l'alerte a déjà une réponse, ou si `optionId` ne figure pas dans `options`. Enregistre la réponse, puis l'orchestrateur relance l'agent concerné avec ce choix (FR-026) |

Toutes les commandes ont `workspaceId` et `reviewId` validés par `is_valid_workspace_id` et `is_valid_review_id` (`reviews.rs:73`, `:77`), comme les commandes existantes.

## Événements

| Événement | Charge utile | Émis quand |
|-----------|--------------|------------|
| `correction://updated` | `CorrectionRecord` | À chaque changement d'état ou de tâche. Le frontend remplace sa copie. |
| `correction://alert` | `{ reviewId, kind: "decision" \| "blocage", message, agent?, question?, options? }` | Arrêt (`kind: "blocage"`), échec persistant après délai et retry (FR-035, `blocage`), ou besoin de décision (`decision`). `agent` nomme l'agent qui s'en occupe (FR-034). `question` et `options` (liste de `{ id, libelle }`) ne sont présents que pour `decision` ; ils alimentent la popup. |

Un arrêt émet `correction://updated` avec `state: "arrêtée"` et `correction://alert` de type `blocage` (FR-025).

## Compatibilité

- `correction.json` porte `version: 1`. Une autre version est refusée à la lecture, comme `review.json` (`reviews.rs:440`).
- Les champs sont en camelCase. Les états en français, comme dans `ProposalState` (`review_comments.rs:30`).
