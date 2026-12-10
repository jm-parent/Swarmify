# Scénario de test : revue de PR

Ce document sert de cible à une PR de test. Il permet de vérifier, dans Swarmify :

1. Le lancement d'une revue de PR (orchestrateur et relecteurs nommés).
2. Le rapport de revue affiché à la fin de la revue.
3. La relance d'un contrôle avec des agents libres, sans en recréer.

## Étapes

- Ouvrir la PR dans Swarmify.
- Lancer la revue.
- Vérifier que l'orchestrateur et les relecteurs ont un prénom distinct.
- Vérifier que le rapport apparaît et que les cartes passent à l'état libre.
