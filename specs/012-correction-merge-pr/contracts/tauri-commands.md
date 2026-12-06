# Contrat : commandes Tauri et événements de correction

Interface entre le backend Rust (`review_correction.rs`, `review_merge.rs`) et le frontend (`src/canvas/reviews/correction/`). Les noms suivent les commandes existantes de `reviews.rs` (`create_review`, `close_review`, `read_review_report`).

## Commandes

| Commande | Entrée | Sortie | Erreur |
|----------|--------|--------|--------|
| `start_correction` | `workspaceId`, `reviewId` | `CorrectionRecord` | `"verrou occupé"` si une correction tourne déjà pour la PR (la requête est mise en file, FR-033) |
| `read_correction` | `workspaceId`, `reviewId` | `CorrectionRecord` \| `null` | `"correction.json invalide : ..."` si le fichier est corrompu |
| `start_correction` | `workspaceId`, `reviewId` | `CorrectionRecord` (`en attente`) | Ne passe pas en `en cours` : la correction reste `en attente` jusqu'au rapport du board (`report_correction_dispatch`). Émet `correction://dispatch`. |
| `record_review_reviewers` | `workspaceId`, `reviewId`, `reviewers` (liste validée, sans doublon) | `()` | `"Aucun reviewer à enregistrer."`, nom invalide ou doublon. Écrit `reviewers.json` avant le lancement de la revue, pour que la correction connaisse les reviewers attendus. |
| `report_correction_dispatch` | `workspaceId`, `reviewId`, `outcome` (`started` \| `refused`), `message?` | `CorrectionRecord` | Seul `en attente` accepte un rapport. `started` passe en `en cours` et compte le cycle. `refused` passe en `arrêtée` avec une alerte `blocage` (`message` ou motif par défaut). Émet `correction://updated`, et pour `refused` aussi `correction://alert`. |
| `resume_correction` | `workspaceId`, `reviewId` | `CorrectionRecord` | Acceptée depuis `en attente`, `arrêtée`, `alerte` ou `interrompue`. Refusée depuis `en cours` et `terminée`, et refusée tant qu'une alerte `decision` est ouverte : seule `answer_decision` la ferme (FR-026). Depuis `en attente`, réémet le plan. |
| `answer_decision` | `workspaceId`, `reviewId`, `alerteId`, `optionId` | `CorrectionRecord` | Refusée s'il n'y a pas d'alerte `decision` ouverte, si `alerteId` ne correspond pas à cette alerte (réponse périmée, jeton `id` de l'alerte), si l'alerte a déjà une réponse, ou si `optionId` ne figure pas dans `options`. Enregistre la réponse, puis l'orchestrateur relance l'agent concerné avec ce choix (FR-026) |

Toutes les commandes ont `workspaceId` et `reviewId` validés par `is_valid_workspace_id` et `is_valid_review_id` (`reviews.rs:73`, `:77`), comme les commandes existantes.

## Événements

| Événement | Charge utile | Émis quand |
|-----------|--------------|------------|
| `correction://updated` | `CorrectionRecord` | À chaque changement d'état ou de tâche, y compris le rapport de dispatch (`started` ou `refused`). Le frontend remplace sa copie. |
| `correction://alert` | `{ reviewId, kind: "decision" \| "blocage", message, agent?, question?, options? }` | Arrêt (`kind: "blocage"`), échec persistant après délai et retry (FR-035, `blocage`), ou besoin de décision (`decision`). `agent` nomme l'agent qui s'en occupe (FR-034). `question` et `options` (liste de `{ id, libelle }`) ne sont présents que pour `decision` ; ils alimentent la popup. |

Un arrêt émet `correction://updated` avec `state: "arrêtée"` et `correction://alert` de type `blocage` (FR-025). L'alerte porte `reviewId`, car le frontend garde ses plans en attente par review.

## Compatibilité

- `correction.json` porte `version: 1`. Une autre version est refusée à la lecture, comme `review.json` (`reviews.rs:440`).
- `reviewers.json` porte `version: 1`. Une revue avec des commentaires sans `reviewers.json` (revue lancée avant cette évolution, ou plan non enregistré) fait passer la correction en `arrêtée` avec une alerte `blocage` au démarrage.
- Au démarrage, `start_correction` remplit `triage` avec les constats issus de `commentaires.json`. Les doublons (même identifiant de proposition) sont ignorés, ainsi que les commentaires d'un reviewer absent de la liste et ceux que l'humain a rejetés (`publications.json`, état `rejetée`). Sans `commentaires.json`, la liste est vide.
- Les champs sont en camelCase. Les états en français, comme dans `ProposalState` (`review_comments.rs:30`).
