# Research: Barre de chat IA

**Feature**: [spec.md](./spec.md) · **Date**: 2026-11-27

Chaque décision ci-dessous répond à une question ouverte du plan. Les points marqués **spike** ne sont pas tranchés sur papier : ils se valident par une mesure ou un test réel avant l'implémentation des tâches concernées.

## R1 — Moteur : Copilot CLI en mode non interactif

**Decision** : chaque demande lance un processus `copilot.exe` avec `-p <demande>`, `--output-format json`, `--no-ask-user`, et un dossier de travail vide dédié (`app_data/chat-sandbox/`). Le moteur ne reçoit aucun outil. Le processus se termine après la réponse.

**Rationale** : vérifié dans `copilot --help` (CLI 1.0.117) :
- `-p, --prompt` : « Execute a prompt in non-interactive mode (exits after completion) ».
- `--output-format json` : flux JSONL, une ligne par événement.
- `--no-ask-user` : désactive la question interactive, qui bloquerait en non interactif.
- `copilot help permissions` : « In autopilot and -p runs, a tool permission request that would prompt is denied. » Même sans allow-list, le mode `-p` ne peut donc pas agir sur le disque sans autorisation explicite.
- `copilot help permissions` : « `--available-tools` and `--excluded-tools` instead decide which tools the model can see at all. »
- Dossier de travail vide : « File access is limited to the working directory and the system temp directory. » Un dossier vide limite l'accès du moteur aux fichiers du projet.

**Alternatives considered** :
- `--acp` (Agent Client Protocol, processus persistant) : évite le démarrage à chaque demande, mais ajoute un protocole et un cycle de vie de session à maintenir. Rejeté pour la V1, à reconsidérer si SC-003 n'est pas tenu (voir R3).
- `--decision boolean|choice` : sortie structurée native, mais derrière le drapeau de fonctionnalité `DECISIONS_API` (accès réservé). Rejeté : ne couvre pas une liste d'actions.
- Clé API directe vers un modèle : rejeté, la spec exclut la gestion de clé.

**Spike S1 (bloquant pour les tâches du moteur)** : trouver la forme exacte qui retire tous les outils (`--available-tools` vide, ou `--excluded-tools` listant les outils intégrés) et confirmer qu'une demande ne déclenche aucune action. Vérification sur une demande de test contrôlée.

## R2 — Format de réponse structuré

**Decision** : le prompt demande une réponse unique, un objet JSON `{ "reply": string, "actions": [{ "name": string, "args": object }] }`. Swarmify extrait le dernier objet JSON du texte final, puis le valide contre le registre (voir `contracts/action-registry.md`). Toute erreur de validation annule le lot entier (FR-004).

**Rationale** : aucune API de sortie structurée stable n'est disponible en mode `-p` sans le drapeau expérimental. Une validation côté Swarmify est le seul garde-fou fiable, quel que soit le texte produit.

**Spike S2** : inspecter les types d'événements du flux `--output-format json` (nom de l'événement qui porte le texte final, champs d'erreur) pour écrire le parseur. Le format n'est pas documenté dans l'aide : il se lit sur une sortie réelle, à consigner dans `contracts/`.

## R3 — Latence

**Decision** : aucun objectif de latence n'est supposé. La mesure est faite par le spike S3 avant de figer le délai maximal.

**Rationale** : chaque demande implique un démarrage de processus, un chargement de la configuration et un appel au modèle. Aucun chiffre n'a été mesuré sur ce poste. La spec donne l'objectif (SC-003 : moins de 10 s dans 90 % des cas).

**Spike S3** : mesurer 5 demandes réelles consécutives (démarrage à froid et à chaud) sur ce poste. **Ce spike consomme le quota du forfait** : à lancer seulement après accord explicite de l'utilisateur.

## R4 — Dictée : whisper.cpp via un binding Rust

**Decision** : `whisper-rs` (binding de whisper.cpp), chargé dans le backend Rust. Modèle `ggml-base` (multilingue, 142 MiB), exécuté avec la langue forcée à `fr` (décision utilisateur : français seul).

**Rationale** : le modèle reste en mémoire entre deux dictées, donc la latence de transcription ne paie pas le chargement à chaque fois. Le binding évite un exécutable externe à distribuer et à localiser. Le choix `base` est le plus léger qui reste utilisable en français : `small` (466 MiB) est le repli si la qualité de l'essai est insuffisante.

**Build sur Windows (risque)** : `whisper-rs` compile whisper.cpp et génère ses bindings. Prérequis documentés par le projet : Visual Studio C++, `cmake`, LLVM (clang) avec `LIBCLANG_PATH` défini. Conséquence : la CI Windows (`cargo check --locked` dans `.github/workflows/ci.yml`) doit trouver `cmake` et LLVM, sinon le build casse. À vérifier au premier passage de CI.

**Alternatives considered** :
- Exécutable `whisper-cli` lancé comme sidecar : aucune compilation, mais un processus par dictée (chargement du modèle à chaque fois) et un binaire à livrer. Rejeté pour la latence.
- Transcription côté WebView (Web Speech API) : service externe, exclu par la spec (« rien ne sort de la machine »).

**Spike S4** : compiler `whisper-rs` sur ce poste et transcrire 10 secondes de voix française. Mesurer le temps de transcription (SC-004 : moins de 3 s) et la qualité. Décider `base` ou `small` d'après ce résultat.

## R5 — Capture audio : côté Rust, pas dans la WebView

**Decision** : capture avec `cpal` (périphérique d'entrée par défaut, f32 mono), rééchantillonnage à 16 kHz avec `rubato`, transcription dans Rust. Le front ne fait que signaler le début et la fin de l'enregistrement.

**Rationale** : l'audio reste dans le processus natif, sans flux vers la WebView. Pas de demande de permission micro propre à WebView2 à gérer. Le plafond de durée (60 s) s'applique dans un seul endroit.

**Alternatives considered** : `getUserMedia` dans la WebView, puis envoi des échantillons au backend. Rejeté : dépend du comportement de permission de WebView2 et duplique le transfert d'audio.

## R6 — Modèle Whisper : présence et téléchargement

**Decision** : l'app installe le modèle elle-même, depuis un écran Outils au premier lancement (décision utilisateur du 2026-11-27). Le téléchargement se fait depuis la source officielle de whisper.cpp (`ggml-base.bin`), en flux, vers un fichier `.part` dans `app_data/models/`. La progression est émise au front. Le fichier est vérifié par son empreinte SHA-256 épinglée dans le code, puis renommé en `ggml-base.bin` de façon atomique. Si la vérification échoue, le `.part` est supprimé (FR-022, FR-023). Si le fichier manque, `dictation_start` renvoie `model_missing`, qui renvoie vers l'écran Outils (FR-015).

**Rationale** : l'utilisateur ne doit pas chercher la procédure. Le téléchargement ajoute une requête HTTP sortante (`reqwest`) et l'empreinte (`sha2`). Ce flux est borné par FR-024 : seule la requête du modèle sort de la machine, aucune donnée de board ni de fil. Le fichier n'est jamais utilisé sans vérification.

**Alternatives considered** : dépôt manuel du fichier (rejeté : friction au premier lancement). Téléchargement sans vérification d'empreinte (rejeté : un fichier altéré serait chargé par le moteur natif).

**Décision validée** : téléchargement par l'app, empreinte vérifiée (voir ci-dessus). Plus de point ouvert sur R6.

## R7 — Déclencheur de dictée et conflit clavier

**Decision** : bouton micro maintenu (pointeur), et Ctrl+Espace maintenu. La barre espace reste le pan (décision FR-013).

**Changement requis** : `src/canvas/Board.tsx` traite déjà Espace comme pan (lignes 216-218). Il faut que Ctrl+Espace ne déclenche pas le pan : une condition `e.ctrlKey` à ajouter dans le gestionnaire `keydown`. La dictée s'écoute sur le même événement, avant le pan.

**Spike S5** : vérifier que Windows n'intercepte pas Ctrl+Espace (changement de langue de saisie selon la configuration). Si c'est le cas, le bouton micro reste le seul déclencheur, et la spec doit le dire.

## R8 — Permissions Tauri

**Decision** : chaque nouvelle commande est ajoutée à `src-tauri/capabilities/default.json` (liste actuelle lignes 6-19), puis les permissions sont régénérées au build dans `src-tauri/permissions/autogenerated/`. Les nouvelles commandes sont listées dans `contracts/tauri-commands.md`.

**Rationale** : sans cette entrée, l'appel depuis la WebView est refusé à l'exécution.

## R9 — Dépendance workspaces

**Decision** : le chat s'appuie sur le store par workspace (`createBoardStore(workspaceId)`) et sur une table `workspace_chat`. Ces éléments viennent de la branche `feature/workspaces` (worktree `C:\Devs\Swarmify\.worktrees\workspaces`, commits jusqu'à `f40a08f`), qui n'est pas encore dans `main`. Le fil de chat est une closure par workspace, sur le modèle décrit dans `docs/superpowers/specs/2026-11-27-workspaces-design.md` (section 7.3).

**Rationale** : FR-003 et FR-010 imposent que chaque demande et chaque fil soient liés à un workspace. Sans le store par workspace, la cible d'une action n'est pas définie.

**Conséquence sur l'ordre** : les tâches de chat qui touchent le board ou la persistance attendent que `feature/workspaces` soit fusionnée.

## R10 — Contexte envoyé à Copilot

**Decision** : chaque demande est autonome. Le prompt contient le message de l'utilisateur, la liste des noms et identifiants des agents, groupes et cartes du workspace actif (FR-019), et le format de réponse. **L'historique du fil n'est pas renvoyé.**

**Rationale** : FR-019 n'autorise que le message et les noms et identifiants. Renvoyer l'historique augmenterait le coût : `copilot help billing` indique que chaque appel renvoie toute la conversation en entrée.

**Trade-off** : une demande de suivi (« ajoute-en un autre ») n'a pas de mémoire du tour précédent côté moteur. Le fil reste visible localement. Ce compromis est à valider avec l'utilisateur.
