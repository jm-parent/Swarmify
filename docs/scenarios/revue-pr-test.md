# Scénario de test : revue de PR

Ce document sert de cible à une PR de test. Il permet de vérifier, dans Swarmify :

1. Le lancement d'une revue de PR (orchestrateur et relecteurs, chacun avec un nom affiché).
2. Le rapport de revue affiché à la fin de la revue.
3. La relance d'un contrôle avec de nouveaux relecteurs, sans recréer l'orchestrateur.

## Étapes

- Ouvrir la PR dans Swarmify.
- Affecter la PR à l'équipe de revue : clic droit sur la PR dans la liste GitHub, puis choisir l'équipe de revue (ou « Créer équipe Review ») dans le menu radial. Pour réutiliser un agent copilot existant comme orchestrateur, il doit être posé dans l'équipe avant l'affectation ; sinon Swarmify en ajoute un à l'équipe.
- Vérifier que l'orchestrateur et les relecteurs ont un nom affiché.
- Vérifier que le rapport (version actuelle : carte `pr-report`) apparaît et que les cartes passent à l'état Inactif. La carte de rapport ne passe à « done » qu'après écriture de `rapport.md` et `commentaires.json`.
- Relancer un contrôle et vérifier que l'orchestrateur est réutilisé et que de nouveaux relecteurs sont créés.
  - Note : le moyen de relancer un contrôle depuis l'interface reste à confirmer. Aucun bouton « Relancer » ne vise une revue de contrôle de PR dans le code (`AgentCard.tsx`, `CorrectionReport.tsx`, `SupervisionBanner.tsx`).
