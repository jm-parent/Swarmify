# Recherche : roster d'agents recrutés (015)

Chaque point suit le format Décision / Justification / Alternatives. Les chemins sont relatifs à la racine du repo.

## 1. Stockage du roster

**Décision** : le roster n'a pas de stockage propre. Il est dérivé des cartes agent du board (`CardData` avec `type: "agent"`), persisté avec le board existant via `save_board` / `load_board` (`src-tauri/src/persistence.rs:125`, `:131`). Les champs de personne (`personId`, `assignment`, `role`, `statusLine`) s'ajoutent à `CardData` (`src/canvas/types.ts`, ~ligne 100). L'état terminal réutilise le champ `status` existant (`CardStatus`, `src/canvas/types.ts:15`, `:101`) : pas de nouveau champ.

**Justification** : supprimer une carte supprime la personne (clarification de la spec). Une seconde source de vérité (table SQLite ou JSON séparé) devrait être synchronisée avec le board à chaque suppression, ce qui crée une incohérence possible. Le board est déjà sauvegardé par workspace (`write_board` avec `workspace_id`, `persistence.rs:54`).

**Alternatives rejetées** :
- Table SQLite `roster` (`open_db`, `persistence.rs:36`) : ajoute un schéma et une migration pour une donnée qui vit déjà avec les cartes.
- Fichier JSON `roster.json` dans le dossier du workspace : deux écritures à garder cohérentes avec le board.

## 2. Suffixe quand le pool est épuisé (« Léo 2 »)

**Décision** : `pickAgentName` (`src/canvas/agentNames.ts:23`) renvoie un prénom libre. Si le pool est vide, il renvoie `<prénom> <n>` avec le plus petit `n >= 2` non pris. Le nom affiché garde ses accents et son espace.

**Justification** : la règle FR-012 de la spec. Le code actuel retombe sur le pool complet sans suffixe (`agentNames.ts:26`), ce qui donne deux agents « Louise ».

**Point bloquant trouvé** : `is_valid_reviewer_name` (`src-tauri/src/reviews.rs:94`) appelle `is_valid_id` (`reviews.rs:76`), qui n'accepte que des octets ASCII alphanumériques, `-` et `_`. Un nom comme « Léo 2 », « Théo » ou « Raphaël » est donc rejeté dès qu'il sert d'identifiant de fichier. Le pool actuel contient plusieurs prénoms accentués (`agentNames.ts`, ex. « Théo », « Raphaël », « Leïla »).

**Conséquence (voir point 3)** : le nom affiché et l'identifiant stable sont deux champs distincts. Seul l'identifiant touche le système de fichiers et la validation Rust.

**Alternatives rejetées** :
- Assouplir `is_valid_id` pour accepter Unicode : élargit une validation de sécurité (noms de dossiers Windows) pour un besoin cosmétique.
- Remplacer les accents dans le pool : perd le nom choisi par l'utilisateur.

## 3. Identifiant stable et nom affiché

**Décision** : chaque personne a un `personId` ASCII stable, généré une fois à la création de la carte (slug du nom sans diacritiques, minuscules, suffixe `-2` pour les doublons, ex. `leo-2`). Les fichiers de contrat utilisent ce `personId` : `briefs/<personId>.md`, `findings/<personId>.md`, `status/<personId>.md`, `logs/<personId>.log`. Le nom affiché n'entre jamais dans un chemin.

**Justification** : la clarification de la spec (« utilise un identifiant stable ») et la contrainte du point 2. Aujourd'hui `dispatch_agent` (`src-tauri/src/review_correction.rs:645`) construit `briefs/{name}.md` à partir du nom : un renommage ou un nom accentué casserait le contrat.

**Alternatives rejetées** :
- Utiliser le prénom comme identifiant : bloqué par `is_valid_id` et change le contrat à chaque renommage.
- UUID : stable, mais illisible dans les dossiers de revue que l'utilisateur ouvre.

## 4. Journal CLI `logs/<personId>.log`

**Décision** : le thread lecteur du PTY (`src-tauri/src/pty.rs`, thread `spawn` à la ligne 112 qui émet `pty-output`) écrit aussi les octets bruts dans `logs/<personId>.log`. Le chemin est passé à `pty_spawn` (paramètre optionnel). L'écriture passe par un helper `append_capped` du nouveau module `src-tauri/src/agent_log.rs`, partagé avec la commande Tauri qui écrit les lignes de changement de statut (FR-009).

**Limite de taille** : 1 Mio par personne. Quand le fichier dépasse 2 Mio, on garde les derniers 1 Mio (les lignes les plus anciennes sont retirées). Le seuil de 2 Mio évite de réécrire le fichier à chaque octet. Valeurs constantes dans `agent_log.rs`, à ajuster après essai.

**Justification** : aucun journal disque n'existe aujourd'hui (le PTY ne bufferise que pour l'émission). Le thread lecteur voit tout le flux sans passer par le front. La taille limite est décidée ici, comme la spec le demandait.

**Pourquoi pas le front** : le front ne voit que les événements `pty-output` d'une carte montée (l'`AgentCard` monte xterm). Une carte démontée perdrait sa sortie.

**Alternatives rejetées** :
- Écrire le journal depuis `AgentCard.tsx` via `pty-output` : perd la sortie tant que la carte n'est pas montée.
- Journal SQLite : une ligne par chunk, bien plus de I/O et une purge plus complexe.

**Conséquence** : le journal contient des séquences ANSI. La modale les retire à l'affichage. Les octets bruts sont gardés pour ne rien perdre.

## 5. Fichier de statut `status/<personId>.md`

**Décision** : le prompt de démarrage de chaque reviewer et dev (`startCommand`, `src/chat/commands.ts:383` et `:417`) demande d'écrire `status/<personId>.md` à chaque changement d'étape. Le front lit ce fichier à l'aide du mécanisme de suivi existant (`src/canvas/reviews/reviewerTracking.ts`, `correction/devCards.ts` `watchDevCard`).

**Justification** : l'agent est un CLI qui écrit déjà ses constats et résultats dans des fichiers (`findings/`, `results/`). C'est le même canal.

**Non vérifié** : si le CLI écrit ce fichier de façon fiable, et si le suivi existant surveille ce dossier. À valider par un test manuel en phase d'implémentation. Si ça échoue, la carte affiche la ligne neutre (FR-018, clarification).

**Alternatives rejetées** :
- Lire le flux PTY pour deviner l'état : fragile, dépend du format de sortie de chaque CLI.

## 6. Réutilisation d'un agent libre dans un cycle

**Décision** : réutiliser le mécanisme `pendingLaunch` déjà présent dans `CardData` (`src/canvas/types.ts:~121`, « Relance la carte avec son rôle orchestrateur (agent réutilisé) »). Avant de créer une carte, le dispatch cherche dans le roster une carte au statut libre et la relance avec le nouveau rôle, en gardant `sessionId` et l'historique CLI.

**Justification** : le mécanisme existe déjà pour l'orchestrateur. Il étend le cas aux reviewers, aux devs et à l'architecte.

**Alternatives rejetées** :
- Nouveau type de carte « recrue » : duplique `add_reviewer` et `add_correction_agent` (`src/chat/commands.ts:346`, `:390`).

## 7. Menu radial sur la carte

**Décision** : réutiliser `RadialMenu` (`src/canvas/RadialMenu.tsx`, composant ~ligne 82), déjà utilisé par `Board.tsx` (~ligne 461) et `cards/GroupCard.tsx` (~ligne 209). Les entrées de la carte agent sont « Voir le brief » et « Voir l'historique CLI ».

**Justification** : demande explicite de l'utilisateur : « c'est le même genre de menu radial qu'un clic droit dans le workspace ».

**Alternatives rejetées** :
- Menu contextuel en liste : écarté par l'utilisateur.

## 8. Premier dispatch : noms tirés du pool

**Décision** : `initial_dispatch_plan` (`src-tauri/src/review_correction.rs:658`) reçoit les `personId` de l'orchestrateur et de l'architecte, tirés du roster, au lieu des littéraux `"orchestrateur"` (`:668`) et `"architecte"` (`:669`). Les tests qui écrivent `write_brief(&dir.0, "orchestrateur")` sont mis à jour.

**Justification** : FR-004. Le nom littéral est le rôle, pas une personne.

## Décisions prises par l'utilisateur

- Les devs sont réutilisés d'un cycle à l'autre, comme les reviewers. Un dev libre reprend le travail au contrôle ou à la correction suivante. Aujourd'hui `devCards.ts` ne réutilise aucun dev : c'est un travail d'implémentation nouveau.
- Journal par personne : 1 Mio conservés, réécriture au-delà de 2 Mio, les lignes les plus anciennes sont supprimées.

## Points ouverts (non bloquants pour le plan)

- Le texte des prompts (`startCommand`, prompt de plan) doit-il dépasser la limite de longueur d'un argument CLI sur Windows ? Réponse (T035) : non, ces textes ne passent pas par argv. Le plan (`sendLine`, `reviewDispatch.ts`) et les `startCommand` (`submitCommand`, `AgentCard.tsx`) sont écrits dans le PTY, sans troncature (`cleanLine`). Reste à vérifier à l'exécution que le CLI accepte un prompt de plusieurs milliers de caractères.
