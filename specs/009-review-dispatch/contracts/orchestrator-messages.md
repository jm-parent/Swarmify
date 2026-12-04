# Contrat : messages envoyés à l'orchestrateur

Swarmify envoie ces messages dans le terminal (PTY) de la carte orchestrateur, avec `ptyWrite` sur la session courante de la carte (research.md §2). Ils sont en français. Swarmify ne parse pas ces messages et n'attend pas de réponse textuelle : il ne lit que les fichiers produits. Seule exception : la raison d'un refus de plan est renvoyée une fois à l'orchestrateur (message 3).

## Message 1 : demande de plan

Envoyé une fois, au début de la review (`awaiting_plan`).

Contenu attendu :

- l'identifiant de la review et le dossier absolu `reviews/<reviewId>/`
- la référence de la PR (`owner/repo#number`) et le chemin absolu du worktree, en lecture seule pour les reviewers
- les chemins `pr.md` (titre, description, stats) et `pr.diff` (diff complet), écrits par Swarmify dans le dossier de la review ; les reviewers les lisent avec le worktree, sans shell
- l'ordre d'écriture : d'abord un fichier `briefs/<reviewer>.md` par reviewer, puis `plan.json` en dernier
- chaque fichier est écrit dans un fichier temporaire puis renommé (FR-020) ; un brief existant n'est jamais réécrit (FR-008)
- le format de `plan.json` (renvoi au [contrat](./plan-json.md), pas de copie intégrale)
- le plafond de 4 reviewers
- la règle : une seule commande de build ou de test à la fois, à tout moment, dans le worktree (FR-010)
- l'interdiction de modifier le worktree ou les fichiers suivis (FR-011)
- l'autonomie : aucune question à Jean-Marie, les décisions sont consignées dans le rapport ; l'orchestrateur n'a pas d'outil shell
- le rôle : l'orchestrateur ne fait pas la revue lui-même ; il décrit les reviewers dans `plan.json` (cli `copilot` uniquement), Swarmify les crée et ils lisent chacun leur brief

Contraintes d'envoi :

- une seule ligne, pour que le terminal ne coupe pas le message (à vérifier au runtime, research.md O-3)
- chemins absolus uniquement

## Message 2 : demande de rapport

Envoyé une fois, quand tous les reviewers ont fini et que le check final est passé (`awaiting_report`), et seulement si aucun reviewer n'a échoué (décision de data-model.md).

Contenu attendu :

- le chemin absolu de `reviews/<reviewId>/rapport.md`
- le format fixé par 008 : `#` pour le titre, `##` pour les niveaux `critique`, `majeur`, `mineur`, `suggestion`, `- ` pour les entrées, et `` `chemin:ligne` `` + ` — ` pour la localisation facultative (R-005, [review-folder.md](../../008-pr-report-card/contracts/review-folder.md))
- l'instruction de lire `findings/<reviewer>.md` pour chaque reviewer, et `memory.md` si présent
- la fin attendue : l'orchestrateur n'écrit rien d'autre que `rapport.md` (FR-017)

Swarmify ne vérifie que l'écriture et la validité du format. Le contenu technique reste à la charge de l'orchestrateur.

## Message 3 : refus de plan

Envoyé une seule fois, quand un plan est refusé. La review passe en `error` : aucun nouveau plan n'est attendu.

Contenu attendu :

- l'identifiant de la review
- la raison du refus, telle qu'écrite dans `review.json.errorReason` (français)

Contrainte d'envoi : une seule ligne, comme les autres messages.

## Ce que Swarmify n'envoie pas

- Aucun message de dispatch vers les reviewers : chacun reçoit son brief par `terminal.startCommand` (FR-006).
- Aucun message de clôture : Clore est une action locale (FR-021).
