# Research : 011 Publication des commentaires GitHub

Décisions prises avant la conception. Chaque décision répond à une règle de [spec.md](./spec.md).

## R1 — Endpoint du commentaire inline

**Décision** : `POST repos/{owner}/{repo}/pulls/{number}/comments` avec le corps `{ "body", "commit_id", "path", "line", "side": "RIGHT" }`.

**Pourquoi** : c'est l'endpoint de création de commentaire de revue sur une ligne du diff. `commit_id` ancre le commentaire sur le commit relu (FR-008). `side: "RIGHT"` désigne le côté « nouveau » du diff, qui est celui des numéros de ligne du fichier courant (Hypothèse de la spec).

**Alternatives écartées** : `pulls/{number}/reviews` avec un tableau `comments` : crée une review GitHub, donc un acte de review globale, hors périmètre (FR-014).

## R2 — Commentaire général (hors diff)

**Décision** : `POST repos/{owner}/{repo}/issues/{number}/comments` avec `{ "body" }`. Le fichier et la ligne sont écrits en tête du corps.

**Pourquoi** : c'est le commentaire de conversation de la PR, qui accepte n'importe quel texte (FR-003, clarification Q1).

## R3 — Transmission du corps à `gh`

**Décision** : le corps JSON est passé sur stdin : `gh api --method POST <endpoint> --input -`.

**Pourquoi** : un corps Markdown multiligne avec guillemets et accents passé en argument est fragile sous Windows. Le flux stdin évite l'échappement.

**Conséquence** : `run_gh` (`src-tauri/src/github.rs:109`) ferme stdin (`Stdio::null()`, ligne 112). Un helper `run_gh_stdin(args, body)` est ajouté à côté, sans toucher au comportement de `run_gh`.

**Lien** : la réponse JSON contient `html_url`, qui sert de lien vers le commentaire (FR-017).

## R4 — Vérifier qu'une ligne est dans le diff

**Décision** : analyser `pr.diff` côté Rust, à partir du fichier déjà écrit au démarrage de la review (`write_pr_context`, `src-tauri/src/review_dispatch.rs`). Aucun appel réseau.

**Règle** : pour chaque fichier, collecter les numéros de ligne du côté nouveau : les lignes de contexte (espace) et les lignes ajoutées (`+`) avancent le compteur, les lignes supprimées (`-`) ne l'avancent pas. Le compteur part du `+c` de `@@ -a,b +c,d @@`. Une proposition est inline si son `path` et sa `line` figurent dans cet ensemble. Sinon, elle devient un commentaire général (R2).

**Cas limites** :
- fichier supprimé (`+++ /dev/null`) : aucune ligne du côté nouveau, donc toute proposition sur ce fichier est générale ;
- chemin entre guillemets dans l'en-tête (`diff --git "a/..."`) : non reconnu, la proposition devient générale. Pas de tentative de décodage des échappements en v1.

**Pourquoi Rust et pas TypeScript** : la publication et la validation partagent le même `pr.diff`, et la validation doit être identique au moment du clic. Rust a aussi les tests unitaires déjà en place pour `review_dispatch.rs`.

## R5 — Commit relu

**Décision** : ajouter `reviewedCommit` (`Option<String>`, `#[serde(default)]`) à `ReviewRecord` (`src-tauri/src/reviews.rs`, ligne 46). `prepare_review_worktree` l'écrit sous `ReviewLocks`, juste après avoir obtenu `head.oid`.

**Pourquoi** : `create_review` (`src-tauri/src/reviews.rs:327`) crée le record avant `prepare_review_worktree` (`src/canvas/reviews/reviewDispatch.ts:431`), donc le record existe au moment où le commit est connu. Le record reste la seule source de vérité de la review.

**Alternative écartée** : `git rev-parse HEAD` dans le worktree. Ça marche, mais crée deux sources de vérité (record et worktree) pour la même information.

## R6 — Où stocker les états de publication

**Décision** : un fichier `reviews/<reviewId>/publications.json` écrit par Swarmify uniquement, sous le verrou `ReviewLocks` de la review, en écriture atomique (`write_atomic`, `src-tauri/src/hooks.rs:623`).

**Pourquoi** :
- FR-019 exige que les états survivent au redémarrage. Le board est sauvegardé à part (`src/canvas/persistence.ts`) : un état de publication n'a rien à y faire.
- `commentaires.json` appartient à l'orchestrateur et ne doit pas être modifié par Swarmify.
- `review.json` est réécrit à plusieurs étapes du cycle de vie. Y mêler les publications augmente les écritures concurrentes.

## R7 — Double clic et redémarrage

**Décision** : la commande de publication prend le verrou de la review, relit `publications.json`, puis :
1. si l'état est `en cours` ou `publiée`, elle renvoie l'état courant sans appeler GitHub (FR-010, FR-012) ;
2. sinon, elle écrit `en cours` **avant** l'appel `gh`, puis écrit le résultat (`publiée` avec `link`, ou `échec` avec `reason`).

Au chargement, un état `en cours` devient `échec` avec la raison « interrompue » (edge case de la spec), seulement s'il n'est pas en vol dans ce processus. Les publications en vol sont suivies en mémoire (clé `reviewId` + `id`) : inscrites sous le verrou au passage à `en cours`, retirées après l'écriture de l'état final, vidées au redémarrage. Ainsi, une carte remontée pendant un appel gh ne voit jamais une fausse interruption (H1). Cette normalisation est persistée. Une proposition `échec` ne se republie qu'après clic sur « Réessayer ».

**Risque résiduel (question O-1)** : si Swarmify s'arrête après que GitHub a accepté le commentaire mais avant l'écriture de `publiée`, la proposition devient `échec` « interrompue ». Un « Réessayer » créerait un doublon. Deux options :
- A : accepter le risque et l'écrire dans le guide de l'utilisateur ;
- B : avant un « Réessayer » sur une proposition interrompue, lister les commentaires de la PR (`GET repos/{owner}/{repo}/pulls/{number}/comments`) et chercher un commentaire du compte actif, même `path`, même `line`, même `body`. S'il existe, le marquer `publiée`.

**Décision (utilisateur, option A)** : risque accepté et documenté dans le guide (`quickstart.md`, étape 4). Pas de recherche de doublon. Une publication interrompue ne se republie qu'après clic sur « Réessayer ».

## R8 — Contrôles de la PR avant publication

**Décision** : un seul appel `gh pr view <n> --repo <r> --json state,headRefOid,isCrossRepository` avant toute publication.

- `state` différent de `OPEN` : refus, avec message explicite, sans POST (FR-013).
- `isCrossRepository` vrai : refus, message cohérent avec 009 (FR-016).
- `headRefOid` différent du `reviewedCommit` : avertissement affiché sur la carte, publication maintenue sur le commit relu (FR-015). L'avertissement est calculé par une commande de lecture distincte (`check_review_target`), pour que l'affichage ne dépende pas d'une publication.

## R9 — Compte de publication

**Décision** : aucun identifiant géré par Swarmify. `gh` utilise son compte actif. Ce poste a `jm-parent` actif (vérifié avec `gh auth status`, scope `repo`), et les autres comptes connectés ne sont pas utilisés.

**Conséquence** : si le compte actif ne peut pas écrire sur le dépôt, GitHub refuse, et le refus est affiché (FR-009, FR-011).

## R10 — Limite de taille

**Décision** : refuser un corps vide (après `trim`) ou dépassant 65 536 caractères, avant tout appel. La documentation GitHub indique 65 536 caractères par commentaire. Des retours d'utilisateurs suggèrent que GitHub peut mesurer la requête compressée : la valeur est donc indicative. Garde en amont uniquement : si GitHub refuse, le refus est affiché (FR-011) et la proposition passe à `échec`.

## R11 — Validation de `commentaires.json`

**Décision** : validation entrée par entrée, en Rust, dans `review_comments.rs`.
- Fichier absent : zéro proposition, sans erreur (FR-001).
- JSON illisible : zéro proposition et une raison lisible sur la carte. Le rapport local reste affiché (edge case).
- Entrée invalide : rejetée seule, avec sa raison (FR-004). Les autres restent utilisables.

Règles par entrée : `reviewer` présent dans `plan.json` de la review ; `path` relatif, sans `..`, non absolu (même règle que `review_files_exist` dans `review_dispatch.rs`) ; `line` entier positif ; `body` non vide.

## Questions ouvertes

- **O-1** : résolu. Risque de doublon après interruption accepté et documenté (option A, R7).
- **Décisions de l'utilisateur** : publication seulement quand la review est `done` ; pas de plafond sur `pr.diff` en v1 (R4).
- **O-2** : numéro de la feature. La feuille de route (`docs/programs/pr-review.md`, ligne 51) fixe 011, alors que la numérotation séquentielle donnerait 010, qui n'existe pas. Le dossier reste `011` en attendant la réponse.
- **O-3** : contexte des reviewers. Le contexte est actuellement de 936K, alors que l'utilisateur a demandé 100k. Hors périmètre de cette feature, à traiter séparément.
