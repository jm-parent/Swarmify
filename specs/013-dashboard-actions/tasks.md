# Tâches : Tableau de bord des actions PR

**Entrées** : [plan.md](./plan.md), [spec.md](./spec.md), [data-model.md](./data-model.md), [research.md](./research.md), [quickstart.md](./quickstart.md)

**Format** : `- [ ] Txxx [P?] [USn?] Description avec chemin`
- `[P]` : parallélisable (fichiers différents, pas de dépendance sur une tâche non finie)
- `[USn]` : uniquement dans les phases de user stories

## Phase 1 : Setup

- [ ] T001 Relever la base avant modification : `npm test`, `npm run build` à la racine du worktree et `cargo test` dans `src-tauri/`. Noter les échecs préexistants pour ne pas les attribuer à cette feature.

## Phase 2 : Fondations (bloquant pour toutes les stories)

- [ ] T002 Ajouter le champ optionnel `merge_outcome: Option<MergeOutcome>` à `CorrectionRecord` dans `src-tauri/src/review_correction.rs` (struct à l.209–235), avec `#[serde(default, skip_serializing_if = "Option::is_none")]`, sérialisé en `mergeOutcome`. Définir `MergeOutcome { result, reason }` où `result` ∈ `merged | refused | failed` et `reason` est optionnel (forme `{ result, reason? }` retenue pour lever l'ambiguïté de data-model.md). Un enregistrement sans ce champ doit rester lisible.
- [ ] T003 [P] Ajouter le miroir TypeScript `mergeOutcome?: { result: "merged" | "refused" | "failed"; reason?: string }` au type `CorrectionRecord` dans `src/canvas/reviews/correction/types.ts`.
- [ ] T004 Écrire `mergeOutcome` dans `src-tauri/src/review_correction.rs`, autour du `match` sur `GateStep::Decide` (l.3265–3298) : `merged` dans `complete_merged_record` (l.3083) après un `finish_merge` réussi ; `refused` avec `stop_phrase(&reason)` pour `MergeDecision::Stop` ; `failed` avec le message d'erreur quand `read_merge_snapshot` ou `finish_merge` échoue. Ne pas modifier les états existants (`CorrectionState`).
- [ ] T005 Ajouter deux cas de test Rust dans le module de tests de `src-tauri/src/review_correction.rs` : un `CorrectionRecord` JSON sans `mergeOutcome` se désérialise ; un enregistrement avec `merged` fait l'aller-retour JSON à l'identique.
- [ ] T006 Généraliser le suivi dans `src/canvas/supervision/useCorrectionRecords.ts`. Aujourd'hui il ne suit que les `reviewId` lus sur les cartes (`node.data.review.reviewId`). Il doit suivre toutes les reviews du workspace renvoyées par `list_review_reports`, sinon retirer les cartes ferait perdre le suivi des alertes.
- [ ] T007 [P] Créer `src/canvas/dashboard/actionModel.ts` : fonction pure `buildDashboardActions(reviews, corrections, now)` qui produit des `DashboardAction` (table « Vue calculée » de data-model.md) selon la table de transitions de data-model.md. Règles à appliquer telles quelles :
  - `cycles.used` est affiché brut s'il est hors de `0 <= used <= 2`, sans correction.
  - `durationMs` vaut `now - startedAt` uniquement pour un statut `en cours` ; pour une action terminée, il vaut `endedAt - startedAt` si `endedAt` existe, sinon `null` (affiché « — »). Une durée négative devient `null`.
  - Un constat sans `severity` est compté comme `information`.
  - Une correction illisible ne fait pas disparaître l'action : elle garde le statut issu de `ReviewRecord` et le libellé « rapport indisponible ».
  - Une PR fermée donne le statut `PR fermée`.
- [ ] T008 [P] Créer `src/canvas/dashboard/dashboardStore.ts` : store zustand sur le modèle `createStore` de `src/canvas/boardStore.ts`, avec `open` (faux par défaut), `selectedKey`, `filters` (`status`, `repo`) et les actions chargées.
- [ ] T009 [P] Créer `src/canvas/dashboard/dashboardMotion.ts` : helpers anime.js (`import { animate } from "animejs"`) pour l'entrée du panneau, l'entrée des lignes et la progression d'étape. Chaque helper ne fait rien si `window.matchMedia("(prefers-reduced-motion: reduce)").matches` est vrai, comme les autres modules d'animation du canvas (voir `src/canvas/animations/groupMotion.ts:14`).
- [ ] T010 Créer `src/canvas/dashboard/actionModel.test.ts` (après T007) avec quatre cas ciblés : `done` + `terminée` donne `terminée` ; `done` + `alerte` donne `en cours` ; une durée négative donne `null` ; `cycles.used` hors bornes est affiché brut et un constat sans `severity` donne `information`.

## Phase 3 : User Story 1 (P1, MVP) : Actions en cours en direct

**Objectif** : ouvrir le panneau et voir les actions PR en cours, qui passent d'une étape à l'autre sans rechargement.
**Test indépendant** : avec une review en cours, ouvrir le panneau, voir la ligne, puis la voir changer d'étape en moins de 2 s (SC-002).

- [ ] T011 [US1] Créer `src/canvas/dashboard/useDashboardData.ts` : lit `list_review_reports(workspaceId)` puis `read_correction` pour chaque review, alimente `dashboardStore` via `buildDashboardActions`. Le polling suit `REVIEW_POLL_MS` (2000, `src/canvas/persistence.ts`) et n'est actif que panneau ouvert.
- [ ] T012 [US1] Créer `src/canvas/dashboard/DashboardPanel.tsx` : panneau latéral (FR-001) avec en-tête « Tableau de bord » et bouton de fermeture. Fermé par défaut.
- [ ] T013 [US1] Créer `src/canvas/dashboard/ActionList.tsx` : section « En cours » triée par `startedAt` décroissant. Chaque ligne affiche la PR (numéro, titre, dépôt), le groupe de canvas, l'étape courante, l'heure de début, la durée et le statut. Une action en erreur affiche son `errorMessage` dans la ligne (FR-002, FR-009).
- [ ] T014 [US1] Dans `src/canvas/dashboard/ActionList.tsx`, afficher « Aucune action en cours » quand la liste est vide.
- [ ] T015 [US1] Brancher `src/canvas/dashboard/dashboardMotion.ts` dans `DashboardPanel.tsx` et `ActionList.tsx` : entrée du panneau, apparition des lignes, progression lors d'un changement d'étape.
- [ ] T016 [US1] Modifier `src/canvas/Board.tsx` : ajouter l'entrée « Tableau de bord » au menu radial, à côté de « Historique du chat » (vers l.356–357), et monter `DashboardPanel`.
- [ ] T017 [US1] Créer `src/canvas/dashboard/DashboardPanel.test.tsx` avec deux cas : une action en cours est affichée ; la liste vide affiche l'état vide.

**Point de contrôle** : la story 1 est utilisable seule. C'est le MVP.

## Phase 4 : User Story 2 (P2) : Détail d'une action

**Objectif** : sélectionner une action et voir ses constats, ses cycles, ses fils GitHub, ses erreurs et des liens vers GitHub.
**Test indépendant** : sélectionner une action, vérifier que le détail montre les constats par sévérité, `cycles used/max`, les fils, les erreurs et les liens.

- [ ] T018 [US2] Créer `src/canvas/dashboard/ActionDetail.tsx` : constats par sévérité, fichier et statut, décisions prises, cycles `used/max`, verdict de contrôle, erreur (`errorReason`, `failedReviewers`), alertes ouvertes. Afficher « rapport ignoré » si `dismissed`.
- [ ] T019 [US2] Dans `src/canvas/dashboard/useDashboardData.ts`, appeler `read_review_thread_counts(workspaceId, reviewId)` seulement pour l'action sélectionnée et remplir `fils`. La commande renvoie `ReviewThreadCounts { comments, replies, resolved }` (`src-tauri/src/review_comments.rs:1274`, commande à `src-tauri/src/review_correction.rs:4439`). Sens vérifié dans `review_thread_counts_with` (`src-tauri/src/review_comments.rs:1290–1316`) : `comments` = nombre de commentaires inline publiés par Swarmify (`ours.len()`) ; chaque fil est rattaché à son premier commentaire, s'il appartient à `ours` ; `replies` = fils avec au moins une réponse ; `resolved` = fils résolus. Donc `enAttente = comments - resolved` est exact tant que chaque commentaire de `ours` retrouve son fil ; un commentaire sans fil trouvé fausse le total, à signaler dans l'interface.
- [ ] T020 [US2] Dans `src/canvas/dashboard/ActionDetail.tsx`, afficher les liens `github.prUrl` et `github.commentsUrl`. Utiliser `openUrl` de `@tauri-apps/plugin-opener`, comme dans `src/canvas/github/GithubListCard.tsx:176`.
- [ ] T021 [US2] Dans `src/canvas/dashboard/ActionDetail.tsx`, gérer `reportAvailable` faux et une correction illisible : afficher « rapport indisponible » sans retirer l'action de la liste.
- [ ] T022 [US2] Brancher `src/canvas/dashboard/dashboardMotion.ts` pour l'ouverture du détail depuis la ligne sélectionnée, dans `ActionDetail.tsx`.

**Point de contrôle** : les stories 1 et 2 fonctionnent sans l'historique.

## Phase 5 : User Story 3 (P2) : Historique et filtres

**Objectif** : retrouver les actions terminées, les trier et les filtrer.
**Test indépendant** : terminer une action, la voir passer dans « Historique » ; filtrer par statut et par dépôt.

- [ ] T023 [US3] Dans `src/canvas/dashboard/ActionList.tsx`, ajouter la section « Historique » (statuts `terminée`, `en erreur`, `PR fermée`), triée du plus récent au plus ancien sur `endedAt ?? startedAt`. Chaque ligne terminée affiche le verdict, les constats par sévérité, `cycles used/max`, le résultat du merge (`mergeOutcome`), la date de fin et la durée (FR-003). « Historique » désigne ici les actions PR, pas le chat (FR-013).
- [ ] T024 [US3] Créer `src/canvas/dashboard/ActionFilters.tsx` : filtres par statut, par dépôt et par groupe de canvas (`groupId`), reliés à `dashboardStore.filters` et appliqués aux deux listes.
- [ ] T025 [US3] Ajouter la fonction pure `applyFilters(actions, filters)` dans `src/canvas/dashboard/actionModel.ts`, et l'utiliser dans `ActionList.tsx`.
- [ ] T026 [US3] Afficher la durée (`durationMs`) dans `ActionList.tsx` et `ActionDetail.tsx`, et « — » quand elle vaut `null` (fin de review sans correction, voir research.md).

## Phase 6 : User Story 4 (P3) : Retrait des cartes rapport et avancement

**Objectif** : supprimer les cartes « Rapport PR » et « Avancement PR » sans perte de données (FR-011, FR-012).
**Test indépendant** : un canvas qui contenait ces cartes ne les affiche plus, et le tableau de bord reste complet.

- [ ] T027 [US4] Modifier `src/canvas/persistence.ts` : ne plus créer, réajouter ni élaguer les cartes rapport et avancement (`addReportCards`, `pruneProgressCards`, `missingReviews`, `attachReviewDiscovery`, `readNewReports`, environ l.82–290). Faire un grep des usages avant suppression. Exposer aussi la fonction pure `hideRetiredReportNodes(nodes)`, qui renvoie une copie sans les nœuds `pr-report` et `pr-progress` et ne modifie pas le tableau d'entrée (décision 6 de research.md : masquer sans toucher au fichier du canvas). Utilisée par T029, testée par T032.
- [ ] T028 [US4] Après T027, modifier `src/canvas/reports/reportOps.ts` : retirer `createReportCard`, `createProgressCard` et `reportEdgesOf` (environ l.152) ainsi que leurs usages. Garder ce qui sert encore ailleurs.
- [ ] T029 [US4] Après T027, modifier `src/canvas/Board.tsx` : passer les nœuds à `hideRetiredReportNodes` au rendu uniquement, sans les retirer du store. Retirer l'enregistrement des types `pr-report` et `pr-progress` (environ l.86–87) et leurs imports (environ l.63–64), car les nœuds masqués ne sont jamais rendus. Le fichier du canvas n'est pas réécrit à la sauvegarde (FR-011, FR-012).
- [ ] T030 [US4] Après T027 et T029, supprimer `src/canvas/reports/PrReportCard.tsx`, `src/canvas/reports/PrProgressCard.tsx`, `src/canvas/reports/PrReportCard.test.tsx` et `src/canvas/reports/PrProgressCard.test.tsx`. `src/canvas/reports/PublicationList.tsx` et son test sont supprimés aussi : aucun appelant hors du test (décision de l'utilisateur, fix wave).
- [ ] T031 [US4] Après T028, mettre à jour `src/canvas/reports/reportOps.test.ts` : retirer les cas qui concernent les cartes rapport et avancement.
- [ ] T032 [US4] Ajouter un cas de test dans `src/canvas/persistence.test.ts` : `hideRetiredReportNodes` retire `pr-report` et `pr-progress`, garde les autres types, et ne modifie pas le tableau d'entrée. Après T027. Il n'existe pas de test de rendu du board dans le dépôt.

## Phase 7 : Polish et transversal

- [ ] T033 Exécuter les scénarios S1 à S8 de [quickstart.md](./quickstart.md) et noter les écarts.
- [ ] T034 Lancer `npm test`, `npm run build` et `cargo test` (dans `src-tauri/`) et comparer aux résultats de T001.
- [ ] T035 Vérifier FR-014 (lecture seule) : `grep` des appels `invoke(` dans `src/canvas/dashboard/` ; seules les commandes de lecture doivent apparaître (`list_review_reports`, `read_correction`, `read_review_thread_counts`, `read_review_report`).
- [ ] T036 Vérifier FR-010 (réduction des mouvements) : avec `prefers-reduced-motion: reduce`, aucune animation anime.js ne s'exécute dans `src/canvas/dashboard/dashboardMotion.ts`.
- [ ] T037 Vérifier FR-013 : l'entrée « Historique du chat » du menu radial reste fonctionnelle dans `src/canvas/Board.tsx`.
- [ ] T038 Passe `impeccable` sur `src/canvas/dashboard/` après l'exécution et avant la revue de code (exigence de la constitution pour les changements d'interface).
- [x] T039 Ligne 013 ajoutée dans `docs/programs/pr-review.md` (commit `c1f992c`).

## Phase 8 : Ajouts issus de /speckit-analyze

**Objectif** : combler les écarts de couverture FR-003, FR-004, FR-007, FR-009, les états d'attente et de perte de connexion, le rapport complet d'une ancienne review et le regroupement par PR (décision v1).

- [ ] T040 [US1] Dans `src/canvas/dashboard/ActionList.tsx` et `ActionDetail.tsx`, afficher « En attente de démarrage » pour une action en cours sans étape connue. En cas de perte de connexion GitHub, garder la dernière valeur connue avec son horodatage (cas limites de spec.md, l.80 et l.83). Après T013 et T019.
- [ ] T041 [US2] Dans `src/canvas/dashboard/ActionDetail.tsx`, afficher la progression de chaque PR liée à l'action (commentaires publiés, réponses, fils résolus, en attente) avec l'horodatage de la dernière lecture par Swarmify (FR-004). Après T019. « En attente » est une estimation (commentaires − résolus) : un compte exact des commentaires sans fil exigerait un compte Rust, hors v1 (ruling T019).
- [ ] T042 [US4] Dans `src/canvas/dashboard/ActionDetail.tsx`, charger le rapport complet via `read_review_report` quand `reportAvailable` est vrai, pour qu'une ancienne review affiche son rapport complet (scénario 2 de la user story 4 de spec.md). Après T018.
- [ ] T043 [US1] Dans `src/canvas/dashboard/dashboardStore.ts` et `ActionList.tsx`, conserver la sélection, le filtre actif et la position de défilement lors des mises à jour en direct (FR-007). Après T008 et T013.
- [ ] T044 [US3] Ajouter `groupByPr(actions)` dans `src/canvas/dashboard/actionModel.ts` et l'utiliser dans `ActionList.tsx` : les actions d'une même PR sont listées sous un en-tête commun, ordonnées par `startedAt` (décision v1, research.md). Ajouter un cas de test dans `actionModel.test.ts`. Après T007 et T013.

## Dépendances

- Phase 1 (T001) avant tout.
- Phase 2 bloque toutes les stories. T002 avant T003, T004 et T005. T003 avant T007. T007 avant T010, T011 et T025.
- US1 (T011–T017) dépend de la Phase 2. T013 dépend de T011 ; T015 dépend de T009.
- US2 (T018–T022) dépend de US1 (le détail s'ouvre depuis la liste). T018 et T019 dépendent de T011. T022 dépend de T018.
- US3 (T023–T026) dépend de US1 (la liste existe). T024 dépend de T008. T025 dépend de T007 et T024.
- US4 (T027–T032) dépend de T006 et de US1 : le tableau de bord doit exister avant de retirer les cartes. T028 et T029 après T027 ; T030 après T027 et T029 ; T031 après T028 ; T032 après T027.
- Phase 8 (T040–T044) : T040 après T013 et T019 ; T041 après T019 ; T042 après T018 ; T043 après T008 et T013 ; T044 après T007 et T013.
- Polish (T033–T039) après toutes les stories et la phase 8.

## Exemples de parallélisme

- Phase 2 : T003, T008 et T009 en parallèle (fichiers distincts) ; T007 suit T003 ; T010 suit T007.
- Après US1 : US2 (T018–T022) et US3 (T023–T026) peuvent avancer en parallèle, car ils touchent surtout `ActionDetail.tsx` et `ActionList.tsx` ; coordonner sur `ActionList.tsx`.
- US4 : T030 et T031 en parallèle une fois T027, T028 et T029 finis.

## Stratégie de mise en œuvre

1. **MVP** : Phases 1 à 3 (US1), plus T040 et T043 qui sont aussi US1. Le panneau montre les actions en cours, avec leurs états d'attente et la sélection préservée.
2. **Livraison incrémentale** : ajouter US2 (détail), puis US3 (historique et filtres), puis US4 (retrait des cartes). Retirer les cartes en dernier évite de perdre la visibilité pendant le développement.
3. **Validation** : Phase 7 avant revue de code.

## Synthèse

- Total : 44 tâches (39 initiales, plus 5 ajoutées en phase 8 après /speckit-analyze).
- Phase 1 (Setup) : 1. Phase 2 (Fondations) : 9. US1 : 7. US2 : 5. US3 : 4. US4 : 6. Polish : 7. Phase 8 (ajouts) : 5.
- Tests ciblés (5) : T005, T010, T017, T032, T044.
