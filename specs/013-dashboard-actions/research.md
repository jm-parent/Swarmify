# Recherche : tableau de bord des actions PR (013)

Date : 2026-12-08. Entrée : [spec.md](./spec.md). Décisions utilisateur tranchées le même jour, voir plus bas.

## 1. Source des actions : IPC existantes, pas de nouvelle commande de lecture

- **Decision** : le tableau de bord s'appuie sur les commandes déjà exposées.
  - `list_review_reports(workspaceId)` ([reviews.rs](../../src-tauri/src/reviews.rs):115) liste toutes les reviews du workspace, indépendamment du canvas. Chaque `ReviewRecord` porte `startedAt` ([reviews.rs](../../src-tauri/src/reviews.rs):63), `state`, `failedReviewers`, `modifiedFiles`, `dismissed`, `prRef` et `groupId`.
  - `read_correction(workspaceId, reviewId)` ([review_correction.rs](../../src-tauri/src/review_correction.rs):4070) renvoie le `CorrectionRecord` (`createdAt`, `updatedAt`, `state`, `cycles`, `triage`, `tasks`, `rejected`, `alertes`, `controlReview`).
  - `read_review_report` fournit le rapport texte pour la mention « rapport indisponible » (FR, edge case).
- **Rationale** : les données existent déjà et sont à jour. Aucune migration de stockage (hypothèse de la spec).
- **Alternative rejetée** : dériver la liste des cartes du canvas. C'est le fonctionnement actuel de [useCorrectionRecords.ts](../../src/canvas/supervision/useCorrectionRecords.ts) (`reportReviewIds` lit `node.data.review`). Le retrait des cartes (FR-011) ferait disparaître le suivi. Le hook doit donc être généralisé à la liste des reviews du workspace.

## 2. Mises à jour en direct (SC-002 : moins de 2 s)

- **Decision** : réutiliser les événements `correction://updated`, `correction://alert` et `correction://control-review` ([types.ts](../../src/canvas/reviews/correction/types.ts)) pour les corrections. Pour l'état des reviews, reprendre le cadencement de `REVIEW_POLL_MS = 2000` ([persistence.ts](../../src/canvas/persistence.ts)).
- Le polling ne tourne que lorsque le panneau est ouvert.
- **Décision utilisateur** : on accepte le fan-out de 2 s (un `read_correction` par review active). On mesure après implémentation, sans optimiser avant.
- **Alternative rejetée** : un nouvel événement Rust pour les reviews. Cela ajoute une surface d'IPC pour un gain nul par rapport à 2 s.

## 3. Progression GitHub (FR-004)

- **Decision** : utiliser `read_review_thread_counts` ([review_correction.rs](../../src-tauri/src/review_correction.rs):4439) et `read_review_blocking_count` (même fichier, ligne 4428).
- **Forme vérifiée** : `ReviewThreadCounts { comments, replies, resolved }` ([review_comments.rs](../../src-tauri/src/review_comments.rs):1274). Calcul dans `review_thread_counts_with` (l.1290–1316). `enAttente = comments - resolved` n'est exact que si chaque commentaire publié retrouve son fil (voir T019).
- **Alternative rejetée** : `read_review_comments` ([review_comments.rs](../../src-tauri/src/review_comments.rs):651). Plus lourd, et il faut le lire à chaque tick.

## 4. Résultat du merge (FR-003) : décision utilisateur

- Constat : aucun champ de merge n'est persisté. `MergeDecision` ([review_merge.rs](../../src-tauri/src/review_merge.rs):52) n'existe qu'en mémoire.
- **Decision (choix utilisateur)** : ajouter un champ optionnel `mergeOutcome` dans `CorrectionRecord` côté Rust, avec `serde(default)` pour rester compatible avec les fichiers existants. Forme : `{ result: merged | refused | failed, reason? }`. Le champ `reason` (cause textuelle) est retenu par l'utilisateur. Il est écrit dans la branche `GateStep::Decide` de [review_correction.rs](../../src-tauri/src/review_correction.rs) et lu via `read_correction`.
- Couverture : un test Rust d'aller-retour sérialisation et un test de lecture d'un enregistrement sans le champ.

## 5. Hébergement du panneau (FR-001, FR-013)

- **Decision** : `DashboardPanel` est un panneau latéral rendu depuis le canvas (`Board.tsx`). L'état d'ouverture, les filtres et la sélection vivent dans un store zustand `dashboardStore.ts`, sur le modèle de [boardStore.ts](../../src/canvas/boardStore.ts) (`createStore`).
- Déclencheur : une entrée du menu radial à côté de « Historique du chat » ([Board.tsx](../../src/canvas/Board.tsx):356-357).
- L'écran d'historique existant reste dédié au chat (FR-013).

## 6. Retrait des cartes Rapport et Avancement (FR-011, FR-012) : décision utilisateur

- **Decision (choix utilisateur : masquer sans toucher au fichier)** :
  - **Rendu** : `Board.tsx` filtre les nœuds `pr-report` et `pr-progress` au moment du rendu. Le store garde ces nœuds, donc la sauvegarde du canvas reste identique.
  - **Création** : `persistence.ts` cesse de créer des cartes (`addReportCards`, `pruneProgressCards`, et la ré-ajout de `missingReviews` dans `attachReviewDiscovery`). Le suivi des reviews ne dépend plus des cartes.
  - **Code** : retirer `PrReportCard.tsx`, `PrProgressCard.tsx` et les fonctions de création de `reportOps.ts` ainsi que leurs tests. `PublicationList.tsx` supprimé aussi : il n'avait aucun appelant hors de son test (décision de l'utilisateur).
  - Les fichiers de rapport et de correction restent sur le disque (FR-012).
- **Alternative rejetée (B)** : retirer ces nœuds du fichier du canvas à la prochaine sauvegarde.
- **Point d'attention** : le IPC `dismiss_review_report` reste en place, mais aucune interface ne l'appelle plus. Le tableau de bord étant en lecture seule (FR-014), c'est acceptable pour cette version.

## 7. Reviews ignorées (`dismissed`) : décision utilisateur

- **Decision** : elles restent visibles dans le tableau de bord, marquées « rapport ignoré » (option recommandée).

## 8. Animations (FR-010)

- **Decision** : `animate` et `stagger` de `animejs` v4, comme dans [groupMotion.ts](../../src/canvas/animations/groupMotion.ts). Animer uniquement `opacity` et `transform`.
- Réduction des mouvements : même contrôle que partout dans le projet, `window.matchMedia("(prefers-reduced-motion: reduce)").matches` ([groupMotion.ts](../../src/canvas/animations/groupMotion.ts):14, [flip.ts](../../src/canvas/animations/flip.ts):23). Pas de refactor des modules existants.

## 9. Volume (edge case : plusieurs centaines d'actions)

- **Decision** : liste simple défilable. Pas de virtualisation pour l'instant.
- Ponytail : plafond connu, à marquer par un commentaire `ponytail:` si on simplifie. Passer à une liste virtualisée seulement si la mesure le justifie.

## 10. Heures de début et de fin (FR-002, FR-003)

- Début : `ReviewRecord.startedAt` (ms) pour la review, `CorrectionRecord.createdAt` pour la correction.
- Fin : `CorrectionRecord.updatedAt` quand l'action est terminée. Pour une review sans correction, aucune heure de fin identifiée. Afficher « — ».
- **À vérifier** : si une fin de review doit être persistée. Aujourd'hui non trouvée.

## 11. Maquette retenue : panneau latéral en liste (FR-001, FR-005, FR-008, FR-009) : décision utilisateur

- **Decision** : option A de la maquette. Panneau latéral à droite du canvas. Actions en cours en tête, historique en dessous, filtres par état et par dépôt en haut, détail dépliable (constats, cycles, fils). Les erreurs sont affichées dans la ligne, pas seulement dans le détail.
- **Rejeté** : option B (colonnes par étape, défilement horizontal gênant pour l'historique long) et option C (regroupement par PR, réservé à un écran dédié). La timeline de l'option C peut être reprise dans le détail.

## 12. Rafraîchissement sans perte d'état (FR-007) : décision utilisateur

- **Decision** : la sélection, les filtres et la position de défilement sont conservés lors des mises à jour en direct. Tâche T043.

## 13. Regroupement par PR (FR-008) : décision utilisateur

- **Decision (choix utilisateur, contre la recommandation)** : le regroupement par PR est livré dans la v1. Les actions parallèles d'une même PR apparaissent sous un en-tête commun, triées par heure de début. Tâche T044. Cela ajoute du travail par rapport au périmètre initial.

## Points résolus lors de /speckit-analyze

- Forme de `read_review_thread_counts` : vérifiée (voir 3).
- Écriture de `mergeOutcome` : dans `GateStep::Decide` de `review_correction.rs` (voir 4).

## Point restant ouvert pour l'implémentation

- Heure de fin d'une review sans correction (voir 10). Aujourd'hui aucune n'est persistée ; affichage « — » en attendant.
