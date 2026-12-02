# Tasks: Barre de chat IA

**Input**: Documents de conception dans `specs/003-chat-bar/`

**Prerequisites**: [plan.md](./plan.md) (requis), [spec.md](./spec.md) (requis), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Les tests ne sont ajoutés que pour le comportement introduit ici, et seulement là où un bug passerait inaperçu (règle du repo). Pas de TDD imposé par la spec.

**Organisation** : par user story, pour une implémentation et une validation indépendantes.

## Format : `[ID] [P?] [Story] Description`

- **[P]** : parallélisable (fichiers différents, pas de dépendance non terminée)
- **[Story]** : US1 à US4, selon la spec
- Chemins exacts dans chaque description

## Conventions

- Front : `src/chat/` (nouveau), `src/canvas/` (existant, modifié à la marge)
- Backend : `src-tauri/src/`
- Les tâches qui touchent le board ou la persistance attendent la fusion de `feature/workspaces` (T001).

---

## Phase 1 : Préalables et spikes (Setup)

**Purpose** : lever les points bloquants du plan avant d'écrire du code qui en dépend.

**⚠️ Quota** : T002, T003 et T045 appellent Copilot et consomment le forfait. Accord utilisateur requis avant de les lancer.

- [ ] T001 Intégrer la branche `feature/workspaces` (commits jusqu'à `f40a08f`) dans `agents/chat-bar-feature-v1-implementation`, par fusion ou rebase. Store par workspace et table `workspaces` sont des prérequis (research R9). Bloque T013, T017, T023.
- [ ] T002 [P] Spike S1 : trouver la forme « zéro outil » de `--available-tools` / `--excluded-tools` avec une demande de test, et vérifier qu'aucune action n'est exécutée. Consigner le résultat dans `specs/003-chat-bar/contracts/tauri-commands.md`. **Quota.**
- [ ] T003 [P] Spike S2 : capturer une sortie réelle de `copilot -p … --output-format json`, identifier l'événement qui porte le texte final et les erreurs. Consigner le mapping dans `specs/003-chat-bar/contracts/tauri-commands.md` (`chat-result`). **Quota.**
- [ ] T004 [P] Spike S4 : compiler `whisper-rs` sur ce poste (CMake, LLVM, `LIBCLANG_PATH`), transcrire 10 s de français, mesurer le temps (SC-004 : moins de 3 s). Trancher `ggml-base` ou `ggml-small`. Consigner dans `specs/003-chat-bar/research.md` (R4).
- [ ] T005 [P] Spike S5 : vérifier que Windows n'intercepte pas Ctrl+Espace (changement de langue de saisie). Consigner dans `specs/003-chat-bar/research.md` (R7). Si interception, le micro reste le seul déclencheur et la spec doit le dire.
- [ ] T006 Ajouter `whisper-rs`, `cpal`, `rubato`, `reqwest` (téléchargement du modèle) et `sha2` (empreinte) à `src-tauri/Cargo.toml`, versions figées d'après T004, puis `cargo check --locked --manifest-path src-tauri/Cargo.toml`. Dépend de T004.

**Checkpoint** : spikes consignés, dépendances natives compilent, workspaces disponibles.

---

## Phase 2 : Fondations (Blocking Prerequisites)

**Purpose** : briques partagées par toutes les user stories. Rien d'utilisateur ici.

**⚠️ CRITIQUE** : aucune story ne démarre avant la fin de cette phase.

- [ ] T007 [P] Créer `src/chat/registry.ts` : types `ArgSpec`, `CommandDefinition`, `Target`, `ActionResult` et fonctions `registerCommand` et `getCommand`. Contrainte data-model : « Unique, `snake_case` » pour `name`, et « Une phrase, en français » pour `description`.
- [ ] T008 [P] Créer `src/chat/parseReply.ts` : extraire le dernier objet JSON du texte final, valider `reply` (chaîne) et `actions` (tableau, éventuellement vide). Erreur `parse_error` sinon, sans action (FR-004). Test dans `src/chat/parseReply.test.ts` : texte sans JSON, JSON dans du texte, liste vide.
- [ ] T009 [P] Créer `src/chat/copilotPrompt.ts` : type `BoardSnapshot` (`agents`, `cards`, `groups`, noms et identifiants seulement) et assemblage du prompt (message, snapshot, format de réponse). Contrainte data-model : « Aucun contenu de carte, aucune sortie de terminal, aucun chemin de dossier ». Le prompt demande de préciser si un nom désigne plusieurs cibles, sans en choisir une (FR-025). Test dans `src/chat/copilotPrompt.test.ts` : le prompt ne contient jamais le corps d'une note (SC-009).
- [ ] T010 Créer `src/chat/executor.ts` : valider le lot contre le registre (nom inconnu ou champ inconnu rejette le lot entier), porter la confirmation (si une cible est retournée, le lot passe en `awaiting_confirmation` et rien n'est exécuté), exécuter dans l'ordre, arrêter au premier `failed` ou `target_missing` en marquant les suivantes `not_run`. Une cible au nom ambigu (plusieurs candidats) rejette le lot et liste les candidats (FR-025). Règles : `contracts/action-registry.md`, sections « Forme », « Confirmation » et « Ordre et arrêt ». Dépend de T007. Test dans `src/chat/executor.test.ts`.
- [ ] T011 [P] Créer `src/chat/chatBridge.ts` : `chatSend`, `chatCancel`, `loadChat`, `saveChat`, et écoute de l'événement `chat-result` avec son type de payload (`contracts/tauri-commands.md`).
- [ ] T012 Créer `src-tauri/src/chat.rs` : résoudre `copilot.exe` via `where.exe`, refuser un shim `.cmd` (`copilot_is_shim`), lancer avec `-p`, `--output-format json`, `--no-ask-user` et la forme validée par T002, dossier de travail `app_data/chat-sandbox/`, délai fixé d'après T045 (sinon provisoire, à figer), état des processus par `request_id`, `chat_send` et `chat_cancel`, événement `chat-result`. Dépend de T002 et T003. Tests cargo : mapping des erreurs et refus du shim.
- [ ] T013 [P] Modifier `src-tauri/src/persistence.rs` : table `workspace_chat` (`workspace_id TEXT PRIMARY KEY`, `data TEXT NOT NULL`, `updated_at INTEGER NOT NULL`), commandes `load_chat` et `save_chat` sur le modèle de `load_board` et `save_board`. Test d'aller-retour par workspace. Suppression du workspace : la transaction `delete_workspace` supprime aussi `workspace_chat` (clarification 2026-11-27). Dépend de T001.
- [ ] T014 Modifier `src-tauri/src/lib.rs` : état `ChatState`, enregistrer `chat_send`, `chat_cancel`, `load_chat`, `save_chat` dans `generate_handler!`. Dépend de T012 et T013.
- [ ] T015 Modifier `src-tauri/capabilities/default.json` : ajouter `allow-chat-send`, `allow-chat-cancel`, `allow-load-chat`, `allow-save-chat`. Régénérer les permissions au build (`src-tauri/permissions/autogenerated/`). Dépend de T014.

**Checkpoint** : fondations compilées et testées. Les stories peuvent démarrer.

---

## Phase 3 : User Story 1 - Demander une action par écrit (Priority: P1) 🎯 MVP

**Goal** : écrire une demande dans la barre, obtenir une action exécutée sur le board du workspace actif, et voir le résultat dans le fil.

**Independent Test** : sur un workspace ouvert, taper « crée un agent Claude » puis Entrée. Une carte agent apparaît, démarre dans le dossier du workspace, et le fil affiche le résultat (spec, scénario 1).

### Implémentation de US1

- [ ] T016 [US1] Créer `src/chat/chatStore.ts` : `createChatStore(workspaceId)` avec fil, requête en cours et persistance (`loadChat` et `saveChat` de `chatBridge.ts`). Contraintes data-model : « Non vide, borné à 4000 caractères pour l'affichage » pour `text` ; « au plus 200 messages par workspace, les plus anciens sont supprimés à l'écriture ». Pendant `pending`, l'envoi est désactivé (FR-016). Dépend de T001, T011, T013.
- [ ] T017 [US1] Compléter `src/chat/chatStore.ts` avec le flux d'envoi : refuser une demande vide après `trim()` (FR-002), capturer `workspaceId` à l'envoi (FR-003), appeler `chatSend`, puis à `chat-result` enchaîner `parseReply`, `executor` et les résultats dans le fil. Une réponse reçue après annulation est ignorée (FR-017). Traduit `chat-result.error` en messages lisibles : `not_logged_in`, `quota`, `timeout`, `unavailable` (FR-018). Dépend de T008, T009, T010, T016.
- [ ] T018 [US1] Créer `src/chat/commands/createAgent.ts` : `create_agent` avec `provider` (enum `claude`, `codex`, `copilot`, `shell`) et `name` optionnel. Crée la carte agent au centre de la vue courante (même calcul que `Board.tsx:149`) et utilise le dossier du workspace de `ctx` comme `cwd`. Si `group` est donné, appelle `addAgentToGroup` de `src/canvas/groups/groupOps.ts` après création (FR-027). Dépend de T007 et T001.
- [ ] T019 [US1] Créer `src/chat/commands/index.ts` : liste d'enregistrement qui ne contient que `create_agent` au départ. Groupes enregistrés par T046. Dépend de T018.
- [ ] T020 [US1] Créer `src/chat/ChatBar.tsx` : pilule en bas, placeholder « @ pour cibler… » (spec, FR-001), Entrée envoie, bouton Annuler visible pendant l'attente (FR-016). Dépend de T017.
- [ ] T021 [US1] Créer `src/chat/ChatThread.tsx` : messages `user`, `assistant` et `system`, et une ligne par `ActionResult` (`done`, `failed`, `not_run`, `target_missing`). Dépend de T016.
- [ ] T022 [US1] Monter la barre dans la vue de chaque workspace ouvert (`src/canvas/Board.tsx`, ou `src/App.tsx` selon la structure issue de T001), avec un store de chat par workspace (FR-010, FR-011). Dépend de T001, T020, T021.
- [ ] T023 [US1] Test dans `src/chat/chatStore.test.ts` : deux workspaces ont des fils isolés, et la persistance écrit chacun sous son identifiant (SC-007). Dépend de T016.

**Checkpoint** : US1 utilisable seule. Le MVP est livrable : créer un agent par écrit.

---

## Phase 4 : User Story 2 - Dicter une demande (Priority: P2)

**Goal** : maintenir un contrôle de dictée, relâcher, et voir la transcription dans la barre sans envoi.

**Independent Test** : maintenir le bouton micro, dire « crée une note », relâcher. Le texte apparaît dans la barre, sans envoi (spec, scénario 2).

- [ ] T024 [US2] Créer `src-tauri/src/dictation.rs` : états `idle`, `recording`, `transcribing`, un seul enregistrement à la fois (erreur `already_recording`), capture `cpal`, rééchantillonnage à 16 kHz mono avec `rubato`, modèle `app_data/models/ggml-base.bin` (erreur `model_missing` avec le chemin attendu), langue forcée à `fr`, échantillons effacés après transcription (FR-014). Plafond : « 60 secondes » (data-model `DictationSession`), arrêt automatique puis transcription de ce qui a été capté. Erreur `no_input_device` si aucun micro. Tests cargo : transitions d'état, `model_missing`, refus d'un second `start`. Dépend de T004 et T006.
- [ ] T025 [US2] Modifier `src-tauri/src/lib.rs` et `src-tauri/capabilities/default.json` : état `DictationState`, commandes `dictation_start` et `dictation_stop`, permissions `allow-dictation-start` et `allow-dictation-stop`. Dépend de T024 et T015.
- [ ] T026 [US2] Corriger `src/canvas/Board.tsx` : Ctrl+Espace ne déclenche pas le pan. Ajouter la condition `e.ctrlKey` avant l'activation de `spacePressed` (ligne 216), la barre espace garde le pan (FR-013). Dépend de T005 et de T022 (même fichier, ordre imposé).
- [ ] T027 [US2] Créer `src/chat/dictation.ts` : bouton micro maintenu (`pointerdown` et `pointerup`), Ctrl+Espace maintenu (`keydown` en ignorant `repeat`, `keyup`), appels `dictation_start` et `dictation_stop`, insertion de la transcription dans la barre sans envoi (FR-012), messages pour `model_missing` et `no_input_device` (FR-015), transcription vide sans insertion (edge case). Dépend de T025 et T011.
- [ ] T028 [US2] Modifier `src/chat/ChatBar.tsx` : bouton micro et indicateur d'enregistrement pendant la capture. Dépend de T027 et T020.

**Checkpoint** : US1 et US2 fonctionnent indépendamment. La dictée ne modifie pas le pan du canvas.

---

## Phase 5 : User Story 3 - Organiser le board depuis la barre (Priority: P2)

**Goal** : ajouter des cartes (note, kanban, image) et déplacer la caméra depuis la barre.

**Independent Test** : demander « ajoute une carte kanban », puis « montre l'agent Claude 1 ». Vérifier la carte créée et le déplacement de la vue, sans autre changement sur le board (spec, scénarios 1 et 4).

- [ ] T029 [P] [US3] Créer `src/chat/commands/createCard.ts` : `create_card` avec `kind` (enum `note`, `kanban`, `image`), créée au centre de la vue. Pour `image`, appelle `ctx.openImagePicker` (réutilise `pickImageFiles`, `Board.tsx:106`). Dépend de T007.
- [ ] T030 [P] [US3] Créer `src/chat/commands/moveCamera.ts` : `move_camera` avec `target_id` optionnel et `zoom` optionnel. Contrainte contrat : « zoom : number (0.22 à 1) ». Passe par `ctx.camera`, ne modifie jamais `nodes`. Dépend de T007.
- [ ] T031 [US3] Modifier `src/canvas/Board.tsx` : fournir au contexte de la barre `ctx.camera` (`setCenter` et zoom via `useReactFlow`) et `ctx.openImagePicker`. Dépend de T022.
- [ ] T032 [US3] Modifier `src/chat/commands/index.ts` : enregistrer `create_card` et `move_camera`. Dépend de T029, T030, T019.
- [ ] T033 [US3] Test dans `src/chat/commands/moveCamera.test.ts` : un zoom hors de 0.22 à 1 est refusé, et un déplacement ne modifie pas la liste des cartes. Test SC-006 : une commande factice enregistrée fonctionne sans modifier l'exécuteur ni le fil (dans `src/chat/registry.test.ts`). Dépend de T030.

**Checkpoint** : US1, US2 et US3 fonctionnent indépendamment.

---

## Phase 6 : User Story 4 - Fermer ou supprimer avec confirmation (Priority: P2)

**Goal** : fermer un agent ou supprimer une carte, avec confirmation qui liste les cibles.

**Independent Test** : demander « ferme l'agent Claude 1 », annuler, vérifier que rien ne change. Redemander, valider, vérifier la session arrêtée et la carte retirée (spec, scénario 4).

- [x] T034 [P] [US4] Créer `src/chat/commands/closeAgent.ts` : `close_agent` avec `agent_id`. `requiresConfirmation` retourne la cible (`kind: "agent"`). `run` appelle `ptyKill` puis `removeCard`, comme `AgentCard.tsx:68` et `:181`. Dépend de T007.
- [x] T035 [P] [US4] Créer `src/chat/commands/deleteCard.ts` : `delete_card` avec `card_id`, avec confirmation. Si la carte est un agent actif, arrêter la session avant retrait, comme `AgentCard.tsx:155`. Dépend de T007.
- [x] T036 [US4] Ajouter le dialogue de confirmation dans `src/chat/ChatBar.tsx` : liste les cibles et leur nombre, réutilise `src/canvas/ConfirmDialog.tsx`. Annuler ne change rien (SC-002). Dépend de T017 et T020.
- [x] T037 [US4] Modifier `src/chat/commands/index.ts` : enregistrer `close_agent` et `delete_card`. Dépend de T034, T035, T032.
- [ ] T038 [US4] Test dans `src/chat/confirmation.test.ts` : un lot `create_agent` suivi de `close_agent` n'exécute rien avant validation, et l'annulation ne modifie ni le board ni les sessions (clarification 2026-11-27). Cas SC-008 : une erreur moteur laisse le board identique à son état initial. Dépend de T010 et T036.

**Checkpoint** : les quatre stories fonctionnent indépendamment.

---

## Phase 7 : User Story 5 - Installer les outils au premier lancement (Priority: P2)

**Goal** : écran Outils qui liste Copilot CLI, modèle de dictée et micro, et installe le modèle avec vérification d'empreinte.

**Independent Test** : lancer sans modèle de dictée. L'écran signale le modèle manquant. L'installation se termine, puis la dictée fonctionne sans redémarrage (spec, US5).

- [ ] T047 [US5] Créer `src-tauri/src/setup.rs` : commande `tools_status` renvoyant l'état de `copilot` (via `detect_clis`, `src-tauri/src/pty.rs:183`), du modèle (fichier `app_data/models/ggml-base.bin` présent) et du micro (périphérique d'entrée cpal présent). Aucun appel réseau. Dépend de T024. Test cargo : modèle absent puis présent.
- [ ] T048 [US5] `src-tauri/src/setup.rs` : commande `dictation_model_install`. Télécharge le modèle depuis l'URL officielle épinglée dans le code vers `models/ggml-base.bin.part`, émet `model-download-progress` {received, total}, vérifie le SHA-256 épinglé (crate `sha2`), puis renomme atomiquement. Supprime le `.part` si la vérification échoue (FR-022, FR-023). Refuse avec `insufficient_disk` si l'espace est insuffisant (edge case). Une seule installation à la fois. Dépend de T006 et T047. Test cargo : une empreinte fausse supprime le `.part` et ne crée aucun `ggml-base.bin` (SC-011).
- [ ] T049 [US5] Modifier `src-tauri/src/lib.rs` et `src-tauri/capabilities/default.json` : enregistrer `tools_status` et `dictation_model_install`, permissions `allow-tools-status` et `allow-dictation-model-install`. Dépend de T048 et T015.
- [ ] T050 [US5] Créer `src/tools/toolsStore.ts` et `src/tools/ToolsScreen.tsx` : liste les trois outils avec état présent, manquant ou en erreur (FR-020), bouton d'installation du modèle, progression, message d'erreur et réessai (FR-022, FR-023). Pour Copilot CLI, marche à suivre en texte, sans installation automatique. Dépend de T049.
- [ ] T051 [US5] Ouverture de l'écran : affiché au premier lancement si un outil manque (FR-021), avec un bouton d'accès dans la barre supérieure de l'app (`src/App.tsx` ou `src/canvas/Board.tsx`, selon la structure issue de T001). Ne bloque jamais le board. Dépend de T050 et T001.
- [ ] T052 [US5] Test dans `src/tools/toolsStore.test.ts` : l'état passe de manquant à présent après une installation réussie, et une erreur garde l'écran ouvert avec son message. Dépend de T050.

---

## Phase 8 : Polish & Cross-Cutting Concerns

**Purpose** : documentation, CI, passe interface et validation finale.

- [ ] T039 [P] Mettre à jour `DESIGN.md` : la dictée passe en V1 (retirer « [hors V1] » sur l'icône dicter, section « Barre de commande »), et retirer la mention « hors V1 » de la dictée. Ajouter l'écran Outils et l'installation du modèle au premier lancement (FR-020 à FR-024). Le fichier doit refléter la décision de la spec (FR-012 et FR-013).
- [ ] T040 [P] Mettre à jour `README.md` : fonctionnalité barre de chat et dictée locale, prérequis (Copilot CLI connectée, CMake et LLVM pour la compilation, installation du modèle depuis l'écran Outils vers `%APPDATA%\com.jm.swarmify\models\`).
- [ ] T041 [P] Vérifier `.github/workflows/ci.yml` : `cargo check --locked` sur le runner Windows avec CMake et LLVM. Ajouter l'étape d'installation si absente. Dépend de T006.
- [ ] T042 Passe `impeccable` (étape 7b du workflow) sur la barre, le fil, le dialogue de confirmation et l'indicateur micro, après exécution et avant revue de code. Dépend de T028 et T036.
- [ ] T043 Exécuter la validation de `specs/003-chat-bar/quickstart.md` : `npm test`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`, `cargo check --locked --manifest-path src-tauri/Cargo.toml`, scénarios manuels US1 à US4, workspaces, erreurs, confidentialité (SC-009, SC-005, FR-024), jeu de 20 demandes (SC-001), pan et zoom fluides pendant une attente, installation du modèle (SC-010, SC-011). Dépend de toutes les tâches précédentes sauf T045 et T046.
- [ ] T044 [P] Vérifier qu'aucun champ du registre ni de la persistance n'accepte de chemin venant du moteur (`contracts/tauri-commands.md`, section « Ce qui n'est pas exposé »). Relecture ciblée de `src/chat/executor.ts` et `src-tauri/src/chat.rs`. Dépend de T010 et T012.
- [ ] T045 Mesurer SC-003 : 5 demandes réelles consécutives, à froid puis à chaud, et figer le délai maximal de `chat_send`. Consigner dans `quickstart.md`. **Quota : accord utilisateur requis.** Dépend de T043.
- [ ] T046 [feature 002 mergée] Créer `src/chat/commands/groups.ts` : `create_group` appelle `createGroup`, `add_agent_to_group` appelle `addAgentToGroup` (`src/canvas/groups/groupOps.ts`). Le groupe se résout par nom ou rang (FR-026), avec rejet si ambigu (FR-025). Aucune logique de groupe parallèle. Enregistrer dans `src/chat/commands/index.ts`. Dépend de T007 et T019.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Préalables)** : aucune dépendance. T001 bloque les tâches de board et de persistance.
- **Phase 2 (Fondations)** : dépend de la Phase 1 pour T012 (spikes T002, T003) et T013 (T001). Bloque toutes les stories.
- **Phases 3 à 6 (stories)** : dépendent de la Phase 2. US2 dépend en plus de T004, T005 et T006.
- **Phase 8 (Polish)** : dépend des stories terminées. T046 ne dépend plus d'une feature externe : la feature 002 est mergée.

### User Story Dependencies

- **US1 (P1)** : indépendante après la Phase 2. Contient le MVP.
- **US2 (P2)** : indépendante de US1 côté natif. Son intégration à la barre (T028) dépend de T020 (US1).
- **US3 (P2)** : indépendante. Son enregistrement dans `index.ts` (T032) suit T019 (US1).
- **US4 (P2)** : indépendante. Son dialogue (T036) s'appuie sur la barre de US1 (T020).
- **US5 (P2)** : dépend de T006 (crates) et de T024 (chemin du modèle). Son écran (T051) s'intègre après l'écran d'accueil des workspaces (T001).

### Dans chaque story

- Modèle et registre avant commandes, commandes avant intégration à la barre.
- Tests après l'implémentation qu'ils couvrent, dans le même fichier de story quand c'est possible.

### Parallélisme

- Phase 1 : T002, T003, T004, T005 en parallèle.
- Phase 2 : T007, T008, T009, T011, T013 en parallèle.
- US3 et US4 : leurs commandes (T029, T030, T034, T035) peuvent être écrites en parallèle, chacune dans son fichier.

---

## Parallel Example : User Story 3

```text
# Commandes indépendantes, fichiers différents :
Task: "T029 Créer src/chat/commands/createCard.ts"
Task: "T030 Créer src/chat/commands/moveCamera.ts"
```

---

## Implementation Strategy

### MVP d'abord (US1)

1. Phase 1 : spikes consignés, T001 fusionnée.
2. Phase 2 : fondations.
3. Phase 3 (US1) : créer un agent par écrit.
4. **STOP et valider** : scénarios US1 de `quickstart.md`.

### Livraison incrémentale

1. Phases 1 et 2 : fondations prêtes.
2. US1 : MVP. Valider.
3. US2 : dictée. Valider, puis mesurer SC-004.
4. US3 : cartes et caméra. Valider.
5. US4 : fermeture et suppression avec confirmation. Valider le garde-fou (SC-002).
6. Polish, puis passe impeccable, puis revue de code.

---

## Notes

- Les spikes S1, S2 et S3 consomment le quota : aucune exécution sans accord de l'utilisateur.
- `create_group` et `add_agent_to_group` sont enregistrés par T046, via `groupOps.ts` (feature 002 mergée). Un nom absent du registre est traité comme inconnu.
- Les tâches qui touchent le board attendent T001.
- La phase 7 (US5) a été ajoutée après l'analyse. Ses identifiants T047 à T052 suivent T046 ; l'ordre d'exécution suit les phases, pas les identifiants.

## Phase 9: Convergence

Tâches ajoutées par `speckit-converge` après évaluation du code réel. Les tâches existantes ne sont pas modifiées.

- [x] T053 [US4] Implémenter `close_agent` dans `src/chat/commands/closeAgent.ts` (`agent_id`, confirmation, `ptyKill` puis `removeCard`), et l'enregistrer. Source-ref : spec.md US4 et FR-006 ; contracts/action-registry.md ; T034, T037. Gap-type : missing. Sévérité : HIGH.
- [x] T054 [US4] Implémenter `delete_card` dans `src/chat/commands/deleteCard.ts` (`card_id`, confirmation, arrêt de session si carte agent active), et l'enregistrer. Source-ref : spec.md FR-008 ; T035, T037. Gap-type : missing. Sévérité : HIGH.
- [x] T055 [US4] Remplacer dans `src/chat/chatStore.ts` le message « non disponible dans la barre » par un vrai dialogue de confirmation dans `src/chat/ChatBar.tsx`, réutilisant `src/canvas/ConfirmDialog.tsx` (liste des cibles et nombre ; annuler ne change rien). Source-ref : spec.md FR-008 ; contracts/action-registry.md (règle de confirmation) ; T036. Gap-type : missing. Sévérité : HIGH.
- [x] T056 [US3] Ajouter `kind: "image"` à `create_card` dans `src/chat/commands.ts` et fournir `openImagePicker` au contexte de la barre depuis `src/canvas/Board.tsx`. Source-ref : spec.md US3 AC2 et FR-006 ; T029, T031. Gap-type : missing. Sévérité : HIGH.
- [x] T057 [US3] Ajouter `target_id` optionnel à `move_camera` dans `src/chat/commands.ts` (centrage sur une carte ou un agent, via `setCenter`). Source-ref : spec.md US3 AC4 et FR-006 ; T030. Gap-type : missing. Sévérité : HIGH.
- [x] T058 [US3] Ajouter `zoom` optionnel (0.22 à 1) à `move_camera`, refuser hors de cette plage, et ajouter le test correspondant (un zoom invalide est refusé, la liste des cartes ne change pas). Source-ref : contracts/action-registry.md ; spec.md US3 AC4 ; T030, T033. Gap-type : missing. Sévérité : HIGH.
- [x] T059 [US3] Ajouter `add_agent_to_group` (par `agent_id` existant et `group_id`) dans `src/chat/groupOps.ts`, en plus de `add_agents_to_group` qui crée de nouveaux agents. Source-ref : spec.md US3 AC3 et FR-006 ; contracts/action-registry.md ligne 65 ; T046. Gap-type : missing. Sévérité : HIGH.
- [x] T060 [US3] Permettre de désigner un groupe par son rang dans l'ordre d'affichage, en plus du nom, dans la résolution de `src/chat/groupOps.ts` (`groupsNamed`). Source-ref : spec.md FR-026 ; T046. Gap-type : partial. Sévérité : MEDIUM.
- [x] T061 [US1] Rendre `group` optionnel dans `create_agent` (`src/chat/commands.ts`) : le groupe est résolu par nom ou rang, sinon l'agent est créé sans groupe. Source-ref : spec.md FR-027 ; contracts/action-registry.md ligne 59 ; T018. Gap-type : missing. Sévérité : HIGH.
- [x] T062 [US1] Appliquer dans `src-tauri/src/chat.rs` la forme « zéro outil » et `--output-format json`, avec le dossier de travail `app_data/chat-sandbox/`, telle que validée par le spike S1 (`--available-tools` / `--excluded-tools`). Source-ref : spec.md ligne 221-222 (FR-004, FR-019) ; contracts/tauri-commands.md ligne 20. Gap-type : missing. Sévérité : HIGH (sécurité : le moteur ne doit recevoir aucun outil).
- [x] T063 [US1] Aligner le plafond du fil sur 200 messages par workspace dans `src/chat/chatStore.ts` (`MAX_MESSAGES` est à 50 aujourd'hui), et ajouter un test de `keepRecent`. Source-ref : data-model.md ligne 20 ; FR-019 et persistance `workspace_chat`. Gap-type : partial. Sévérité : MEDIUM.
