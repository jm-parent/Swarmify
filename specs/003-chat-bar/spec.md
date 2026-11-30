# Feature Specification: Barre de chat IA

**Feature Branch**: `agents/chat-bar-feature-v1-implementation`

**Numéro de feature**: 003 (la feature 002 est celle des groupes d'agents)

**Created**: 2026-11-27

**Status**: Draft

**Input**: User description: "Barre de chat en bas de l'app, où l'utilisateur écrit ou dicte pour qu'une IA l'aide sur ses tâches (créer des agents, ajouter un module image). Moteur : Copilot CLI en tâche de fond, sans clé API. Dictée push-to-talk avec Whisper local (whisper.cpp), rien ne sort de la machine. Actions V1 : créer et lancer des agents ; créer des groupes et y ajouter des agents ; ajouter des cartes (note, kanban, image) ; déplacer la caméra ; fermer ou supprimer des agents ou des cartes. Confirmation seulement pour fermer et supprimer. Chaque action est une commande d'un registre extensible."

## Clarifications

### Session 2026-11-27

- Q: Quand une même demande mélange une action normale et une fermeture ou suppression, faut-il attendre la confirmation avant d'exécuter quoi que ce soit du lot ? → A: Le lot entier attend la confirmation ; rien n'est exécuté avant validation.
- Q: Quel contexte du board est envoyé à Copilot avec chaque demande ? → A: Seulement le message de l'utilisateur et les noms et identifiants des agents, groupes et cartes. Aucun contenu de carte ni sortie de terminal.
- Q: Une fois la dictée relâchée, la phrase doit-elle seulement apparaître dans la barre, ou être envoyée tout de suite à l'IA ? → A: Elle s'insère dans la barre ; l'utilisateur relit puis envoie par Entrée. Aucun envoi automatique.
- Q: L'action « ajouter un agent à un groupe » reste-t-elle dans le périmètre V1, la spec de la feature 002 (groupes d'agents) étant en cours dans une autre session ? → A: Oui. Elle est implémentée après validation de la spec de la feature 002 ; les autres actions ne l'attendent pas.
- Q: (correction d'analyse, 2026-11-27) « créer un groupe » suit-elle la même condition que « ajouter un agent à un groupe » ? → A: Oui. Elle est bloquée par la feature 002, comme l'ajout. FR-006 le précise.
- Q: (correction d'analyse, 2026-11-27) Que devient le fil de chat quand son workspace est supprimé ? → A: Il est supprimé avec le workspace, dans la même transaction.
- Q: Le modèle Whisper est-il déposé à la main ou installé par l'app ? → A: Installé par l'app depuis un écran Outils au premier lancement, avec téléchargement vérifié (FR-020 à FR-024).
- Q: Quel historique est envoyé à Copilot ? → A: Aucun. Chaque demande est autonome (FR-019).
- Q: Les spikes S1 à S3 consomment du quota Copilot : accord ? → A: Accord de principe. Ils seront lancés pendant l'exécution, pas avant.
- Q: La feature 002 (groupes d'agents) est-elle mergée ? → A: Oui, PR #9, merge `a923723` sur `origin/main`. Les actions de groupe appellent `src/canvas/groups/groupOps.ts`, sans logique parallèle.
- Q: Comment désigner un groupe dans une demande (par exemple « le groupe 2 ») ? → A: Par son nom, ou par son rang dans `listGroups` (1 pour le premier). Proposition de l'exécution, à valider.
- Q: Comment ajouter deux testeurs dans un groupe en une seule demande, sans référence entre actions d'un même lot ? → A: `create_agent` accepte un groupe optionnel, et appelle `addAgentToGroup` après création. Proposition de l'exécution, à valider.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Demander une action par écrit (Priority: P1)

En tant qu'utilisateur, je veux écrire une demande dans la barre en bas de l'écran (« lance un agent Claude ») pour que Swarmify fasse l'action à ma place, sans chercher le bouton correspondant.

**Why this priority**: C'est le cœur de la feature. Sans un aller-retour texte → action exécutée sur le board, ni la dictée ni les actions suivantes n'ont de sens.

**Independent Test**: Sur un workspace ouvert, taper « lance un agent Claude » puis Entrée. Une carte agent apparaît sur le board de ce workspace, démarrée dans son dossier, et le fil du chat indique l'action réussie.

**Acceptance Scenarios**:

1. **Given** un workspace ouvert, **When** l'utilisateur envoie « crée un agent Claude », **Then** une carte agent est créée sur le board du workspace actif, démarre dans le dossier de ce workspace, et le fil du chat affiche le résultat de l'action.
2. **Given** une demande hors capacités (« fais-moi un café »), **When** elle est envoyée, **Then** aucune carte n'est créée ni modifiée, et le chat répond en texte que cette action n'est pas disponible.
3. **Given** une demande qui contient plusieurs actions (« crée deux agents Claude et une carte note »), **When** elle est envoyée, **Then** les actions s'exécutent dans l'ordre et chacune est listée avec son résultat (réussi ou échoué, avec la raison).

---

### User Story 2 - Dicter une demande (Priority: P2, livrée en V1)

En tant qu'utilisateur, je veux maintenir un contrôle de dictée pendant que je parle, pour que ma demande apparaisse dans la barre sans que je la tape.

**Why this priority**: La dictée est un second mode de saisie. Elle est demandée dès la V1, mais elle ne remplace pas la saisie texte, qui reste utilisable seule.

**Independent Test**: Maintenir le contrôle de dictée, dire « crée une note », relâcher. Le texte « crée une note » apparaît dans la barre, modifiable, sans être envoyé.

**Acceptance Scenarios**:

1. **Given** la barre visible, **When** l'utilisateur maintient le contrôle de dictée, **Then** un indicateur d'enregistrement s'affiche tant que le contrôle est tenu.
2. **Given** un enregistrement terminé, **When** l'utilisateur relâche le contrôle, **Then** la transcription est insérée dans la barre, peut être corrigée, et n'est pas envoyée automatiquement.
3. **Given** le modèle de dictée absent ou aucun micro disponible, **When** l'utilisateur tente de dicter, **Then** un message indique ce qui manque, et la saisie texte reste utilisable.

---

### User Story 3 - Organiser le board depuis la barre (Priority: P2)

En tant qu'utilisateur, je veux créer des groupes, y ajouter des agents, ajouter des cartes (note, kanban, image) et déplacer la vue, pour organiser le board sans le manipuler à la souris.

**Why this priority**: Ce sont les actions de travail courantes sur le board. « Ajouter à un groupe » s'appuie sur la feature 002 (`addAgentToGroup`, voir Dépendances).

**Independent Test**: Demander « ajoute une carte kanban », puis « montre l'agent Claude 1 ». Vérifier la carte créée et le déplacement de la vue, sans autre modification du board.

**Acceptance Scenarios**:

1. **Given** un workspace ouvert, **When** l'utilisateur demande une carte note ou kanban, **Then** la carte est créée au centre de la vue courante.
2. **Given** un workspace ouvert, **When** l'utilisateur demande une carte image, **Then** une carte Image vide est créée au centre de la vue courante et le sélecteur de fichiers s'ouvre pour la remplir.
3. **Given** un groupe existant et un agent, **When** l'utilisateur demande d'ajouter l'agent à ce groupe, **Then** l'agent est rattaché au groupe selon le modèle de la feature 002 (`addAgentToGroup`).
4. **Given** un agent hors de la vue, **When** l'utilisateur demande de le montrer ou de zoomer à un niveau donné, **Then** la caméra se déplace ou zoome, sans modifier le contenu du board.
5. **Given** deux agents portant le même nom, **When** l'utilisateur les désigne par ce nom, **Then** aucune action n'est exécutée, et le chat demande de préciser en listant les candidats.

---

### User Story 4 - Fermer ou supprimer avec confirmation (Priority: P2)

En tant qu'utilisateur, je veux pouvoir demander de fermer un agent ou de supprimer une carte, et être averti avant que cela ne se produise.

**Why this priority**: Ce sont les seules actions destructrices. La confirmation est le garde-fou qui permet de laisser le reste s'exécuter directement.

**Independent Test**: Demander « ferme l'agent Claude 1 », puis annuler. Vérifier que l'agent tourne toujours. Refaire la demande et valider. Vérifier que la session est arrêtée et la carte retirée.

**Acceptance Scenarios**:

1. **Given** un agent actif, **When** l'utilisateur demande de le fermer, **Then** une confirmation affiche le nom de l'agent et l'effet (session arrêtée, carte retirée). Rien n'est fermé avant validation.
2. **Given** la confirmation affichée, **When** l'utilisateur l'annule, **Then** rien ne change sur le board ni sur les sessions.
3. **Given** une demande de suppression de plusieurs cartes, **When** l'utilisateur valide, **Then** toutes les cartes listées sont supprimées, et les agents actifs parmi elles sont arrêtés avant leur retrait.
4. **Given** une demande qui mélange une création et une fermeture (« crée un agent et ferme l'agent Claude 1 »), **When** elle est envoyée, **Then** le lot entier attend la confirmation : la création n'est pas exécutée tant que l'utilisateur n'a pas validé.

---

### User Story 5 - Installer les outils au premier lancement (Priority: P2)

En tant que nouvel utilisateur, je veux un écran qui me dit quels outils manquent (Copilot CLI, modèle de dictée, micro) et qui installe le modèle de dictée en un clic, pour que la barre de chat et la dictée fonctionnent sans chercher la procédure.

**Why this priority**: sans le modèle, la dictée est inutilisable, et rien n'indique à l'utilisateur ce qui manque. La saisie texte reste utilisable sans cet écran.

**Independent Test**: lancer Swarmify sans modèle de dictée. L'écran signale le modèle manquant. Lancer l'installation, attendre la fin, puis dicter : la transcription apparaît dans la barre, sans redémarrer.

**Acceptance Scenarios**:

1. **Given** aucun modèle de dictée, **When** Swarmify se lance, **Then** l'écran Outils s'affiche, le modèle est marqué « manquant » et propose son installation.
2. **Given** une connexion réseau, **When** l'utilisateur lance l'installation, **Then** la progression est visible, le fichier est vérifié puis rendu utilisable, et la dictée est disponible sans redémarrage.
3. **Given** un téléchargement interrompu ou un fichier dont l'empreinte est fausse, **When** l'erreur survient, **Then** aucun fichier utilisable n'est créé, un message donne la cause, et l'installation peut être relancée.
4. **Given** Copilot CLI absente, **When** l'écran s'affiche, **Then** il indique « non trouvée » avec la marche à suivre. L'envoi d'une demande affiche le message de FR-018.
5. **Given** tous les outils présents, **When** Swarmify se lance, **Then** l'écran ne s'affiche pas. Il reste accessible depuis la barre supérieure.

---

### Edge Cases

- **Changement de workspace pendant une demande** : les actions s'appliquent au workspace actif au moment de l'envoi, pas à celui affiché après. Le fil du chat indique le workspace cible.
- **Dossier du workspace introuvable** : la création d'agent échoue avec le message d'erreur existant. Le lot d'actions s'arrête à la première action en échec, et les suivantes sont listées comme « non exécutées ».
- **Cible disparue entre la demande et l'exécution** (agent fermé à la main, carte supprimée) : l'action est signalée « cible introuvable », sans bloquer le reste de l'app.
- **Réponse du moteur hors format ou action inconnue** : aucune action n'est exécutée, le texte de la réponse reste lisible dans le fil.
- **Injection par le contenu du board** : le moteur ne reçoit pas le contenu des cartes (FR-019). Une fermeture ou une suppression ne peut donc pas être déclenchée par du texte de note, et reste soumise à la confirmation (FR-008).
- **Demande pendant une autre demande du même workspace** : l'envoi est désactivé jusqu'à la réponse. L'utilisateur peut annuler.
- **Annulation pendant l'attente** : la réponse arrivant après annulation n'est pas appliquée.
- **Non connecté à Copilot, quota épuisé, réseau coupé** : un message donne la cause, et le board reste inchangé.
- **Demande vide ou composée d'espaces** : rien n'est envoyé.
- **Dictée sans audio exploitable** (silence, bruit) : aucun texte n'est inséré, et la barre reste vide.
- **Contrôle de dictée maintenu longtemps** : l'enregistrement s'arrête à une durée maximale fixée en plan, avec transcription de ce qui a été capté.
- **Conflit de la barre espace** : résolu par FR-013. Espace seul ne déclenche jamais la dictée, il reste le pan.
- **Espace disque insuffisant pour le modèle** : l'installation est refusée avant le téléchargement, et l'écran indique l'espace requis.
- **Hors ligne au premier lancement** : l'écran signale l'échec. La saisie texte reste disponible, et la dictée reste indisponible.
- **Nom ambigu** : plusieurs agents ou cartes portent le même nom. Aucune action n'est exécutée, et la réponse liste les candidats (FR-025).

## Requirements *(mandatory)*

### Functional Requirements

**Barre et saisie**

- **FR-001**: La barre de chat est visible en bas du canvas, dans chaque workspace ouvert. Elle affiche le placeholder « @ pour cibler… » et une icône de dictée.
- **FR-002**: Entrée envoie la demande. Une demande vide n'est jamais envoyée.
- **FR-003**: Chaque demande est rattachée au workspace actif au moment de l'envoi. Le fil de chat affiche le workspace cible.
- **FR-004**: Le moteur ne peut proposer que des commandes du registre (FR-006). Toute proposition hors registre ou mal formée est rejetée et signalée. Aucune action partielle n'est exécutée à partir d'une réponse invalide.

**Actions (registre)**

- **FR-005**: Les actions du registre sont exécutées par Swarmify, jamais directement par le moteur.
- **FR-006**: Chaque action du registre déclare un nom, une description lisible par le moteur, ses paramètres, la cible, et si elle exige une confirmation. Le registre contient au minimum les actions V1 suivantes :
  - créer et lancer un agent (fournisseur, dossier du workspace) ;
  - créer un groupe (`createGroup`, feature 002) ;
  - ajouter un agent à un groupe (`addAgentToGroup`, feature 002) ;
  - créer une carte note, kanban ou image ;
  - déplacer la caméra (centrer sur une carte ou une zone, régler le zoom) ;
  - fermer un agent ;
  - supprimer une carte (agent ou non).
- **FR-007**: Ajouter une nouvelle capacité consiste à déclarer une commande dans le registre. Le cœur du chat (saisie, envoi, fil, confirmation, exécution) ne change pas.
- **FR-008**: Seules les actions de fermeture et de suppression demandent une confirmation. Elles listent les cibles et leur nombre. Si une demande contient au moins une fermeture ou une suppression, le lot entier attend la validation avant toute exécution. Sans validation, rien n'est fermé ni supprimé. Une demande sans fermeture ni suppression s'exécute directement.
- **FR-009**: Le fil de chat affiche, pour chaque action, son résultat : réussi, échoué (avec la raison), non exécuté, ou cible introuvable.

**Historique et workspace**

- **FR-010**: Le fil de chat est propre à chaque workspace et persisté avec lui. Changer de workspace affiche son propre fil.
- **FR-011**: Les actions agissent uniquement sur le board du workspace cible (FR-003). Une demande ne touche jamais un autre workspace.

**Dictée**

- **FR-012**: La dictée est en push-to-talk : tant que le contrôle de dictée est maintenu, l'enregistrement se poursuit. Au relâchement, la transcription est insérée dans la barre, sans envoi automatique.
- **FR-013**: La dictée maintenue se déclenche par un bouton micro maintenu à la souris, ou par Ctrl+Espace maintenu au clavier. La barre espace garde le pan du canvas (décision de l'utilisateur, 2026-11-27 : option A).
- **FR-014**: La transcription est faite localement. L'audio n'est jamais envoyé hors de la machine.
- **FR-015**: Si le modèle de dictée est absent ou si aucun micro n'est disponible, un message l'indique et la saisie texte reste active.

**Envoi, attente et erreurs**

- **FR-016**: Pendant l'attente d'une réponse, un indicateur est visible, l'envoi suivant est désactivé, et l'utilisateur peut annuler.
- **FR-017**: Une réponse reçue après annulation n'est pas appliquée.
- **FR-018**: Si Copilot est indisponible (non connecté, quota épuisé, réseau coupé, délai dépassé), un message indique la cause. Le board reste inchangé.
- **FR-019**: Le contexte envoyé à Copilot se limite au message de l'utilisateur et aux noms et identifiants des agents, groupes et cartes du workspace actif. Aucun contenu de carte (notes, kanban, image) ni sortie de terminal n'est envoyé.
- **FR-020**: L'écran Outils liste chaque outil (Copilot CLI, modèle de dictée, micro) avec son état : présent, manquant ou en erreur.
- **FR-021**: L'écran Outils s'ouvre au premier lancement et quand un outil manque. Il ne bloque jamais le board ni la saisie texte, et reste accessible depuis la barre supérieure.
- **FR-022**: L'installation du modèle de dictée télécharge le fichier depuis sa source officielle, affiche la progression, et le vérifie par son empreinte SHA-256 épinglée avant de le rendre utilisable. Un fichier non vérifié n'est jamais utilisé.
- **FR-023**: Une installation interrompue ou non vérifiée ne laisse aucun fichier utilisable. Elle peut être relancée.
- **FR-024**: Le seul trafic sortant de l'installation est la requête de téléchargement du modèle. Aucune donnée d'utilisateur, de board ni de fil n'est envoyée.
- **FR-025**: Une cible désignée par un nom ambigu (plusieurs candidats) n'est jamais choisie au hasard. Aucune action n'est exécutée, et la réponse liste les candidats.
- **FR-026**: Un groupe se désigne par son nom ou par son rang (1 pour le premier de `listGroups`). Un rang hors liste ou un nom ambigu rejette le lot comme une cible inconnue (FR-025).
- **FR-027**: `create_agent` accepte un groupe optionnel. Le groupe est alors résolu comme en FR-026, et l'agent y est ajouté après sa création, dans le même lot, sans référence entre actions.

### Key Entities *(include if feature involves data)*

- **Message de chat**: une entrée du fil d'un workspace. Attributs : rôle (utilisateur, assistant, système), texte, horodatage, et résultats d'actions associés.
- **Demande**: un envoi de l'utilisateur. Attributs : texte, workspace cible, état (en attente, traitée, annulée, en erreur).
- **Action**: une commande proposée puis exécutée. Attributs : nom du registre, paramètres, cible, confirmation requise, résultat.
- **Registre de commandes**: la liste des actions déclarées. Chaque entrée décrit une capacité (voir FR-006).
- **Transcription**: texte issu de la dictée. Transitoire : l'audio n'est jamais conservé.
- **Groupe et appartenance**: définis par la feature 002 (`src/canvas/groups/groupOps.ts`). Cette feature les référence, elle ne les redéfinit pas.
- **Outil**: un prérequis de l'app (Copilot CLI, modèle de dictée, micro). Attributs : nom, état (présent, manquant, en erreur), action d'installation (modèle uniquement).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Sur un jeu de 20 demandes couvrant les actions V1, au moins 18 produisent l'action attendue sur le board, sans modification imprévue.
- **SC-002**: 100 % des fermetures et suppressions passent par une confirmation. Aucune ne s'exécute sans validation explicite.
- **SC-003**: Pour une demande simple (créer un agent), le résultat est visible sur le board en moins de 10 secondes dans au moins 90 % des cas. Cette valeur sera mesurée en plan, car elle dépend de la latence de Copilot.
- **SC-004**: Une phrase dictée de 10 secondes apparaît dans la barre en moins de 3 secondes après relâchement, sur le poste de développement.
- **SC-005**: Aucun octet audio ne quitte la machine pendant la dictée. Cela se vérifie par un contrôle du trafic réseau pendant une session de dictée.
- **SC-006**: Une nouvelle commande de test ajoutée au registre fonctionne sans modifier le cœur du chat.
- **SC-007**: Aucune action n'atteint un autre workspace que celui de l'envoi, y compris quand l'utilisateur change de workspace pendant l'attente.
- **SC-008**: En cas d'erreur du moteur, le board est identique à son état avant la demande, dans 100 % des cas testés.
- **SC-009**: Dans les requêtes envoyées à Copilot pendant les tests, aucun contenu de carte ni sortie de terminal n'apparaît. Seuls le message et les noms et identifiants sont présents.
- **SC-010**: Un utilisateur sans modèle de dictée termine l'installation en moins de 5 minutes sur une connexion de 20 Mbit/s.
- **SC-011**: 100 % des fichiers dont l'empreinte est incorrecte sont refusés et supprimés, sans rendre la dictée disponible.

## Moteur d'IA et dictée (contexte retenu)

Cette section décrit le mécanisme validé avec l'utilisateur. Elle sert de contexte à la planification et ne fixe pas les détails d'implémentation.

**Moteur : Copilot CLI lancé en tâche de fond.** Swarmify ne réimplémente pas l'IA et ne gère aucune clé API. Il pilote la Copilot CLI déjà installée et connectée à l'utilisateur, comme il pilote Claude Code ou Codex pour les agents (principe du `README.md`).

- **Mode non interactif** : chaque demande lance une exécution de la CLI en mode `-p` (prompt unique, sortie puis fin du processus). Aucune session interactive n'est gardée ouverte. Vérifié dans `copilot --help` (version 1.0.117).
- **Format de réponse structuré** : la CLI peut émettre un flux JSON (une ligne par événement, option `--output-format json`). La réponse finale doit contenir une liste d'actions au format du registre. Une réponse qui ne se valide pas n'entraîne aucune action (FR-004).
- **Pas d'accès direct au board** : le moteur ne reçoit aucun outil en V1. L'aide de la CLI précise que les options `--available-tools` et `--excluded-tools` décident des outils visibles par le modèle. Il ne fait que proposer, et Swarmify exécute. Les options exactes seront fixées en plan.
- **Latence** : chaque demande implique le démarrage d'une exécution de la CLI et un appel au modèle. Ce coût n'est pas mesuré à ce stade. SC-003 sera validé par mesure en plan.
- **Coût** : chaque envoi consomme les crédits IA (ou requêtes premium) du forfait de l'utilisateur. D'après `copilot help billing`, chaque appel renvoie toute la conversation en entrée, donc un fil long coûte davantage.
- **Connexion** : l'utilisateur doit être connecté à Copilot (`copilot login`). Sans connexion, FR-018 s'applique.

**Dictée : Whisper local (whisper.cpp).** La transcription se fait sur la machine. L'audio n'est jamais envoyé (FR-014). Le modèle est téléchargé une seule fois, puis la dictée fonctionne hors ligne. Le texte transcrit ne part vers Copilot qu'à l'envoi par l'utilisateur, exactement comme une saisie clavier.

**Risques**

- **Format de réponse** : le moteur peut répondre hors format. Le risque est couvert par FR-004 (aucune action partielle), mais l'expérience dépend de la qualité du format demandé.
- **Évolution de la CLI** : options et format peuvent changer d'une version à l'autre. Référence de cette spec : version 1.0.117.
- **Quota** : chaque message consomme le forfait, et un fil long coûte plus cher. La taille du contexte envoyé est à borner en plan.
- **Latence** : un démarrage de CLI plus un appel modèle peut dépasser le confort attendu. SC-003 tranche ce point.
- **Injection** : le moteur ne reçoit pas le contenu des cartes (FR-019). Le risque restant est couvert par le registre fermé (FR-004) et la confirmation (FR-008).
- **Confidentialité** : le texte de la demande et les noms des éléments du board partent vers Copilot, un service externe. La dictée, elle, reste locale (FR-014).
- **Dictée** : la qualité de transcription et la durée de traitement dépendent du modèle Whisper choisi et du CPU. Le choix de taille de modèle est à faire en plan.
- **Téléchargement du modèle** : dépend de la disponibilité de la source officielle et du réseau de l'utilisateur. Le fichier est refusé s'il ne correspond pas à l'empreinte (FR-022).
- **Raccourci Ctrl+Espace** : selon la configuration Windows, la combinaison peut être captée par le changement de langue de saisie. À vérifier en plan, avec le bouton micro comme repli.

## Assumptions

- **Dépendance feature 002 (groupes d'agents)** : mergée sur `origin/main` (PR #9, merge `a923723`). Le modèle de groupe (identité, appartenance, rôle, compteurs) est défini dans `src/canvas/groups/groupOps.ts` et dans `specs/002-agent-groups/`. Cette feature ne redéfinit aucun champ de groupe. Les actions de groupe appellent ces fonctions (`createGroup`, `addAgentToGroup`, `countMembers`, `listGroups`) : aucune logique parallèle. Elles ne sont plus bloquées.
- **Dépendance workspaces** : le design validé `docs/superpowers/specs/2026-11-27-workspaces-design.md` fait passer le board à un store par workspace et rend le fil de chat propre à chaque workspace. Cette feature suppose ce modèle en place. Ce design n'est pas encore implémenté.
- **Dépendance permissions Tauri** : toute nouvelle commande Tauri (dictée, appel à la CLI) est ajoutée à `src-tauri/capabilities/default.json`, et les permissions sont régénérées dans `src-tauri/permissions/autogenerated/`.
- **Numérotation** : cette feature est la feature 003 (dossier `specs/003-chat-bar/`). La feature des groupes d'agents est la feature 002 (dossier `specs/002-<nom-court>/`). Ces numéros sont validés par l'utilisateur.
- **Prérequis utilisateur** : Copilot CLI installée et connectée, comme les autres CLI listées dans le `README.md`. Le modèle Whisper est installé par l'app depuis l'écran Outils (FR-022).
- **Action « carte image »** : crée une carte vide et ouvre le sélecteur de fichiers, sans créer de fichier à partir de la demande.
- **Fil de chat et envoi** : une demande à la fois par workspace (FR-016). Pas de file d'attente.
- **Dictée et envoi** : la transcription est insérée dans la barre, sans envoi automatique. L'utilisateur relit puis envoie par Entrée (décision du 2026-11-27).
- **Langue** : la dictée reconnaît le français seul (décision du 2026-11-27). Le modèle Whisper retenu doit donc couvrir le français, ce qui ouvre le choix d'un modèle plus léger qu'un modèle multilingue complet. Les demandes saisies au clavier ne sont pas restreintes à une langue.
- **Dépendance workspaces (suppression)** : quand un workspace est supprimé, son fil de chat (`workspace_chat`) est supprimé dans la même transaction. La conception workspaces est mise à jour en conséquence.
- **Écran d'accueil** : l'écran Outils s'affiche après l'écran d'accueil des workspaces (`feature/workspaces`), et ne le remplace pas.
- **Documentation** : `DESIGN.md` et `README.md` sont mis à jour par cette feature (dictée en V1, barre de chat, écran Outils).
- **Mono-utilisateur, Windows** : cohérent avec le périmètre actuel de Swarmify.

**Hors périmètre V1**

- Reprise des conversations de chat après redémarrage au-delà de l'historique persisté par workspace.
- Actions Git, cartes Git et actions hors liste V1 (elles s'ajoutent via le registre, en V2 ou plus tard).
- Réponses vocales (synthèse vocale).
- Choix de modèle IA depuis la barre, et multi-moteurs.
- Thème clair de la barre.
- Dictée en continu (mode « toujours à l'écoute »).
