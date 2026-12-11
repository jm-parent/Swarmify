# Scénario de test : revue de PR

Ce document sert de cible à une PR de test. Il permet de vérifier, dans Swarmify :

1. Le lancement d'une revue de PR (orchestrateur et relecteurs, chacun avec un nom affiché).
2. Le rapport de revue affiché à la fin de la revue.
3. La relance d'un contrôle avec des agents libres, sans recréer l'orchestrateur.

## Étapes

- Ouvrir la PR dans Swarmify.
- Affecter la PR à l'équipe de revue (menu « Affecter à »).
- Vérifier que l'orchestrateur et les relecteurs ont un nom affiché.
- Vérifier que le rapport apparaît et que les cartes passent à l'état Inactif.
- Relancer un contrôle et vérifier que l'orchestrateur est réutilisé et que de nouveaux relecteurs sont créés.
