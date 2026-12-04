# Quickstart : valider la publication des commentaires (011)

Scénario de validation de bout en bout. Les formats sont dans [data-model.md](./data-model.md) et [contracts/](./contracts/). Rien ici n'est du code d'implémentation.

## Prérequis

- Une review terminée sur une PR ouverte d'un dépôt `jm-parent/Swarmify`, lancée depuis l'app avec « Affecter à » (spec 009).
- `gh auth status` affiche le compte `jm-parent` actif, avec le scope `repo`.
- `npm run tauri dev` lancé sur la branche de travail.
- Une PR de test ouverte, sans fork, et une PR fermée ou fusionnée pour le cas de refus.

## Étape 1 : préparer un `commentaires.json` de test

Dans le dossier de la review, écrire à la main un fichier avec trois entrées :

1. une entrée valide sur une ligne présente dans `pr.diff` côté nouveau (placement `inline`) ;
2. une entrée valide sur une ligne hors diff (placement `general`) ;
3. une entrée invalide : `reviewer` inconnu, ou `path` avec `..`.

Résultat attendu : la carte « Rapport de revue » affiche deux propositions en `en attente` et une entrée rejetée avec sa raison. Le rapport `.md` reste affiché (FR-004, FR-018).

## Étape 2 : publication unique

1. Cliquer sur « Publier » de l'entrée inline.
2. Vérifier sur GitHub : un seul commentaire, rattaché à la ligne et au commit relu.
3. L'état passe à `publiée` avec un lien. Le lien ouvre le commentaire (FR-007, FR-008).

## Étape 3 : double clic

Cliquer deux fois vite sur « Publier » d'une autre proposition.

Résultat attendu : un seul commentaire sur GitHub (FR-010).

## Étape 4 : redémarrage

Fermer l'app pendant une publication en cours (ou simuler une interruption), puis relancer.

Résultat attendu : l'état `en cours` devient `échec` avec « interrompue ». Aucune republication automatique (FR-012). « Réessayer » publie alors une seule fois.

Risque connu de doublon (R7, choix A, accepté) : si Swarmify s'interrompt après l'acceptation par GitHub et avant l'écriture de `publiée`, la proposition reste `échec` « interrompue » alors que le commentaire existe sur GitHub. « Réessayer » publie alors un second commentaire. Les publications interrompues ne sont jamais republiées automatiquement. Vérifier ce cas à la main sur la PR de test et le signaler dans le guide utilisateur.

## Étape 5 : refus avant appel GitHub

1. Sur une PR fermée ou fusionnée, cliquer sur « Publier ».
2. Vérifier : message explicite, état inchangé, aucun commentaire sur GitHub (FR-013).
3. Sur une PR venant d'un fork, même vérification (FR-016).
4. Sur une proposition dont le corps dépasse 65 536 caractères (limite indicative, R10), le refus intervient avant tout appel GitHub : message explicite, état inchangé.

## Étape 6 : tête déplacée

Pousser un commit sur la branche de la PR après la revue, puis cliquer sur « Publier ».

Résultat attendu : avertissement visible, publication faite sur le commit relu, sans blocage (FR-015).

## Étape 7 : rejet

Cliquer sur « Rejeter » d'une proposition `en attente`. Elle passe à `rejetée`, final, et n'apparaît plus dans les actions de publication. Aucun appel GitHub (FR-011).

## Étape 8 : régression

- Relancer les tests Vitest et Rust existants du module `reviews` et `reports`.
- Vérifier que le rapport local et la carte d'activité de la spec 009 ne changent pas (FR-018).

## Critères de sortie

Les étapes 1 à 8 passent. Les SC-001 à SC-006 de [spec.md](./spec.md) sont vérifiés.
