# Quickstart : validation de 009

Ce guide décrit comment prouver que 009 fonctionne. Les contrats sont dans [contracts/](./contracts/), le modèle dans [data-model.md](./data-model.md).

## Prérequis

- Worktree `pr-review-orchestrator-009` sur la branche `agents/pr-review-orchestrator-009`
- `gh` authentifié sur un compte qui lit `jm-parent/Swarmify`
- Une PR de test sur ce dépôt, non fork (`isCrossRepository: false`)
- Un agent orchestrateur (carte) dans un groupe, dont l'identifiant est connu

## 1. Tests automatisés

```powershell
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

Attendu : tous verts. Les tests ajoutés par 009 couvrent la validation de `plan.json` (refus de chaque règle du [contrat](./contracts/plan-json.md)), le registre `cardId → session`, la lecture du signal Stop avec `at >= spawnedAt`, et le verrou de `review.json`.

## 2. Scénario manuel

Lancer l'application :

```powershell
npm run tauri dev
```

1. Déclencher le dispatch via le déclencheur de dev temporaire `__swarmifyStartReview(reviewId, orchestratorCardId)` (le drag-and-drop est en 010). Une review apparaît en `running`, avec un worktree créé dans `reviews/<reviewId>/worktree/`.
   - Vérifier : `git -C <worktree> rev-parse HEAD` correspond au `headRefOid` de la PR.
2. Laisser l'orchestrateur écrire `briefs/*.md` puis `plan.json`.
   - Vérifier : une carte par reviewer, dans le groupe de la review, titres et CLI conformes au plan.
3. Refus : éditer `plan.json` pour y mettre 5 actions, puis relancer une review de test.
   - Vérifier : la review passe en `error`, le motif nomme le défaut, aucune carte n'est créée.
4. Refus : un brief absent.
   - Vérifier : même résultat qu'en 3.
5. Fin : un reviewer se termine sans `findings/<reviewer>.md`.
   - Vérifier : sa carte passe en `error`, la review continue jusqu'à la fin des autres, puis finit en `error` avec la liste.
6. Succès : tous les reviewers écrivent leurs findings. L'orchestrateur reçoit le message de rapport et écrit `rapport.md`.
   - Vérifier : la review passe en `done`, le rapport est lisible, `modifiedFiles` est renseigné (vide si rien n'a changé).
7. Clore : sur une review `running`, cliquer « Clore ».
   - Vérifier : `error` avec « annulée par l'utilisateur », aucun rapport écrit.
8. Cartes : vérifier que les cartes reviewers restent après la fin (FR-016).

## Résultats attendus

| Vérification | Résultat |
|---|---|
| Plan valide | cartes créées, `state` reste `running` jusqu'à la fin |
| Plan refusé | `error`, aucune carte |
| Reviewer en échec | carte en `error`, review finit en `error` avec la liste |
| Rapport valide | `done` |
| Clore | `error` « annulée par l'utilisateur » |
