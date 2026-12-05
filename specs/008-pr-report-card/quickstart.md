# Guide de validation : feature 008

Ce guide vérifie la carte de rapport de bout en bout. Il s'appuie sur des fiches de review écrites à la main, car les features 009 et 010 (qui écrivent ces fichiers) ne sont pas encore livrées.

Contrats utilisés : [contracts/review-folder.md](./contracts/review-folder.md). Modèle : [data-model.md](./data-model.md).

## Prérequis

- Swarmify lancé avec un workspace ouvert, et un groupe reviewers présent sur le canvas (son identifiant de nœud est noté `GROUP_ID`).
- Dossier de données du workspace connu (`workspace_dir`, `src-tauri/src/workspaces.rs:127`).

## Tests automatisés

```powershell
npx vitest run src/canvas/reports src/canvas/boardFile.test.ts src/canvas/persistence.test.ts src/canvas/groups
cargo test --manifest-path src-tauri/Cargo.toml reviews
```

Résultat attendu : tous les tests passent. Les tests couvrent le parseur de rapport (niveaux, rapport mal formé, référence `chemin:ligne`), `followReportCards` et `removeReportCards`, l'exclusion des cartes de rapport à la sérialisation, la recréation au chargement, et les commandes Rust (identifiant invalide, marquage « interrompue », fermeture).

## Scénario 1 : rapport terminé (US1)

1. Créer `reviews/rev-test-1/review.json` avec `"state": "done"`, `"groupId": "GROUP_ID"`, `"failedReviewers": []`, `"dismissed": false`.
2. Créer `reviews/rev-test-1/rapport.md` avec les quatre niveaux et deux constats (un avec `chemin:ligne`).
3. Redémarrer Swarmify.
4. **Attendu** : une flèche figée relie la sortie du groupe à la carte. Le rapport apparaît avec les constats regroupés (critique en premier). Le texte est lisible et défilable.
5. Déplacer le groupe. **Attendu** : la carte suit.
6. Créer un second `reviews/rev-test-2/` (état `done`, même groupe), puis redémarrer. **Attendu** : `rev-test-2` (la plus récente) est sous la sortie du groupe, `rev-test-1` est en dessous.
7. Déplacer une carte à la main, puis redémarrer. **Attendu** : la carte revient à sa place calculée.

## Scénario 2 : progression (US2)

1. Démarrer Swarmify (aucune review `running` sur disque à ce moment).
2. Écrire `review.json` avec `"state": "running"` et pas de `rapport.md`, pendant que Swarmify tourne. **Attendu** : la carte indique « review en cours » et aucun rapport, et reste en cours (le balayage de démarrage est déjà passé). Elle interroge le fichier toutes les 2 s.
3. Passer `review.json` à `done` et écrire `rapport.md` (en écriture atomique).
4. **Attendu** : la carte affiche le rapport sous 5 s (SC-001), sans rechargement. La flèche animée reliant le groupe à la carte passe à l'état figé.

## Scénario 3 : échec et interruption (US2, edge cases)

- **Échec d'un reviewer** : `state: "error"`, `failedReviewers: [{"name":"securite","reason":"processus en erreur"}]`. **Attendu** : « terminée avec erreur », raison affichée, rapport partiel si présent.
- **Interruption** : `state: "running"`, sans processus actif, au redémarrage. **Attendu** : la carte passe à « terminée avec erreur », raison « review interrompue », et `review.json` est réécrit avec `state: "error"`.

## Scénario 4 : rapport absent ou mal formé (FR-010, SC-004)

- `state: "done"` sans `rapport.md`. **Attendu** : message « rapport introuvable » avec le chemin attendu. Le canvas reste utilisable.
- `rapport.md` présent mais illisible (permissions). **Attendu** : message « rapport illisible » avec la raison. Le canvas reste utilisable.
- `rapport.md` avec un titre `## Résumé`. **Attendu** : contenu brut affiché avec un avertissement, sans plantage.

## Scénario 5 : fermeture et suppression

- Fermer la carte. **Attendu** : `review.json` reçoit `dismissed: true`. Après redémarrage, la carte n'est pas recréée, et `rapport.md` reste sur disque.
- Supprimer le groupe reviewers. **Attendu** : ses cartes de rapport disparaissent. Les dossiers restent sur disque.

## Scénario 6 : lecture seule (FR-009)

- Aucun champ du rapport n'est éditable sur la carte. Vérifier qu'aucune commande ne réécrit `rapport.md`.
