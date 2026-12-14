# Démarrage rapide : valider l'orchestrateur unique et les liens du tableau

Scénarios de validation de bout en bout. Ils servent à vérifier la feature, pas à l'implémenter.

## Prérequis

- Une PR de test ouverte en brouillon avec des erreurs prévues (ex. PR #40 : `src/panier/panier.ts`, quatre erreurs planifiées).
- L'application lancée : `npm run tauri dev` depuis la racine du worktree.
- Compte Git `jm-parent` pour toute action Git.

## Scénario 1 — Un orchestrateur pour tout le cycle (US1, FR-001/002, SC-001)

1. Démarrer la revue de la PR de test.
2. Noter le prénom de l'orchestrateur.
3. Laisser le cycle aller jusqu'à la remise des corrections.
4. Vérifier : le même orchestrateur reprend la main pour le contrôle. Aucun second orchestrateur n'apparaît.

## Scénario 2 — Recrutement des reviewers puis réutilisation (US2, FR-004/007/008/009)

1. Pendant l'analyse, vérifier que les reviewers recrutés ont chacun un prénom unique.
2. Après le verdict, vérifier qu'ils restent dans l'équipe (`libre`, pas retirés).
3. Lancer le contrôle : vérifier qu'un reviewer libre est réaffecté et qu'aucun nouveau n'est recruté.

## Scénario 3 — Devs réutilisés et libérés à la remise (US3, FR-006/010)

1. Lancer une correction avec deux devs.
2. Dès qu'un dev remet sa correction, vérifier qu'il est `libre` sans attendre la fin du cycle.
3. Lancer une seconde correction : vérifier qu'un dev libre est réutilisé avant d'en créer un nouveau.

## Scénario 4 — Testeur et échec bloquant (US4, FR-011/012/020, SC-005)

1. Recruter un testeur et lui faire lancer la suite de tests.
2. Cas 1 : tests qui échouent. Vérifier que le verdict est bloqué, que l'orchestrateur reprend la main et peut recruter un dev.
3. Cas 2 : commande impossible à lancer. Vérifier qu'elle est signalée comme `non_execute`, jamais comme réussie.

## Scénario 5 — Liens sur le tableau principal (US6, FR-013, FR-014, FR-016, SC-004)

1. Lancer une revue de PR : l'orchestrateur est seul sur le tableau, sans groupe reviewer vide.
2. Recruter un premier reviewer : le groupe est créé et relié à l'orchestrateur par un lien visible.
3. Vérifier que le statut de chaque recrue est lisible sur le tableau en moins de 10 s.
4. Vérifier avec `impeccable` avant la revue de code (constitution, passe front).

## Scénario 6 — Blocage réapparaissant (FR-019)

1. Provoquer un blocage, puis l'acquitter avec la croix.
2. Provoquer le même blocage une seconde fois.
3. Vérifier qu'il réapparaît dans le bandeau et que « en attente » est recalculé.

## Scénario 7 — Une seule carte par PR (FR-003, SC-003)

1. Enchaîner analyse, correction et contrôle sur la même PR.
2. Vérifier que le tableau de bord n'affiche qu'une seule carte pour la PR.

## Vérifications automatiques

- Frontend : `npx vitest run` ciblé sur les fichiers modifiés.
- Types : `npx tsc --noEmit` (2 à 3 minutes).
- Backend : `cargo check --locked` dans `src-tauri`, puis `cargo test` ciblé.
