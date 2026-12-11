# Scénario de test : revue de PR

Ce document sert de cible à une PR de test. Il permet de vérifier, dans Swarmify :

1. Le lancement d'une revue de PR (orchestrateur et relecteurs, chacun avec un nom affiché).
2. Le rapport de revue affiché à la fin de la revue.
3. La relance d'une revue avec de nouveaux relecteurs, sans recréer l'orchestrateur.

## Étapes

- Ouvrir la PR dans Swarmify.
- Affecter la PR à l'équipe de revue : clic droit sur la PR dans la liste GitHub, puis choisir l'équipe de revue existante, ou créer l'équipe « Review » si elle n'existe pas (libellé du bouton : « Créer équipe Review ») dans le menu radial.
- Vérifier que l'orchestrateur et les relecteurs ont un nom affiché, dans l'en-tête de leur carte (champ de titre de la carte, `src/canvas/cards/CardFrame.tsx`).
- Vérifier que le rapport apparaît et que les cartes passent à l'état « Inactif » (carte sans exécution en cours ; libellé défini dans `src/canvas/supervision/cardStateView.ts`).
- Relancer une revue et vérifier que l'orchestrateur est réutilisé et que de nouveaux relecteurs sont créés.
