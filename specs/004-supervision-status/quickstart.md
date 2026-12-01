# Guide de validation : bandeau de supervision et états

**Plan** : [plan.md](./plan.md) | **Données** : [data-model.md](./data-model.md) | **Contrats** : [contracts/hooks-and-banner.md](./contracts/hooks-and-banner.md)

## Prérequis

- Branche `feature/supervision` dans le worktree `.worktrees\supervision`.
- Node et npm, Rust et Cargo, pour les dépendances existantes.
- Claude Code et/ou Codex installés et connectés.
- Sur Windows, `$env:CHROME_PATH` n'est pas requis pour ce guide (pas de rendu de vidéo).

## Tests automatisés

Depuis la racine du worktree :

```powershell
npm test                      # Vitest : deriveSupervision, store (focus, collapsed), boardFile (collapsed)
cargo test --manifest-path src-tauri/Cargo.toml   # hooks.rs : parsing, fichiers de signal, fusion et retrait de config
```

Résultat attendu : tous les tests passent. Les cas couverts sont ceux qui échoueraient sans la feature : groupes disjoints, priorité attente > actif, idempotence de l'installation, préservation des entrées tierces, refus d'un JSON invalide.

## Scénarios manuels

### S1. Bandeau et compteurs (US1)

1. Lancer l'app, ouvrir un workspace, lancer deux agents Claude.
2. Lancer le premier agent et le laisser travailler (état « Actif »).
3. Lancer le second agent, puis cliquer dans son terminal. Le premier reste « Actif » : le focus ne change plus rien.
4. **Attendu** : le bandeau en haut à droite affiche 2 actifs et 0 en attente. Les compteurs sont à jour sans rechargement.
5. Laisser un agent finir (`Stop`). **Attendu** : il sort du bandeau et redevient « Inactif ».

### S2. Attente de décision (US1, FR-007)

1. Installer les hooks depuis les réglages de l'app. **Attendu** : `~/.claude/settings.json` contient les entrées avec `--swarmify-hook` et un fichier `settings.json.swarmify-backup` a été créé.
2. Demander à l'agent une action qui exige une permission (par exemple une commande shell hors allowlist).
3. **Attendu** : la carte passe en « En attente » dans la seconde, et le bandeau compte 1 en attente.
4. Répondre à la demande. **Attendu** : la carte repasse en « Actif ».

### S3. Clic dans le bandeau (US2)

1. Zoomer sur le board, puis dépasser la carte de l'agent cible.
2. Cliquer sur son entrée dans le bandeau.
3. **Attendu** : la caméra se centre sur la carte au zoom courant (sans changement de zoom), et le terminal de cette carte reçoit le focus.

### S4. États et repli (US3, US4)

1. Provoquer une erreur de processus (commande qui sort avec un code non nul). **Attendu** : la carte affiche « Erreur » avec forme et texte, pas seulement une couleur.
2. Cliquer sur le bouton replier. **Attendu** : seul l'en-tête reste visible, avec le nom et l'état.
3. Recharger l'app. **Attendu** : la carte est toujours repliée. Son état redevient « Inactif ».
4. Déplier. **Attendu** : le contenu revient tel qu'il était.

### S5. Désinstallation et JSON invalide (hook-config)

1. Désactiver les hooks depuis les réglages. **Attendu** : les entrées `--swarmify-hook` sont retirées, les autres entrées de `settings.json` sont intactes.
2. Corrompre `settings.json` (virgule en trop) puis lancer l'installation. **Attendu** : un message d'erreur lisible, le fichier n'est pas modifié.

### S6. Pas de hook sans carte

1. Lancer `swarmify.exe --swarmify-hook Stop` dans un terminal, sans `SWARMIFY_CARD_ID`.
2. **Attendu** : sortie 0, aucun fichier créé dans `app_data_dir/hooks/`.

## Vérification de la capture des événements Codex

Les noms d'événements Codex sont sourcés depuis la doc (voir research §2). Avant de figer le parseur :

1. Installer les hooks Codex.
2. Déclencher une demande de permission, puis lire le fichier de signal.
3. **Attendu** : `state` = `waiting`. Si rien n'apparaît, vérifier que `hooks.json` est bien chargé (avertissement de démarrage Codex) et noter le résultat dans research §7.

## Critères de sortie

- `npm test` et `cargo test` passent.
- S1 à S6 se déroulent comme attendu.
- Aucun changement n'a été fait dans `~/.claude` ou `~/.codex` sans sauvegarde.
