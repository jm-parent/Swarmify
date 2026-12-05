# Tasks : Carte « rapport de PR » (feature 008)

**Input** : [plan.md](./plan.md), [spec.md](./spec.md), [data-model.md](./data-model.md), [contracts/review-folder.md](./contracts/review-folder.md), [research.md](./research.md), [quickstart.md](./quickstart.md)

**Prérequis** : plan.md et spec.md (obligatoires). Les autres documents sont utilisés comme indiqué dans chaque tâche.

**Tests** : la spec ne demande pas de TDD. Les tests listés ci-dessous viennent de la section *Testing* et de l'arborescence de plan.md. Ce sont les seuls tests ajoutés : un cas par règle non triviale.

**Organisation** : par user story, pour que chacune soit implémentable et testable seule.

## Format : `[ID] [P?] [Story] Description`

- **[P]** : peut tourner en parallèle (fichier différent, pas de dépendance sur une tâche non finie).
- **[Story]** : US1 (lire le rapport), US2 (suivre l'avancement), US3 (sévérité et localisation).
- Chemins exacts dans chaque description.

---

## Phase 1 : Setup

**Purpose** : état de départ connu avant toute modification.

- [ ] T001 Lancer `npm test` et `cargo test --manifest-path src-tauri/Cargo.toml` sur la branche sans modification, et consigner les résultats (nombre de tests passés) avant de modifier le code
- [ ] T002 Créer le dossier `src/canvas/reports/` (`New-Item -ItemType Directory src/canvas/reports`), car l'outil `create` n'en crée pas le parent

---

## Phase 2 : Foundational (prérequis bloquants)

**Purpose** : types partagés, exclusion de la sérialisation, socle Rust. Toutes les user stories en dépendent.

**⚠️ CRITIQUE** : aucune tâche US ne commence avant la fin de cette phase.

- [ ] T003 Ajouter `"pr-report"` à `CardType` (`src/canvas/types.ts:4`) ; ajouter `review?: ReviewData` à `CardData` (`src/canvas/types.ts:51`) avec les champs de data-model.md (`reviewId`, `groupId`, `prRef`, `state`, `errorReason`, `failedReviewers`, `dismissed`, `report`). Exporter aussi les types `Severity`, `Finding`, `Level` et `ReportContent` (`kind` : `ok` | `malformed` | `missing` | `unreadable`), tels que définis dans data-model.md
- [ ] T004 Exclure les nœuds `pr-report` de `serializeBoard` dans `src/canvas/boardFile.ts:60` (filtrer avant le mapping). `CARD_TYPES` (ligne 6) n'est pas modifié. Dépend de T003
- [ ] T005 Ajouter le cas « un nœud pr-report n'est jamais sérialisé » dans `src/canvas/boardFile.test.ts`. Dépend de T004
- [ ] T006 [P] Passer `fn workspace_dir` (`src-tauri/src/workspaces.rs:127`) en `pub(crate)`
- [ ] T007 [P] Passer `fn write_atomic` (`src-tauri/src/hooks.rs:596`, actuellement privée) en `pub(crate)`, pour la réutiliser au lieu de la dupliquer (T022, T026)
- [ ] T008 Créer `src-tauri/src/reviews.rs` : struct `ReviewRecord` (serde, champs de `review.json` dans contracts/review-folder.md : `version`, `reviewId`, `groupId`, `prRef`, `state`, `startedAt`, `endedAt`, `errorReason`, `failedReviewers`, `dismissed`), enum d'état `running` | `done` | `error`, `is_valid_review_id` (même règle que `is_valid_card_id`, `src-tauri/src/hooks.rs:94`, avec `[A-Za-z0-9_-]`), `is_valid_workspace_id` (même règle), `is_valid_reviewer_name` (pour le `<reviewer>` des noms de fichiers, contrat ligne 19), et `review_dir(workspace_id, review_id)` qui valide les deux identifiants (R-008). Dépend de T006
- [ ] T009 Ajouter dans `src-tauri/src/reviews.rs` (`#[cfg(test)]`) les cas de validation : identifiant avec `..`, `/` ou `\` rejeté ; identifiant valide accepté ; `workspace_id` et nom de reviewer soumis aux mêmes règles. Dépend de T008
- [ ] T010 Ajouter `mod reviews;` dans `src-tauri/src/lib.rs` (après la ligne 7). Dépend de T008

**Checkpoint** : les types, l'exclusion de la sérialisation et le module Rust compilent. Les user stories peuvent commencer.

---

## Phase 3 : User Story 1, lire le rapport d'une review terminée (P1) 🎯 MVP

**Goal** : une review terminée sur disque apparaît au chargement comme une carte en sortie de son groupe, avec le contenu de `rapport.md`. La carte suit le groupe. Si le rapport manque, un message explicite s'affiche.

**Independent Test** : écrire à la main un `review.json` (`state: done`, `groupId` d'un groupe reviewers existant) et un `rapport.md` dans `reviews/<reviewId>/`, relancer Swarmify, et vérifier que la carte apparaît en sortie du groupe avec le rapport. Déplacer le groupe : la carte suit.

### Implémentation US1

- [ ] T011 [P] [US1] Créer `src/canvas/reports/reportOps.ts` : `createReportCard(group, review, report)` (nœud `pr-report` placé à droite du groupe, `data.review.groupId` renseigné, jamais `parentId`), `followReportCards(nodes, groupId, delta)` (ne déplace que les cartes dont `data.review.groupId` vaut `groupId`), `removeReportCards(nodes, groupId)`, `createReportEdge(groupId, cardId, state)` (flèche React Flow entre la sortie du groupe et la carte, `animated` seulement si `state === "running"`), et la position d'empilement (sous la sortie, espacement vertical de 12 px, la plus récente la plus proche). `createReportEdge` reçoit aussi `reducedMotion: boolean` : si vrai, `animated` reste faux quel que soit l'état (FR-002). Fonctions pures. Dépend de T003 (R-006)
- [ ] T012 [US1] Créer `src/canvas/reports/reportOps.test.ts` : `followReportCards` ne bouge que les cartes du groupe ciblé ; `createReportEdge` n'est animée que pour `running`, et jamais si `reducedMotion` est vrai ; l'empilement place la plus récente la plus proche. Le cas de suppression est couvert par T021, pas ici. Dépend de T011
- [ ] T013 [P] [US1] Créer `src/canvas/reports/PrReportCard.tsx` : en-tête (référence `prRef` et état), corps en `react-markdown` (déjà utilisé par `src/canvas/cards/NoteCard.tsx`) dans un conteneur à défilement vertical, et message « rapport introuvable » avec le chemin attendu si `report.kind === "missing"`, et message « rapport illisible » avec la raison si `report.kind === "unreadable"`. Lecture seule (FR-009). Dépend de T003
- [ ] T014 [US1] Enregistrer `"pr-report": PrReportCard` dans `nodeTypes` de `src/canvas/Board.tsx:71`. Dépend de T013
- [ ] T015 [P] [US1] Ajouter dans `src-tauri/src/reviews.rs` la commande `list_review_reports(workspace_id)` : parcourt `reviews/`, renvoie les fiches valides dont `dismissed` vaut `false` et dont `version` vaut `1` et `state` vaut `running`, `done` ou `error` (les autres sont ignorées sans erreur, contract). Dépend de T008
- [ ] T016 [US1] Ajouter dans `src-tauri/src/reviews.rs` la commande `read_review_report(workspace_id, review_id)` : renvoie la fiche et le texte de `rapport.md`, ou son absence, ou la raison de son illisibilité (`unreadable`, data-model.md). Lecture seule. Dépend de T015
- [ ] T017 [US1] Enregistrer `list_review_reports` et `read_review_report` dans `generate_handler!` (`src-tauri/src/lib.rs`, lignes 30 à 43). Dépend de T016 et T010
- [ ] T018 [US1] Dans `src/canvas/persistence.ts`, `loadWorkspaceNodes` (ligne 77) : après `parseBoardNodes` (ligne 82), appeler `list_review_reports`, puis pour chaque review dont `groupId` existe sur le canvas, créer la carte avec `createReportCard` et son arête avec `createReportEdge`. Ne jamais lire la carte depuis `board.json`. Découverte en direct (FR-003) : tant que le canvas est ouvert, rappeler `list_review_reports` toutes les 2 s (même rythme que `src/canvas/github/GithubListCard.tsx:120`) et créer les cartes des reviews `running` absentes du canvas, avec la même règle de `groupId`. Dépend de T011, T015 et T017
- [ ] T019 [US1] Dans `src/canvas/Board.tsx` (lignes 362 à 366), faire suivre les cartes de rapport quand un groupe bouge : mémoriser la position à `onNodeDragStart`, calculer le delta, appeler `followReportCards` depuis `onNodeDrag` ou `onNodeDragStop`. Dépend de T014 et T011
- [ ] T020 [US1] Dans `src/canvas/groups/groupOps.ts` (`deleteGroup`, ligne 151), appeler `removeReportCards` pour retirer les cartes du groupe supprimé, et retirer leurs arêtes. Couvre les trois appels de `src/canvas/boardStore.ts` (lignes 299, 308, 418) sans les modifier. Dépend de T011
- [ ] T021 [US1] Ajouter dans `src/canvas/groups/groupOps.test.ts` le cas « supprimer le groupe retire ses cartes de rapport et garde les autres », et vérifie que `dismissed` reste `false` sur ces reviews. Dépend de T020

**Checkpoint** : une review `done` sur disque s'affiche en sortie de son groupe, suit le groupe et disparaît avec lui. US1 est livrable seule (MVP).

---

## Phase 4 : User Story 2, suivre l'avancement (P2)

**Goal** : la carte indique « review en cours » et se met à jour toute seule. Elle passe à « terminée avec erreur » avec la liste des reviewers en échec. Une review interrompue au redémarrage passe à « terminée avec erreur ». Fermer la carte la rend définitivement invisible.

**Independent Test** : créer une review `running`, vérifier l'affichage « en cours » sans rapport. Passer `review.json` à `done` à la main, vérifier la mise à jour en moins de 5 s. Relancer Swarmify avec une review `running` absente du registre : elle passe à `error` avec « review interrompue ».

### Implémentation US2

- [ ] T022 [US2] Dans `src-tauri/src/reviews.rs`, ajouter `reconcile_interrupted(record, active_ids)` : une review `running` absente de `active_review_ids()` passe à `error` avec `errorReason: "review interrompue"` et `endedAt`, écrit de façon atomique (R-008). `active_review_ids()` renvoie un ensemble vide en 008 et sera alimenté par 009. Brancher cette réconciliation dans `list_review_reports` (T015). Dépend de T015 et T016
- [ ] T023 [US2] Dans `src-tauri/src/reviews.rs` (`#[cfg(test)]`) : `reconcile_interrupted` marque `running` → `error` ; une review active reste `running` ; une review `done` ou `error` n'est jamais modifiée ; `list_review_reports` exclut `dismissed: true`. Dépend de T022
- [ ] T024 [US2] Dans `src/canvas/reports/PrReportCard.tsx`, état `running` : afficher « review en cours », interroger `read_review_report` toutes les 2 s (même rythme que `src/canvas/github/GithubListCard.tsx:120`), arrêter l'interrogation à `done` ou `error` et au démontage du composant. Si une lecture échoue, garder l'état précédent et réessayer au tick suivant (contrat, section « Écriture atomique »). Lire `prefers-reduced-motion` (`matchMedia`) et le passer à `createReportEdge` (T011). Mettre à jour `animated` de l'arête liée avec le même état, via une action `setReportEdgeState(cardId, state)` dans `src/canvas/boardStore.ts` appelée depuis `PrReportCard.tsx`. Dépend de T011, T013 et T016
- [ ] T025 [US2] Dans `src/canvas/reports/PrReportCard.tsx`, état `error` : titre « terminée avec erreur », raison (`errorReason`) et liste `failedReviewers` (nom et raison), rapport partiel affiché s'il existe. Dépend de T024
- [ ] T026 [US2] Dans `src-tauri/src/reviews.rs`, ajouter la commande `dismiss_review_report(workspace_id, review_id)` : passe `dismissed` à `true` dans `review.json` via `write_atomic` (T007). Ne modifie aucun autre champ. Dépend de T007 et T022
- [x] T027 [US2] Enregistrer `dismiss_review_report` dans `generate_handler!` (`src-tauri/src/lib.rs`). Dépend de T026 et T017
- [ ] T028 [US2] Dans `src/canvas/boardStore.ts`, `onNodesChange` (ligne 179) : quand un nœud `pr-report` est retiré par l'utilisateur, appeler `dismiss_review_report` (FR-011, edge case « fermer pendant la review »), et retirer son arête. Dépend de T027 et T018

**Checkpoint** : les trois états (en cours, terminée, terminée avec erreur) s'affichent et se mettent à jour. Une carte fermée ne revient pas au redémarrage.

---

## Phase 5 : User Story 3, comprendre un rapport en un coup d'œil (P3)

**Goal** : les constats sont regroupés par sévérité (critique → suggestion), la référence `chemin:ligne` est visible, et un rapport mal formé s'affiche brut avec un avertissement.

**Independent Test** : passer à la carte un rapport avec des constats de plusieurs niveaux et une référence `chemin:ligne`, puis vérifier l'ordre et la référence. Passer un rapport avec le niveau `## bloquant` : l'affichage brut et l'avertissement apparaissent.

### Implémentation US3

- [x] T029 [P] [US3] Créer `src/canvas/reports/rapportParser.ts` : fonction pure `parseRapport(text): ReportContent`. Niveaux `##` parmi les quatre (critique, majeur, mineur, suggestion), comparés sans tenir compte de la casse, rangés dans cet ordre. Le titre `#` est renvoyé à part comme en-tête. Un niveau sans constat est omis du résultat. Puces `- ` ; si la puce commence par `` `chemin:ligne` — ``, extraire la référence. Un `##` hors niveaux renvoie `{ kind: "malformed", raw }`. Dépend de T003
- [x] T030 [US3] Créer `src/canvas/reports/rapportParser.test.ts` : ordre des niveaux ; extraction de `chemin:ligne` ; niveau sans constat omis ; casse ignorée sur les titres de niveau ; titre `#` en en-tête ; niveau inconnu donne `malformed` ; fichier vide donne `malformed` avec `raw` vide (edge case de la spec). Dépend de T029
- [x] T031 [US3] Dans `src/canvas/reports/PrReportCard.tsx`, remplacer le rendu brut par `parseRapport` : sections par sévérité avec référence visible, et bandeau d'avertissement avec contenu brut si `kind === "malformed"` (FR-010). Dépend de T029 et T025

**Checkpoint** : un rapport de 100 constats reste lisible et défilable (SC-003).

---

## Phase N : Polish & transversal

**Purpose** : vérifications finales, passe front et documentation.

- [x] T032 [P] Passe `impeccable` sur `src/canvas/reports/PrReportCard.tsx` après l'exécution et avant la revue de code (constitution, feature UI). Dépend de T031
- [x] T033 [P] Mettre à jour le statut de la feature 008 dans `docs/programs/pr-review.md`. Dépend de T031
- [x] T034 Lancer `npm run build` (inclut `tsc`), `npm test`, et `cargo test --manifest-path src-tauri/Cargo.toml`. `package.json` ne définit pas de script lint. Dépend de T031 et T027
- [ ] T035 Exécuter à la main les six scénarios de `specs/008-pr-report-card/quickstart.md`. Dépend de T034

---

## Dépendances

### Ordre des phases

- **Setup (Phase 1)** : aucune dépendance.
- **Foundational (Phase 2)** : dépend de Setup. Bloque toutes les user stories.
- **US1 (Phase 3)** : dépend de Foundational. C'est le MVP.
- **US2 (Phase 4)** : dépend de US1 (la carte, le read et le list existent). Les tâches T022 à T023 (Rust) et T024 à T025 (React) peuvent avancer séparément.
- **US3 (Phase 5)** : dépend de US1 (T013 réutilise la carte). Le parseur (T029 à T030) est indépendant de US2. T031 dépend en revanche de T025 (US2), pour afficher les erreurs de reviewers.
- **Polish (Phase N)** : dépend de toutes les user stories.

### Dépendances entre tâches clés

- T003 bloque T011, T013, T029. C'est le point de passage des deux pistes.
- T008 bloque T015 et T022. Côté Rust, T006 bloque T008.
- T017 (enregistrement des commandes) dépend de T016 ; T018 (chargement) dépend de T017.
- T027 (enregistrement de dismiss) dépend de T026 ; T028 (fermeture dans le canvas) dépend de T027.

### Story dependencies

- US1 : indépendante après Foundational.
- US2 : utilise la carte et la commande de lecture de US1.
- US3 : enrichit l'affichage de US1. Le parseur (T029, T030) est autonome ; T031 dépend de T025 (US2).

---

## Parallélisme

### Deux pistes indépendantes

Après T003 et T006, deux pistes avancent en même temps, car elles ne partagent aucun fichier.

| Piste React (`src/canvas/`) | Piste Rust (`src-tauri/src/`) |
|---|---|
| T011 reportOps.ts | T007 write_atomic pub(crate) |
| T013 PrReportCard.tsx | T008 reviews.rs (structures, validation) |
| T014 Board.tsx nodeTypes | T009 tests de validation |
| T018 persistence.ts (attend T017) | T015 list_review_reports |
| T024 polling | T016 read_review_report |
| T029 rapportParser.ts | T022 reconcile_interrupted |

Les points de jonction sont T017 (enregistrement des commandes, Rust) avant T018 (chargement TS), et T027 avant T028.

### Parallélisme par phase

- **Setup** : T001 et T002 sont séquentielles (T002 crée le dossier, T001 ne modifie rien).
- **Foundational** : T006 et T007 sont `[P]` (fichiers différents). T003 → T004 → T005 est une chaîne. T008 → T009 et T008 → T010 partagent `reviews.rs` ou `lib.rs`.
- **US1** : T011 et T013 sont `[P]`, puis T015 est `[P]` (`reviews.rs`, sans lien avec TS). T019 et T014 touchent `Board.tsx` : séquentiels. T020 et T018 peuvent être menés en parallèle (`groupOps.ts` contre `persistence.ts`).
- **US2** : T022 et T026 touchent `reviews.rs` : séquentiels. T024 et T025 touchent `PrReportCard.tsx` : séquentiels.
- **US3** : T029 est `[P]` (nouveau fichier, sans dépendance sur US2).
- **Polish** : T032 et T033 sont `[P]`.

### Exemple parallèle, US1

```text
# Une fois T003 et T008 terminées, lancer en parallèle :
T011 Créer reportOps.ts                       (src/canvas/reports/reportOps.ts)
T013 Créer PrReportCard.tsx                   (src/canvas/reports/PrReportCard.tsx)
T015 Commande list_review_reports             (src-tauri/src/reviews.rs)
```

---

## Stratégie de mise en œuvre

### MVP d'abord (US1 seule)

1. Phase 1 : Setup
2. Phase 2 : Foundational (bloquant)
3. Phase 3 : US1
4. **STOP et VALIDER** : scénarios 1 et 2 de quickstart.md
5. Livrer si prêt

### Livraison incrémentale

1. Setup + Foundational → fondations prêtes
2. US1 → test indépendant → MVP
3. US2 → test indépendant → suivi en direct et fermeture
4. US3 → test indépendant → regroupement par sévérité
5. Polish → impeccable, documentation, scénarios complets

---

## Notes

- `[P]` : fichiers différents, pas de dépendance sur une tâche non finie.
- `[Story]` relie chaque tâche à sa user story pour la traçabilité.
- Le producteur des fichiers (écriture de `review.json` et `rapport.md`) est hors de 008. Il relève de 009 et 010. Pour tester en 008, écrire ces fichiers à la main, selon quickstart.md.
- Éviter les conflits sur `Board.tsx`, `reviews.rs` et `PrReportCard.tsx` : ces fichiers sont modifiés par plusieurs tâches, donc séquentiels.
- Exécution selon la constitution : `superpowers:subagent-driven-development` ou `superpowers:executing-plans` sur ce fichier. Pas de `/speckit-implement`.

---

## Résumé du format

- Nombre de tâches : 35 (T001 à T035)
- Par user story : US1 = 11 (T011 à T021), US2 = 7 (T022 à T028), US3 = 3 (T029 à T031)
- Setup = 2, Foundational = 8 (T003 à T010), Polish = 4 (T032 à T035)
- Tâches `[P]` : T006, T007, T011, T013, T015, T029, T032, T033
- Tous les items suivent le format `- [ ] Txxx [P?] [US?] Description avec chemin`
