# Recherche : 009 Briefs et dispatch

Toutes les références de code portent sur la branche `agents/pr-review-orchestrator-009` à partir de `origin/main` (`6e34d30`).

## 1. Canal vers l'orchestrateur

**Décision** : Swarmify écrit le message de demande (plan, puis rapport) dans le PTY de la carte orchestratrice, via `ptyWrite`.

**Pourquoi** : l'orchestrateur est un agent terminal avec des outils. Il peut écrire des fichiers dans le dossier de review. Le chat (`chat_send`, `src-tauri/src/chat.rs:114`) n'a pas d'outils et tourne dans un cwd vide (`chat.rs:105`) : il ne peut pas écrire `plan.json`.

**Alternatives rejetées** : parser la sortie du terminal (fragile, couplé au rendu ANSI) ; le chat (ci-dessus).

**Conséquence : clé PTY**. Le PTY d'une carte n'est pas identifié par son id. `AgentCard.tsx:103` construit `session = ${id}#${++launchCount.current}` et le garde dans un ref local. `terminal.sessionId` (`src/chat/commands.ts:75`) est un UUID distinct qui ne sert pas de clé PTY. Il faut donc un registre module-level `cardId → session courante` :
- `src/canvas/terminal/ptyBridge.ts` : `setCardSession(cardId, session)` et `getCardSession(cardId)`, nettoyé à la sortie du PTY.
- `AgentCard.tsx` : appelle `setCardSession` à côté de `sessionRef.current = session` (ligne 93) et l'efface dans `onPtyExit`.

Le lancement est automatique au montage (`AgentCard.tsx:189-197`), donc une carte reviewer créée par `add_reviewer` démarre sans action de l'utilisateur.

## 2. Désignation de l'orchestrateur

**Décision** (réponse utilisateur) : l'appelant fournit l'id de la carte orchestratrice à `startReviewDispatch(reviewId, orchestratorCardId)`. 009 ne gère pas la désignation. Le lien « glisser une PR sur l'orchestrateur » est en 010.

**Pourquoi** : `GroupRole` (`src/canvas/types.ts:65-73`) n'a pas de rôle orchestrateur. Ajouter un rôle ferait déborder 009 sur le périmètre de 010.

## 3. Lecture du plan

**Décision** : polling côté frontend toutes les 2 s, pendant que la review est `running` et qu'aucun plan n'a été consommé. Une commande Rust `read_review_plan` renvoie le texte brut de `plan.json`, ou `null` s'il est absent. La validation est faite en TypeScript (`src/canvas/reviews/planValidation.ts`) pour pouvoir être testée avec vitest.

**Pourquoi** : pas de watcher de fichiers. Le polling est déjà le modèle de 008 pour le rapport (`reviews` store). La validation TS permet de réutiliser les types de `planLot`.

**Phase en mémoire** : la progression (`awaiting_plan`, `dispatched`, `awaiting_findings`, `awaiting_report`) est un état en mémoire, par review. Au redémarrage, cet état est perdu. Voir la question ouverte O-1.

## 4. Pré-validation des briefs et exécution

**Décision** : le flux, dans l'ordre :
1. valider la forme du plan (version, actions, noms, plafond, `cli`, chemin du brief = `briefs/<reviewer>.md`) ;
2. vérifier en une seule commande Rust `review_files_exist` que tous les briefs existent ;
3. vérifier en TypeScript les doublons de noms dans le plan, et les doublons par rapport au plateau (`add_reviewer.resolve`) ;
4. seulement alors, appeler `planLot` puis `runLot` avec les actions.

Un échec à n'importe quelle étape refuse le plan entier (FR-002) et ne crée aucune carte.

**Pourquoi** : `planLot` est synchrone et ne sait pas lire le disque. La pré-validation asynchrone doit donc avoir lieu avant.

## 5. Action `add_reviewer` et `ChatContext`

**Décision** : `add_reviewer` est enregistrée avec `register<AddReviewerArgs, ChatContext>` dans `src/chat/commands.ts`, à côté de `create_agent` (ligne ~52). `ChatContext` (`commands.ts:11`) n'est pas étendu.

**Pourquoi** : le groupe ne vient pas de l'orchestrateur. Le dispatch l'injecte dans le lot à partir de `review.groupId` avant `planLot`. L'orchestrateur ne peut donc pas choisir le groupe. Le brief est fixé à `briefs/<reviewer>.md` (FR-006), et le contexte nécessaire (`store`, `screenCenter`) existe déjà.

**Enregistrement** : `registerCommand` lève une erreur sur un doublon (`src/chat/registry.ts:35`). Il faut passer par le wrapper idempotent `register` de `commands.ts:46-50`.

**Fichier partagé** : `commands.ts` et `boardStore.ts` sont aussi touchés par 010. Les tâches qui les modifient ne doivent pas être parallélisées.

## 6. Worktree isolé

**Décision** : depuis la carte de review (`review.json.prRef`), sans jamais écrire dans le dépôt de l'utilisateur (R-I, FR-012, SC-004) :
1. `gh pr view <number> --repo <owner>/<repo> --json headRefName,headRefOid,headRepositoryOwner,isCrossRepository` (champs vérifiés sur PR #17) ; une PR de fork échoue en `error` (hors périmètre, `Assumptions`) ;
2. cache bare géré par l'application, `workspaces/<workspaceId>/repos/<owner>/<repo>.git`, créé par un clone `.partial` puis renommé ; sérialisé par `CACHE_LOCK` ; `remote set-url` avant chaque fetch ;
3. `git -C <cache> fetch origin <headRefName>` ;
4. `git -C <cache> worktree add --detach <reviews/<id>/worktree> <headRefOid>`.

Le clone de l'utilisateur n'est jamais lu en écriture : il n'est ni fetché ni modifié. Un échec à une étape passe la review en `error` (FR-014).

**Pourquoi `--detach`** : le worktree ne crée pas de branche, donc il ne réserve pas une branche de la PR ni ne la modifie (FR-012).

**Pourquoi pas de `git worktree add` sur une branche** : évite de réserver une branche déjà prise par le dépôt de l'utilisateur.

**Réutilisation de l'helper** : le pattern `Command::new("git")` de `src-tauri/src/github.rs:92` est repris.

## 7. Fin d'un reviewer

**Décision** : un reviewer est terminé quand deux conditions sont vraies :
- le hook a écrit un signal `idle` pour l'id de la carte reviewer, avec `at >= spawnedAt` ;
- le fichier `findings/<reviewer>.md` existe.

**Pourquoi** : `run_hook` lit `SWARMIFY_CARD_ID` (`src-tauri/src/hooks.rs:29-47`) et `write_signal` écrit `<hooksDir>/<cardId>.json` (`hooks.rs:70`). Stop→idle est aux lignes `149` et `170`. Chaque reviewer a un nouvel id de carte, donc un signal ancien ne peut pas être confondu avec une fin. `read_signals(dir, since_ms)` (`hooks.rs:117`) filtre sur le temps.

Idle sans `findings/<reviewer>.md` → `error` immédiatement (FR-013, réponse utilisateur).

## 8. Écritures de `review.json`

**Décision** : dans `src-tauri/src/reviews.rs`, ajouter un verrou par review (`static` `Mutex<HashMap<String, ()>>` ou `Mutex` par id). Chaque écriture est une lecture-modification-écriture sous verrou : elle relit le record, applique le changement, préserve `dismissed`, puis appelle `persist_review`.

**Constat** : `persist_review` (`reviews.rs:168`) passe déjà par `write_atomic` (`hooks.rs`, importé ligne 10). FR-020 est donc déjà couvert. Ce qui manque, c'est le verrou : FR-018 n'est pas couvert. Il s'agit de la lacune T022-m1 et T026-m1 de 008.

**Champ ajouté** : `modifiedFiles: Vec<String>` sur `ReviewRecord` (`reviews.rs:45`), avec `#[serde(default, skip_serializing_if = "Vec::is_empty")]`. Pas de bump de `REVIEW_VERSION`. Aucun `deny_unknown_fields` n'est présent dans `reviews.rs` : un ancien lecteur ignore donc le champ.

## 9. Clore une review

**Décision** : commande Rust `close_review`. Sous verrou, elle vérifie que `state == running`, puis écrit `error` avec `errorReason = "annulée par l'utilisateur"` et `endedAt`. Elle ne crée pas de reviewers et n'écrit pas `rapport.md` (FR-021).

**Limite** : les reviewers déjà créés continuent de tourner. Le spec ne demande pas de les arrêter. Voir O-2.

## 10. Vérification lecture seule

**Décision** : commande Rust `check_review_worktree` qui exécute `git -C <worktree> status --porcelain --untracked-files=no`. Chaque ligne donne un chemin à partir de la colonne 4. Les fichiers non suivis sont ignorés (réponse utilisateur).

**Pourquoi** : `--porcelain` a un format stable. Une ligne se lit : deux caractères de statut, un espace, puis le chemin.

## Questions ouvertes

- **O-1 (redémarrage)** : tranché. Au redémarrage, `claim_startup_sweep` (`reviews.rs:112-116`) passe une review `running` en `error`, comme en 008. Pas de reprise automatique en 009.
- **O-2 (reviewers après Clore)** : tranché. « Clore » ne touche pas aux reviewers déjà lancés. Ils continuent de tourner.
- **O-3 (`session` et PTY)** : la clé `cardId → session` est nouvelle. Elle n'a pas encore été testée à l'exécution. La vérifier avec `npm run tauri dev`. Gate : T029.
- **O-4 (reviewer en échec et rapport)** : tranché. Si un reviewer échoue, la review passe en `error` et Swarmify ne demande pas de `rapport.md`.
