# Recherche Phase 0 : Design system et page de contrôles

Chaque décision répond à une exigence de [spec.md](./spec.md). Aucun point « NEEDS CLARIFICATION » ne reste ouvert.

## 1. Isolation des thèmes

- **Decision** : les variables de thème (`--ds-*`) sont posées en style inline sur la racine `.ds-page`, avec un attribut `data-theme`. Les palettes sont lues depuis `themes.ts`. `:root` et `App.css` ne sont pas touchés.
- **Rationale** : FR-002 et FR-014 interdisent toute fuite vers l'écran principal. Une variable posée sur `:root` ou `body` changerait l'app entière. Une seule source de palette (`themes.ts`) permet aussi au test de contraste de lire les mêmes valeurs que le rendu.
- **Alternatives considérées** :
  - Classe sur `body` : rejetée, fuit vers l'écran principal.
  - Fichier CSS par thème : rejeté, duplication des règles de contrôles et dérive entre thèmes.
  - CSS-in-JS ou bibliothèque de thème : rejeté, nouvelle dépendance pour un besoin couvert par les variables CSS.
- **Point de vigilance** : `App.css` contient des règles sur des éléments nus (boutons, champs). Elles s'appliquent aussi à la page. `designSystem.css` les neutralise sous `.ds-page` pour les contrôles qu'elle présente.

## 2. Point d'entrée depuis Réglages

- **Decision** : `SettingsScreen` reçoit une prop `onOpenDesignSystem` et affiche un bouton. `ActiveSettings` dans `WorkspaceSwitcher.tsx` garde un état local `designSystemOpen`. Quand il est vrai, il rend `DesignSystemPage` à la place de `SettingsScreen`. Fermer la page rend Réglages.
- **Rationale** : Réglages est déjà piloté par le drapeau `settingsOpen` du store de board. Remplacer le panneau au lieu de l'empiler garde une seule écoute `keydown` (capture) active. `SettingsScreen` et la page ont chacun une écoute Escape, et les empiler ferait fermer les deux.
- **Alternatives considérées** :
  - Empiler la page au-dessus de Réglages : rejeté, conflit d'Escape.
  - Nouveau champ dans le store : rejeté, état purement d'interface, sans besoin de partage.
  - Route ou écran dans `App.tsx` : rejeté, touche l'écran principal (FR-002).
- **Réinitialisation** : quand Réglages se ferme, `designSystemOpen` repasse à faux. La page ne reste pas ouverte à la réouverture.

## 3. Réduction des animations

- **Decision** : chaque animation en boucle est déclarée dans `@media (prefers-reduced-motion: no-preference)`. Sous réduction, les états restent visibles avec une version statique (halo fixe, pas de pulsation).
- **Rationale** : FR-010 et SC-006 demandent l'arrêt des boucles, sans interrupteur propre à la page (clarification Q4). Le pattern existe déjà dans `App.css` (lignes 260, 642, 848, etc.). Une vérification JS avec `matchMedia` ajouterait une deuxième source de vérité.
- **Alternatives considérées** :
  - `matchMedia` en React : rejeté, deux mécanismes pour le même effet.
  - Désactiver toutes les transitions par JS : rejeté, plus de code pour le même résultat.

## 4. Fluidité du thème Néon (60 fps, 9 cartes agent)

- **Decision** : seules `transform` et `opacity` sont animées en boucle. Les halos sont des `box-shadow` statiques. Le jeu de test des cartes agent contient neuf cartes.
- **Rationale** : animer `box-shadow` ou `filter` sur neuf éléments force un repaint à chaque image. Les propriétés composées par le GPU tiennent 60 fps.
- **Alternatives considérées** :
  - Pulsation de `box-shadow` : rejetée, coût de repaint sur chaque carte.
  - `filter: drop-shadow` animé : rejeté, même coût.
- **Vérification** : trace de performance dans le navigateur pendant saisie et défilement (quickstart.md, étape 5).

## 5. Contraste (SC-005)

- **Decision** : `themes.test.ts` calcule le ratio WCAG entre les couleurs de texte et de fond déclarées dans `themes.ts`, et vérifie au moins 4,5:1 pour le texte courant dans les quatre thèmes.
- **Rationale** : le test porte sur un comportement mesurable (le ratio), pas sur une constante. Il casse si quelqu'un modifie une palette.
- **Alternatives considérées** : contrôle visuel seul, rejeté, non reproductible.

## 6. Sens porté par la couleur (FR-011)

- **Decision** : la distinction Claude / Codex et les états d'agent portent toujours un libellé texte, en plus de la couleur. Dans Néon et Sobre clair, la forme ou le libellé restent lisibles si la couleur change.
- **Rationale** : un thème ne doit pas supprimer une information. `DESIGN.md` associe déjà la couleur à Claude et Codex.

## 7. Focus clavier (FR-013)

- **Decision** : `:focus-visible` utilise un token `--ds-focus` par thème. Le contour n'est jamais supprimé.
- **Rationale** : le focus doit rester visible dans les quatre thèmes, y compris Néon où les halos peuvent le masquer.

## 8. Liens visuels (FR-007)

- **Decision** : les liens sont des chemins SVG statiques dans `swarmifyElements.tsx`, sans `@xyflow/react`.
- **Rationale** : la page est un modèle de design, pas un canvas. Réutiliser xyflow la relierait au canvas réel, hors périmètre.

## 9. Icônes

- **Decision** : `lucide-react`, déjà utilisé par l'app.
- **Rationale** : pas de nouvelle dépendance.

## 10. Palette Atelier

- **Decision** : les valeurs viennent de `DESIGN.md` et de `src/App.css` `:root` (`--bg-canvas #0E0E09`, `--accent #FA6232`, `--codex #5B63E6`, etc.).
- **Rationale** : FR-003 demande que Atelier reprenne les valeurs actuelles.
- **Palettes Néon, Sobre clair et Symvibe** : nouvelles, définies dans `themes.ts`. Symvibe reprend les couleurs relevées sur symvibe.com (fond brun chaud, accent orange, focus ambre) ; aucun logo, police ni image du site n'est copié. Elles ne sont pas exportées vers le reste de l'app (FR-014).
