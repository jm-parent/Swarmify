# Démarrage rapide : Correction et fusion de PR (spec 012)

Vérifier le flow sur une PR de test, sans attendre la fin de l'implémentation complète.

## Prérequis

- Compte Git `jm-parent` actif (`gh auth status`).
- Une PR de test avec un rapport de review qui contient au moins un constat `bloquant` et un `mineur`.
- Un fichier `.swarmify/correction.json` sur la branche de base, si le build ou les tests ne se détectent pas.

## Scénario 1 : correction nominale

1. Ouvrir la carte de la PR dans Swarmify. Le rapport de review est affiché.
2. Lancer la correction. Le triage doit lister les deux constats, avec le `bloquant` en tâche et le `mineur` hors périmètre.
3. Attendre la fin du cycle. La carte passe à `terminée`, le commit porte `[dev: <nom-agent>]`.
4. Vérifier : `git log -1 --format=%s` sur la branche de correction, et l'absence de force-push (`git reflog`).

## Scénario 2 : arrêt sur zone sensible

1. Préparer une tâche qui modifie `package.json`.
2. Lancer la correction. Le cycle doit s'arrêter avec l'état `arrêtée` et un rapport sur la carte. Aucune alerte ne doit apparaître dans le bandeau de supervision (FR-025 : un arrêt reste un rapport).

## Scénario 3 : alerte de décision après échec

1. Faire échouer les tests sur la branche corrigée.
2. Vérifier : un retry après `retryDelayMs`, puis une alerte `decision` dans le bandeau si l'échec persiste.

## Scénario 4 : redémarrage pendant une correction

1. Lancer une correction, puis fermer Swarmify pendant l'état `en cours`.
2. Au redémarrage, l'état doit être `interrompue`, avec une alerte. Le triage et les tâches terminées sont conservés dans `correction.json`.

## Vérifications automatiques

```powershell
cd src-tauri; cargo test
cd ..; npx vitest run src/canvas/reviews src/canvas/supervision
npm run build
```
