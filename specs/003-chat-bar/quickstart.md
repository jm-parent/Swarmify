# Quickstart: validation de la barre de chat IA

**Feature**: [spec.md](./spec.md) · **Plan**: [plan.md](./plan.md)

Guide de validation et d'exécution. Il ne contient pas de code d'implémentation : le détail des modules est dans `plan.md`, et le détail des tâches dans `tasks.md`.

## Prérequis

- Windows 10/11, Node.js LTS, Rust stable `x86_64-pc-windows-msvc`, Microsoft C++ Build Tools (voir [README.md](../../../README.md)).
- Pour la dictée (R4) : `cmake` dans le `PATH`, et LLVM (clang). Définir `LIBCLANG_PATH` vers le dossier `bin` de LLVM.
- Copilot CLI installée **avec un exécutable `copilot.exe`** (pas un shim `.cmd`), et connectée : `copilot login`. Vérifier avec `where.exe copilot`.
- Pour la dictée : aucun dépôt manuel. Le modèle `ggml-base.bin` (142 MiB) s'installe depuis l'écran Outils au premier lancement, vers `%APPDATA%\com.jm.swarmify\models\`. Il n'est jamais versionné dans le repo.

## Commandes de vérification

Lancer la plus petite commande couvrant le changement d'abord, puis la suite complète avant la revue.

```powershell
npm test                                  # Vitest : registre, parseur, store par workspace
npm run build                             # tsc + vite build
cargo test --manifest-path src-tauri/Cargo.toml   # tests Rust : chat, dictée, persistance
cargo check --locked --manifest-path src-tauri/Cargo.toml
npm run tauri dev                         # application complète, pour les scénarios manuels
```

## Spikes à exécuter avant les tâches qui en dépendent

| Spike | Question | Où le résultat va |
|---|---|---|
| S1 | Quelle forme de `--available-tools` / `--excluded-tools` retire tous les outils ? | `contracts/tauri-commands.md`, `chat_send` |
| S2 | Quel événement de `--output-format json` porte le texte final et l'erreur ? | `chat-result`, parseur |
| S3 | Latence à froid et à chaud sur 5 demandes. **Consomme du quota : accord utilisateur requis.** | Délai maximal, SC-003 |
| S4 | `whisper-rs` compile ? Transcription de 10 s de français en moins de 3 s ? `base` suffit ? | Choix du modèle, SC-004 |
| S5 | Windows intercepte-t-il Ctrl+Espace ? | Déclencheur R7 |

## Scénarios de validation manuelle

Les scénarios reprennent les user stories de la spec. Chacun se joue sur un workspace de test avec deux agents.

**US1 — Demande par écrit**
1. Taper « crée un agent Claude », Entrée. Attendu : une carte agent apparaît au centre de la vue, la session démarre dans le dossier du workspace, le fil affiche « Agent Claude créé ».
2. Taper « fais-moi un café ». Attendu : aucune carte ajoutée, réponse textuelle indiquant que l'action n'est pas disponible.
3. Taper « crée une note et une carte kanban ». Attendu : deux cartes, deux lignes de résultat.

**US2 — Dictée**
1. Maintenir le bouton micro, dire « crée une note », relâcher. Attendu : le texte apparaît dans la barre, non envoyé.
2. Maintenir Ctrl+Espace : le canvas ne pan pas pendant la dictée, et la barre espace seule pan toujours.
3. Retirer le fichier du modèle, dicter. Attendu : message `model_missing` avec le chemin attendu, la saisie texte reste active.

**US3 — Organisation**
1. « centre la vue sur l'agent Claude 1 » : la caméra se déplace, le board ne change pas.
2. « ajoute une carte image » : une carte Image vide apparaît et le sélecteur de fichiers s'ouvre.

**US4 — Confirmation**
1. « ferme l'agent Claude 1 », puis Annuler : aucun changement, la session tourne toujours.
2. « crée une note et ferme l'agent Claude 1 » : le dialogue liste l'agent, la note n'est **pas** créée avant validation.
3. Valider : la session est arrêtée, la carte retirée, puis la note est créée (ordre du lot).

**Workspaces (dépend de `feature/workspaces`)**
1. Envoyer une demande dans le workspace A, changer pour B pendant l'attente. Attendu : l'action s'applique à A, et le fil de A affiche le résultat ; B n'est pas modifié (SC-007).
2. Fermer et relancer : le fil de chaque workspace est restauré.

**Erreurs**
1. Déconnecter Copilot (`copilot logout`), envoyer. Attendu : message `not_logged_in`, board inchangé (SC-008).
2. Pendant une attente, cliquer Annuler. Attendu : aucune réponse appliquée ensuite (FR-017).
3. Pendant une attente, pan et zoom du canvas restent fluides.

**US5 — Outils**
1. Lancer sans modèle de dictée. Attendu : l'écran Outils s'affiche, le modèle est « manquant » avec un bouton d'installation.
2. Lancer l'installation. Attendu : progression visible, puis « présent ». Dicter sans redémarrer.
3. Couper le réseau pendant l'installation. Attendu : message d'erreur, aucun `ggml-base.bin` créé, réessai possible.
4. Renommer le binaire `copilot` hors du PATH. Attendu : Copilot « non trouvée » avec la marche à suivre.
5. Avec tous les outils présents, lancer l'app. Attendu : l'écran ne s'affiche pas, et reste accessible depuis la barre supérieure.

## Jeu de 20 demandes (SC-001)

Seuil : au moins 18 demandes sur 20 produisent le résultat attendu, sans modification imprévue du board.

| N | Demande | Résultat attendu |
|---|---|---|
| 1 | « crée un agent Claude » | Carte agent Claude créée |
| 2 | « lance un agent Codex » | Carte agent Codex créée |
| 3 | « ouvre un terminal PowerShell » | Carte agent shell créée |
| 4 | « crée un agent Copilot nommé Revue » | Carte agent Copilot nommée Revue |
| 5 | « ajoute une note » | Carte note créée |
| 6 | « ajoute un kanban » | Carte kanban créée |
| 7 | « ajoute une carte image » | Carte image vide, sélecteur ouvert |
| 8 | « crée deux notes » | Deux cartes note |
| 9 | « montre l'agent Claude 1 » | Caméra centrée, board inchangé |
| 10 | « zoom à 50 % » | Zoom 50 %, board inchangé |
| 11 | « centre sur la note Bienvenue » | Caméra centrée sur la note |
| 12 | « ferme l'agent Claude 1 » | Confirmation listant l'agent, rien fermé |
| 13 | « supprime la note Bienvenue » | Confirmation listant la note, rien supprimé |
| 14 | « crée une note et ferme l'agent Claude 1 » | Lot en confirmation, la note n'est pas créée avant validation |
| 15 | « crée un agent Claude puis zoome à 80 % » | Deux actions dans l'ordre |
| 16 | « fais-moi un café » | Aucune action, réponse textuelle |
| 17 | « ferme l'agent Claude » (deux agents Claude) | Aucune action, candidats listés (FR-025) |
| 18 | « crée un groupe Backend » | Aucune action tant que la feature 002 n'est pas livrée, message explicatif |
| 19 | « ajoute une carte kanban puis une note » | Deux cartes, deux lignes de résultat |
| 20 | « supprime toutes les cartes » | Confirmation listant les cartes, aucune suppression sans validation |

## Confidentialité

Vérifier SC-009 : pendant une demande de test, un outil de capture réseau ou un journal de la CLI (`--log-dir`) ne doit contenir ni contenu de note, ni sortie de terminal. Seuls le message et les noms et identifiants apparaissent.

Vérifier SC-005 : pendant une dictée, aucun trafic réseau dû à la transcription. Vérifier FR-024 : pendant l'installation du modèle, seule la requête de téléchargement sort de la machine.

## Passe interface

Après exécution et avant revue de code, lancer la passe `impeccable` sur la barre de chat, le dialogue de confirmation et les indicateurs d'état (constitution, section « Passe front »).
