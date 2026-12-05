# Recherche : feature 008, carte « rapport de PR »

Date : 2026-12-03. Entrée : [spec.md](./spec.md). Ce document tranche les points ouverts du cadrage. Les décisions marquées « à valider » demandent l'accord de l'utilisateur avant `/speckit-tasks`.

## R-001 : Emplacement du dossier de review

- **Décision** : `reviews/<reviewId>/` sous le dossier de données du workspace (`workspace_dir`, `src-tauri/src/workspaces.rs:127`), hors du worktree et du dépôt.
- **Justification** : rien n'entre dans l'historique git, donc pas de pollution de la PR. Le contrôle de lecture seule des reviewers (programme, point ouvert) n'est pas faussé par des fichiers de review. Le dossier survit à la suppression du worktree, ce qui permet de relire un rapport plus tard (spec, edge case « le rapport reste consultable »).
- **Alternatives rejetées** : sous-dossier du worktree (pollue `git status` et perturbe le contrôle de lecture seule) ; dossier du dépôt (risque de commit accidentel).
- **À valider** : ce choix tranche le point ouvert du programme pour 008. La feature 009 le confirme ou le modifie.

## R-002 : Enregistrement d'un nouveau type de carte

- **Décision** : ajouter `"pr-report"` à `CardType` (`src/canvas/types.ts:4`) et l'enregistrer dans `nodeTypes` (`src/canvas/Board.tsx:71`), à côté de `issues` et `pulls`. La carte n'apparaît pas dans `AddBar` : elle n'est jamais créée à la main.
- **Justification** : c'est le pattern déjà utilisé pour les modules GitHub et le panneau des agents.
- **Point d'attention** : `parseBoardNodes` rejette tout le fichier si un type est inconnu (`src/canvas/boardFile.ts:85`). Ce cas ne doit donc pas arriver : les cartes de rapport ne sont jamais sérialisées (R-003), et `CARD_TYPES` n'est pas modifié.

## R-003 : Persistance et recréation au démarrage

- **Décision** : `serializeBoard` (`src/canvas/boardFile.ts:60`) exclut les nœuds `pr-report`. Ils sont recréés par `loadWorkspaceNodes` (`src/canvas/persistence.ts:77`) à partir de `reviews/` (commande `list_review_reports`), après `parseBoardNodes`.
- **Justification** : FR-003 impose que la recréation vienne du disque et non du canvas sauvegardé. Une seule source de vérité évite les doublons et les cartes fantômes.
- **Conséquence** : `dedupeGithubModules` ne touche que `issues` et `pulls` (`boardFile.ts:119`), donc plusieurs cartes de rapport coexistent, comme l'exige la spec.
- **Fermeture par l'utilisateur** : fermer une carte écrit `dismissed: true` dans `review.json` (commande `dismiss_review_report`). Sans ce drapeau, la carte réapparaîtrait au redémarrage, ce que l'edge case de la spec interdit.

## R-004 : Mises à jour en direct

- **Décision** : la carte interroge `read_review_report` toutes les 2 s tant que l'état est `running`, puis s'arrête à `done` ou `error`. Le rythme suit le timer de rafraîchissement de `GithubListCard` (`src/canvas/github/GithubListCard.tsx`, ~ligne 120).
- **Justification** : SC-001 demande l'affichage sous 5 s. Un intervalle de 2 s tient cet objectif sans nouvelle dépendance.
- **Alternative rejetée** : surveillance du système de fichiers (`notify`). Une dépendance et des différences entre plateformes pour un gain faible.
- **Écriture atomique** : le producteur écrit `review.json` et `rapport.md` via fichier temporaire puis renommage (pattern de `write_atomic`, `src-tauri/src/hooks.rs:596`). La carte ne lit jamais un fichier à moitié écrit. Le contrat est dans [contracts/review-folder.md](./contracts/review-folder.md).

## R-005 : Rendu markdown et regroupement par sévérité

- **Décision** : le parseur de rapport est une fonction pure (`src/canvas/reports/rapportParser.ts`) qui regroupe les constats par niveau. Le rendu passe par `react-markdown`, déjà présent (`package.json:27`).
- **Justification** : aucune nouvelle dépendance. Le parseur est testable sans DOM.
- **Format minimal** : fixé dans [contracts/review-folder.md](./contracts/review-folder.md). La spec laissait ce format à 009 ou 010. 008 le fixe ici, car le rendu en a besoin. 009 et 010 devront produire ce format. **À valider.**

## R-006 : Lien carte de rapport ↔ groupe

- **Décision** : la carte n'est pas un enfant du groupe (`parentId`). Elle porte `data.review.groupId` et reste un nœud libre. Un module pur `src/canvas/reports/reportOps.ts` expose `followReportCards(nodes, groupId, delta)`, `removeReportCards(nodes, groupId)` et `createReportEdge(groupId, cardId, state)`. Lien visible (A5) : une arête React Flow (flèche) relie la sortie du groupe à la carte ; `animated` est vrai seulement quand `state === "running"`, et l'animation est coupée sous `prefers-reduced-motion`. Empilement (A5) : les cartes d'un groupe sont posées sous sa sortie, espacement vertical constant, la plus récente la plus proche. Une carte déplacée à la main garde sa position jusqu'au prochain déplacement du groupe, et n'est pas sauvegardée : après redémarrage, elle revient à la place calculée (A5, R-003).
- **Justification** : `membersOf` ne retient que les agents (`src/canvas/groups/groupOps.ts:49`), et `parseBoardNodes` n'accepte `parentId` que sur les agents (`boardFile.ts:94`). En faire un enfant obligerait à modifier ces deux règles, avec un risque de régression sur les groupes existants.
- **Correction de la spec** : la spec 002 ne définit pas de « carte de sortie ». L'hypothèse de la spec 008 a été corrigée en conséquence.
- **Points de contact** : `deleteGroup` (`groupOps.ts:151`) doit aussi retirer les cartes de rapport du groupe supprimé (edge case de la spec). Le déplacement d'un groupe doit appeler `followReportCards` depuis le handler de déplacement, à localiser dans `Board.tsx` pendant l'implémentation. La suppression d'un groupe retire ses cartes sans écrire `dismissed: true` (A6, décision « sans_dismiss »).

## R-007 : États de la review, hors `CardStatus`

- **Décision** : l'état de la review est stocké dans `data.review.state` (`running` | `done` | `error`). `CardStatus` reste à `idle`.
- **Justification** : `CardStatus` (`src/canvas/types.ts:5`) décrit l'exécution des agents (`running`, `waiting`, `error`). Le réutiliser mélangerait deux sens et pourrait déclencher la logique des agents (hooks, panneau des agents).

## R-008 : Commandes Rust

- **Décision** : nouveau module `src-tauri/src/reviews.rs` avec trois commandes : `list_review_reports(workspace_id)`, `read_review_report(workspace_id, review_id)`, `dismiss_review_report(workspace_id, review_id)`. Enregistrement dans `src-tauri/src/lib.rs` (`mod reviews;` et `generate_handler!`, lignes 5 et 30-43).
- **Validation** : `workspace_id` et `review_id` sont validés comme dans `is_valid_card_id` (`src-tauri/src/hooks.rs:94`), pour empêcher un chemin hors du dossier.
- **Marquage « interrompue »** : au démarrage, une review `running` qui n'est pas dans le registre des reviews actives du processus passe à `error` avec la raison « review interrompue ». En 008, ce registre est vide : il est alimenté par 009. Une review d'un autre workspace encore active n'est donc pas marquée à tort.
- **Dépendance** : `workspace_dir` est privé (`fn`, `workspaces.rs:127`). Il passe en `pub(crate)`.

## R-009 : Détection de l'échec d'un reviewer

- **Décision** : le producteur (009) calcule la liste `failedReviewers` (processus en erreur, ou sans `findings/<reviewer>.md`) et l'écrit dans `review.json`. La carte affiche cette liste sans la recalculer.
- **Justification** : la carte reste un lecteur simple. La règle FR-006 est appliquée à l'endroit qui connaît le processus.
- **Non résolu** : la source du code de sortie du processus (`src-tauri/src/pty.rs`, `pty_spawn` ~ ligne 60) n'est pas vérifiée. Elle relève de 009.
