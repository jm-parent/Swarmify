# Tâches : Bandeau de supervision et états des cartes agent

**Input** : [spec.md](./spec.md), [plan.md](./plan.md), [data-model.md](./data-model.md), [research.md](./research.md), [contracts/hooks-and-banner.md](./contracts/hooks-and-banner.md), [quickstart.md](./quickstart.md)

**Branche** : `feature/supervision` (worktree `.worktrees\supervision`)

**Tests** : inclus. Le plan (section Testing) et le guide de validation nomment Vitest et `cargo test` pour des comportements précis. Chaque cas de test couvre un comportement introduit par cette feature.

**Organisation** : par user story (US1 à US4), dans l'ordre de priorité de la spec.

## Format : `[ID] [P?] [Story] Description`

- **[P]** : parallélisable (fichiers différents, pas de dépendance sur une tâche non terminée)
- **[Story]** : user story concernée (US1 à US4). Absent pour Setup, Foundational et Polish.

---

## Phase 1 : Setup

**Objectif** : préparer la structure et vérifier la base avant toute modification

- [ ] T001 Déclarer le module `hooks` dans `src-tauri/src/lib.rs` et créer le dossier `src/canvas/supervision/`
- [ ] T002 [P] Lancer `npm test` et `cargo test --manifest-path src-tauri/Cargo.toml` dans le worktree : la base doit être verte avant toute modification

---

## Phase 2 : Foundational (prérequis bloquants)

**Objectif** : canal hook → app, identification de la carte, état partagé. Bloque toutes les user stories.

**⚠️ CRITIQUE** : aucune story ne peut commencer avant la fin de cette phase.

- [ ] T003 Ajouter le paramètre `env: HashMap<String, String>` à `pty_spawn` dans `src-tauri/src/pty.rs` (ligne 53), appliqué par `CommandBuilder::env` pour chaque entrée (ligne 72). Mettre à jour les appelants existants.
- [ ] T004 Transmettre `env` dans `ptySpawn(id, spec, cwd, cols, rows, env)` de `src/canvas/terminal/ptyBridge.ts` (ligne 15). Le paramètre est optionnel pour que les appels existants restent valides. Dépend de T003.
- [ ] T005 [P] Ajouter `collapsed: boolean` à `CardData` dans `src/canvas/types.ts`. Défaut `false`. Les boards anciens sans ce champ sont traités comme `false` (data-model : « collapsed absent dans un board ancien : traité comme false »).
- [ ] T006 [P] Ajouter à `src/canvas/boardStore.ts` le champ transitoire `focusedCardId: string | null`, son action `setFocusedCard`, et le champ `signals: Record<cardId, { state, at }>` alimenté par le polling. `focusedCardId` ne doit jamais être persisté (data-model : « Jamais persisté »).
- [ ] T007 Implémenter dans `src-tauri/src/hooks.rs` une fonction pure qui mappe nom d'événement et `notification_type` vers `running | waiting | idle | ignoré`, selon la table de `research.md` §2. Cas à couvrir en `cargo test` : `idle_prompt` ignoré, événement inconnu ignoré, `Notification` sans `permission_prompt` ni `elicitation_dialog` ignoré, `PermissionRequest` → waiting. Dépend de T001.
- [ ] T008 Implémenter dans `src-tauri/src/hooks.rs` le point d'entrée `run_hook(event_arg)` : lire stdin, prendre `hook_event_name` (repli sur l'argument), écrire `app_data_dir/hooks/<cardId>.json` de façon atomique (fichier temporaire puis renommage) avec `{ event, state, at }`. Sans `SWARMIFY_CARD_ID`, sortir sans rien écrire. Erreur d'écriture avalée et journalisée sur stderr. Toujours code 0 (contrat §2). Dépend de T007.
- [ ] T009 Dans `src-tauri/src/main.rs` (ligne 4), si les arguments contiennent `--swarmify-hook`, appeler `hooks::run_hook` puis quitter avec le code 0 avant de créer la fenêtre. Dépend de T008.
- [ ] T010 Dans `src-tauri/src/hooks.rs`, implémenter la commande `read_card_signals` (contrat §3) : ne renvoyer que les fichiers dont `at` est postérieur au démarrage de l'app, ignorer les fichiers illisibles ou mal formés sans erreur remontée. Vider le dossier `hooks/` au démarrage. Enregistrer la commande dans `generate_handler!` de `src-tauri/src/lib.rs` (ligne 22). Tests `cargo test` : un fichier antérieur au démarrage est ignoré, et le dossier est vidé au démarrage. Dépend de T008.
- [ ] T011 [P] Créer `src/canvas/supervision/useCardSignals.ts` : polling de `read_card_signals` toutes les 1 s, qui écrit dans `signals` du store. Dépend de T006 et T010.

**Checkpoint** : le hook écrit un signal, l'app le lit, le store le reçoit. Les user stories peuvent démarrer.

---

## Phase 3 : User Story 1, bandeau de supervision (P1) 🎯 MVP

**Objectif** : bandeau en haut à droite avec les compteurs actif, arrière-plan et en attente, et détection « en attente » via les hooks (FR-001, FR-002, FR-007, FR-010).

**Test indépendant** : lancer deux agents, en passer un en arrière-plan, déclencher une demande de permission sur l'autre. Le bandeau affiche 1 arrière-plan, 1 actif et 1 en attente, et se met à jour sans rechargement (quickstart S1 et S2).

### Tests US1 (écrire d'abord, les voir échouer)

- [ ] T012 [P] [US1] Test Vitest dans `src/canvas/supervision/deriveSupervision.test.ts` : les trois groupes sont disjoints ; priorité attente > actif > arrière-plan ; un agent `idle` n'est compté nulle part ; `error` est listé sans compteur ; tri par groupe puis par titre ; un changement d'état intermédiaire (running → waiting → running en moins d'une seconde) ne laisse que le dernier état dans le résultat (edge case « plusieurs changements »).
- [ ] T013 [P] [US1] Tests `cargo test` dans `src-tauri/src/hooks.rs` pour la config : la fusion garde les entrées tierces ; l'installation est idempotente ; le retrait ne supprime que les entrées avec `--swarmify-hook` et retire les clés d'événement devenues vides ; un JSON invalide n'écrit rien ; la sauvegarde `*.swarmify-backup` est créée une fois et jamais écrasée.

### Implémentation US1

- [ ] T014 [US1] Implémenter dans `src-tauri/src/hooks.rs` l'installation et le retrait dans `~/.claude/settings.json` et `~/.codex/hooks.json`, selon les règles 1 à 5 du contrat §1 (sauvegarde, fusion, retrait, JSON invalide, idempotence). Dépend de T013.
- [ ] T015 [US1] Ajouter les commandes Tauri `install_hooks`, `uninstall_hooks` et `hooks_status` dans `src-tauri/src/hooks.rs` (contrat §1, Commandes Tauri), et les enregistrer dans `src-tauri/src/lib.rs`. Dépend de T014.
- [ ] T016 [P] [US1] Créer `src/canvas/supervision/hookConfig.ts` : fonctions qui appellent `install_hooks`, `uninstall_hooks` et `hooks_status` via `invoke`. Dépend de T015.
- [ ] T017 [US1] Implémenter `deriveSupervision(cards, focusedCardId, signals)` dans `src/canvas/supervision/deriveSupervision.ts` selon le tableau « Vue dérivée : bandeau » de `data-model.md`. Ignorer un signal dont `at` est antérieur au lancement du PTY de la carte. Ignorer un signal dont `cardId` ne correspond à aucune carte. Dépend de T012.
- [ ] T018 [US1] Passer `SWARMIFY_CARD_ID = <cardId>` dans `env` à l'appel de `ptySpawn` dans `src/canvas/cards/AgentCard.tsx` (ligne 94, seul appelant). Dépend de T004.
- [ ] T019 [US1] Dans `src/canvas/cards/AgentCard.tsx`, le terminal xterm est créé à la ligne 105 (`new Terminal(`). Relier son `focus` et son `blur` à `setFocusedCard` (T006). Dépend de T006.
- [ ] T020 [US1] Synchroniser `status` depuis les signaux dans `src/canvas/cards/AgentCard.tsx` (zone des transitions, vers les lignes 81 à 100). Règle de priorité : un signal `waiting` l'emporte sur `running` ; `UserPromptSubmit`, `PreToolUse` ou `PostToolUse` ramène à `running` ; `Stop` ramène à `idle`, même si la carte était `waiting` (data-model : transitions). Le comportement existant de `pty-exit` ne change pas. Dépend de T011 et T018.
- [ ] T021 [US1] Créer `src/canvas/supervision/SupervisionBanner.tsx` : bandeau en haut à droite du canvas, sans fermer de panneau (FR-001). Trois compteurs, zéro affiché si vide. Une entrée par carte avec son nom et le texte de son groupe. Dépend de T017 et T019.
- [ ] T022 [US1] Créer l'écran de réglages `src/settings/SettingsScreen.tsx` (il n'existe pas encore dans l'app), avec un interrupteur « Hooks de supervision » (activer ou désactiver). Ouvrir cet écran depuis un bouton de la barre de l'app (localiser le composant de barre avec `grep` avant d'écrire le bouton). L'interrupteur appelle `hookConfig.ts` et affiche le message d'erreur si l'installation échoue (FR-007 : désactivable depuis l'app). Dépend de T016.
- [ ] T023 [US1] Dans `SupervisionBanner.tsx`, afficher un lien vers les réglages quand les hooks sont désactivés (contrat §5). Dépend de T021 et T022.
- [ ] T024 [US1] Ajouter les styles du bandeau dans `src/App.css` (compteurs, lignes d'entrées). Réutiliser `.status-waiting` existant (vers la ligne 1323). Dépend de T021.

**Checkpoint** : le bandeau affiche les bons compteurs, se met à jour, et une demande de permission fait passer la carte en « en attente » (quickstart S1, S2).

---

## Phase 4 : User Story 2, aller à une carte depuis le bandeau (P1)

**Objectif** : un clic sur une entrée centre la caméra sur la carte, au zoom courant (FR-004, SC-002).

**Test indépendant** : avec dix cartes et la caméra à l'opposé de l'agent cible, cliquer sur son entrée et vérifier que la carte est au centre (quickstart S3).

### Tests US2

- [ ] T025 [P] [US2] Test Vitest dans `src/canvas/supervision/centerTarget.test.ts` : `centerTarget(node)` renvoie le centre `(x + w/2, y + h/2)` de la carte, y compris pour une carte à position négative.

### Implémentation US2

- [ ] T026 [US2] Créer `src/canvas/supervision/centerTarget.ts` avec la fonction pure `centerTarget(node)` testée en T025. Dépend de T025.
- [ ] T027 [US2] Dans `SupervisionBanner.tsx`, le clic appelle `fitView({ nodes: [{ id }], padding: FIT_PADDING_PX, duration: 300 })` via `useReactFlow`, puis donne le focus au terminal de la carte (FR-004). Remplace le centrage `setCenter` et supprime `centerTarget.ts` (T025/T026 devenus sans objet). Dépend de T021.

**Checkpoint** : un clic sur une entrée amène la carte au centre en une action (quickstart S3).

---

## Phase 5 : User Story 3, états visibles sur chaque carte (P2)

**Objectif** : chaque carte affiche son état avec texte, forme et couleur (FR-005, FR-006, SC-005).

**Test indépendant** : provoquer chacun des cinq états et vérifier que l'affichage change et reste lisible sans la couleur seule (quickstart S4, étape 1).

### Tests US3

- [ ] T028 [P] [US3] Test Vitest dans `src/canvas/supervision/cardStateView.test.ts` : cinq libellés (« Inactif », « Actif », « En cours », « En attente », « Erreur ») et une forme distincte pour chacun. « Actif » n'apparaît que si la carte a le focus et est `running`.

### Implémentation US3

- [ ] T029 [US3] Créer `src/canvas/supervision/cardStateView.ts` : fonction pure `cardStateView(status, isFocused)` qui renvoie libellé, classe de forme et classe de couleur. Dépend de T028.
- [ ] T030 [US3] Dans `src/canvas/cards/CardFrame.tsx`, afficher l'indicateur d'état à partir de `cardStateView` : texte, forme et couleur (FR-006). Dépend de T029.
- [ ] T031 [US3] Ajouter dans `src/App.css` les styles de forme pour chaque état (erreur et actif en plus de `.status-waiting`). Dépend de T030.

**Checkpoint** : les cinq états sont distinguables par au moins deux indices (SC-005).

---

## Phase 6 : User Story 4, replier une carte (P3)

**Objectif** : replier une carte pour ne garder que son en-tête, avec son état (FR-008). Le repli est persisté avec le board.

**Test indépendant** : replier une carte, recharger l'app, vérifier que la carte reste repliée avec son en-tête, puis la déplier (quickstart S4, étapes 2 à 4).

### Tests US4

- [ ] T032 [P] [US4] Tests Vitest : `setCollapsed` bascule `collapsed` dans `src/canvas/boardStore.ts` ; le board sauvegardé puis rechargé garde `collapsed` ; un board ancien sans le champ se charge avec `collapsed: false` (test dans `src/canvas/boardFile.test.ts`). Ajouter le cas FR-009 dans le même fichier : un board chargé avec `status` `running`, `active` ou `waiting` se recharge avec `idle` (comportement existant, `boardFile.ts:79`).

### Implémentation US4

- [ ] T033 [US4] Ajouter l'action `setCollapsed(cardId, value)` dans `src/canvas/boardStore.ts`. Dépend de T032.
- [ ] T034 [US4] Dans `src/canvas/boardFile.ts`, persister `collapsed` et le défaut à `false` au chargement. Vérifier que la sérialisation ne filtre pas le champ. Dépend de T005 et T032.
- [ ] T035 [US4] Dans `src/canvas/cards/AgentCard.tsx`, ajouter le bouton de repli dans l'en-tête. Une carte repliée n'affiche que l'en-tête, avec le nom et l'indicateur d'état de T030 (FR-008). Dépend de T033 et T030.
- [ ] T036 [US4] Ajouter dans `src/App.css` le style de la carte repliée. Dépend de T035.

**Checkpoint** : le repli survit au rechargement, et l'état reste visible (quickstart S4).

---

## Phase 7 : Polish et transversal

**Objectif** : validation de bout en bout, vérifications restantes de la recherche, passe front.

- [ ] T037 Lancer `npm test` (Vitest), `npm run build` (`tsc && vite build`, `package.json` ligne 8) et `cargo test --manifest-path src-tauri/Cargo.toml`. Il n'y a pas de script lint dans `package.json`. Dépend de toutes les phases précédentes.
- [x] T038 Dérouler les scénarios manuels S1 à S6 de `specs/004-supervision-status/quickstart.md`. Dépend de T037.
- [ ] T039 Vérifier le format Codex : capturer le stdin réel et la forme de `hooks.json`. Ne pas écrire dans `config.toml` (décision utilisateur, T039 : Swarmify n'y écrit rien ; la recherche indique que les hooks sont actifs par défaut depuis la v0.124). Corriger le parseur si `hook_event_name` manque, et noter le résultat dans `specs/004-supervision-status/research.md` §2 et §7. Dépend de T010.
- [x] T040 Vérifier que `swarmify.exe --swarmify-hook <Event>` n'ouvre aucune fenêtre et sort en moins de 100 ms (research §4). Dépend de T009.
- [ ] T041 Passe `impeccable` sur `SupervisionBanner.tsx`, `CardFrame.tsx`, `AgentCard.tsx` et `src/App.css`, après exécution et avant la revue de code (constitution, « Passe front »). Dépend de T024, T031 et T036.

---

## Dépendances

### Ordre entre phases

- **Setup (Phase 1)** : aucun prérequis.
- **Foundational (Phase 2)** : dépend de Setup. Bloque toutes les stories.
- **US1 (Phase 3)** : dépend de Foundational. MVP.
- **US2 (Phase 4)** : dépend de Foundational, et de T021 (bandeau) pour le clic.
- **US3 (Phase 5)** : dépend de Foundational. Indépendante de US1 et US2 sauf pour l'affichage de « Actif » (focus, T019).
- **US4 (Phase 6)** : dépend de Foundational (T005) et de l'indicateur de US3 (T030).
- **Polish (Phase 7)** : dépend des stories retenues.

### Dépendances entre tâches clés

- T003 → T004 → T018 (le `SWARMIFY_CARD_ID` n'arrive au PTY qu'une fois `env` ajouté).
- T008 → T009 et T010 → T011 → T020 (signal écrit, puis lu, puis appliqué à `status`).
- T013 → T014 → T015 → T016 → T022 (config, commandes, wrappers, réglage).
- T012 → T017 → T021 → T027 (dérivation, bandeau, clic).

### Ordre d'exécution recommandé

MVP = Setup + Foundational + US1. Après le checkpoint de US1, US2 puis US3 puis US4, un checkpoint à chaque fin de story.

---

## Exemples de parallélisme

```text
# Phase 2 :
T005 (types.ts) || T006 (boardStore.ts) || T002 (baseline)

# US1 tests :
T012 (deriveSupervision.test.ts) || T013 (hooks.rs tests)

# US1 implémentation :
T016 (hookConfig.ts) || T017 (deriveSupervision.ts) || T018 (env PTY)
```

---

## Stratégie d'implémentation

1. Setup et Foundational : le canal hook → app est testable à la main (un `echo` dans stdin puis un fichier de signal).
2. US1 : MVP. Bandeau et attente. Validation par quickstart S1 et S2.
3. US2 : clic et centrage. Validation par quickstart S3.
4. US3 puis US4 : états et repli. Validation par quickstart S4.
5. Polish : Codex, latence du hook, passe impeccable, puis revue.

---

## Notes

- Exécution uniquement par Superpowers (`subagent-driven-development` ou `executing-plans`) sur ce fichier. Ne jamais lancer `/speckit-implement`.
- Sous-agents en `claude-haiku-5.5`.
- Commits et PR sous le compte `jm-parent`.
- Aucune tâche ne modifie `~/.claude` ni `~/.codex` sans sauvegarde `*.swarmify-backup`. Les tests `cargo test` utilisent un dossier temporaire, jamais le vrai `HOME`.
- Un test manuel S5 (JSON invalide) doit être fait sur une copie de `settings.json`, jamais sur la configuration réelle.
