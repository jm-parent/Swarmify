# Guide de validation : Design system

Parcours pas à pas pour vérifier la feature. Les décisions et l'emplacement des fichiers sont dans [plan.md](./plan.md) et [research.md](./research.md).

## Prérequis

- Dépendances installées (`npm install`, déjà présent).
- Branche `agents/design-system-implementation`.

## 1. Tests unitaires

```powershell
npm test
```

Attendu : les tests de `src/design-system/` (changement de thème, fermeture, contraste), `src/settings/SettingsScreen.test.tsx` (bouton d'ouverture) et les tests existants passent.

## 2. Build de production

```powershell
npm run build
```

Attendu : `tsc` et `vite build` passent. La page est présente dans le build de production (clarification Q2).

## 3. Isolation de l'écran principal (SC-004, FR-015)

```powershell
git diff --name-only
```

Attendu : aucun fichier de `src/App.tsx`, `src/App.css`, `DESIGN.md`, `src/canvas/` ou `src/workspaces/workspaceStore.ts` n'apparaît. Seuls `WorkspaceSwitcher.tsx`, `SettingsScreen.tsx`, son test et les nouveaux fichiers `src/design-system/` et `specs/013-design-system/` sont modifiés.

## 4. Parcours manuel dans l'application

Lancer l'app (`npm run tauri dev`, ou `npm run dev` pour un aperçu navigateur sur http://localhost:1420).

1. Cliquer sur « Réglages ». Le bouton « Design system » est présent (SC-001 : deux actions).
2. Ouvrir la page. Elle s'affiche sur le thème Atelier.
3. Passer sur Néon, Sobre clair, puis Symvibe. Chaque contrôle change immédiatement. Un dialogue ouvert reste ouvert et change de thème (US2).
4. Parcourir Boutons, Champs, Swarmify et Liens visuels. Chaque élément affiche ses états (US3, US4).
5. Appuyer sur Escape. La page se ferme et Réglages revient. Un nouvel Escape ferme Réglages.
6. Fermer Réglages et vérifier que le board n'a pas changé (SC-004).

## 5. Réduction des animations (SC-006, FR-010)

Dans un navigateur sur la page en thème Néon, émuler `prefers-reduced-motion: reduce` (outil `browser_emulate_media`, ou paramètres système Windows « Afficher les animations »).

Attendu : aucune animation en boucle active sur la page. Les états restent visibles.

## 6. Fluidité Néon (SC-007)

Thème Néon, neuf cartes agent affichées. Enregistrer une trace de performance (DevTools, onglet Performance) pendant saisie et défilement.

Attendu : au moins 60 images par seconde. Pas de tâche « Recalculate style » ou « Paint » qui dépasse 16 ms en continu.

## 7. Contraste et focus (SC-005, FR-012, FR-013)

- `npm test` valide le ratio 4,5:1 pour le texte courant.
- Dans chaque thème, parcourir les contrôles au clavier (Tab). Le contour de focus est visible.
