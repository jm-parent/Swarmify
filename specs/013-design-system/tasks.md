# Tasks: Design system et page de contrôles

**Input**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [quickstart.md](./quickstart.md)

**Prerequisites**: plan.md (requis), spec.md (requis pour les user stories). Pas de `contracts/` : la feature n'expose aucune interface externe.

**Tests** : TDD pour la logique. La constitution (`.specify/memory/constitution.md`) impose TDD dans l'exécution Superpowers, et l'utilisateur a validé ce choix : les tests de thèmes et de contraste (T004) et le comportement de la page (T011) sont écrits et en échec avant leur implémentation (T003, T007). Les tests de rendu des sections (T020, T023) suivent leurs tâches.

**Organization**: les tâches sont groupées par user story pour qu'une story puisse être livrée et testée seule.

**Branche** : `agents/design-system-implementation` (branche git réelle ; le script SpecKit affiche `013-design-system`, à ignorer).

## Format : `[ID] [P?] [Story] Description`

- **[P]** : parallélisable (fichiers différents, aucune dépendance sur une tâche non finie)
- **[Story]** : US1 à US5, uniquement dans les phases de user story
- Chemins exacts dans la description

Note : la plupart des tâches d'interface modifient `sections.tsx` ou `designSystem.css`. Elles sont donc séquentielles et ne sont pas marquées [P]. Chaque tâche de section écrit elle-même les règles CSS de ses états dans `designSystem.css`, et ses états sont listés explicitement.

---

## Phase 1 : Setup (infrastructure partagée)

**Purpose** : vérifier la base avant toute modification

- [ ] T001 Lancer `npm test` et `npm run build` sur la branche `agents/design-system-implementation` avant toute modification, et noter les échecs préexistants (aucun fichier modifié)
- [ ] T002 [P] Rechercher dans `src/App.css` les sélecteurs d'éléments nus (`button`, `input`, `select`, `textarea`, `a`, `label`) qui fuiraient dans `.ds-page`. Résultat transmis à T005

---

## Phase 2 : Foundational (prérequis bloquants)

**Purpose** : le modèle de thème, le shell de la page et les placeholders que toutes les stories utilisent

**⚠️ CRITIQUE** : aucune user story ne commence avant la fin de cette phase

- [ ] T003 Dépend de T004 (test écrit et en échec d'abord). Créer `src/design-system/themes.ts` : `ThemeId` (`"atelier" | "neon" | "sobre" | "symvibe"`), `PaletteToken` (`bg`, `surface`, `text`, `textMuted`, `accent`, `accentText`, `codex`, `codexText`, `focus`, `border`, `glow`), `ThemeDefinition` (`id`, `label`, `description`, `motion`, `palette`), tableau `THEMES` (Atelier `discret`, Néon `expressif`, Sobre clair `discret`, Symvibe `expressif`) et `themeToCssVars(theme)` qui retourne les `--ds-<token>`. Palette Atelier : valeurs de `DESIGN.md` et de `:root` dans `src/App.css` (par exemple `--bg-canvas #0E0E09`, `--accent #FA6232`, `--codex #5B63E6`). Contraintes : `id` ∈ {"atelier", "neon", "sobre", "symvibe"} ; `motion` ∈ {"discret", "expressif"} ; chaque thème déclare exactement les mêmes clés `PaletteToken` ; `codexText` est une teinte Codex plus claire que `codex`, qui atteint 4,5:1 sur `bg` et `surface` (T004 le vérifie) ; `glow` vaut `transparent` hors Néon
- [ ] T004 Écrire en premier, avant T003 (TDD). Créer `src/design-system/themes.test.ts` : (a) tous les thèmes ont les mêmes clés de palette ; (b) `text`, `textMuted`, `accentText` et `codexText` atteignent un ratio WCAG d'au moins 4,5:1 sur `bg` et `surface` dans chaque thème (SC-005, FR-012)
- [ ] T005 Créer `src/design-system/designSystem.css` : toutes les règles sous `.ds-page`, mise en page de base, consommation des seules variables `var(--ds-*)`, et réinitialisation sous `.ds-page` des règles d'éléments nus listées par T002 pour qu'elles n'atteignent pas les contrôles de la page. Règle de retour à la ligne : les libellés longs se retournent (`overflow-wrap: anywhere`) sans déborder de leur conteneur. Dépend de T002 et T003
- [ ] T006 [P] Créer deux placeholders : `src/design-system/sections.tsx` exporte `ControlSections` (retourne `null`), et `src/design-system/swarmifyElements.tsx` exporte `SwarmifyElements` (retourne `null`). Remplis en US3 et US4
- [ ] T007 Créer `src/design-system/DesignSystemPage.tsx` : prop `{ onClose: () => void }` ; état `themeId` initialisé à `"atelier"`, non persisté (clarification Q1) ; racine `<div className="ds-page" data-theme={themeId} style={themeToCssVars(theme)}>` ; en-tête avec titre et description du thème ; sélecteur avec un bouton par entrée de `THEMES` (libellé visible, `aria-pressed`) ; rend `<ControlSections />` puis `<SwarmifyElements />` ; Escape ferme via un écouteur `keydown` sur `window` en phase de capture avec `stopPropagation`, comme `src/settings/SettingsScreen.tsx`. Dépend de T003, T005, T006 et T011 (test écrit avant)

**Checkpoint** : shell, thèmes et placeholders en place. Les stories peuvent commencer.

---

## Phase 3 : User Story 1 - Ouvrir la page depuis les Réglages (Priority: P1) 🎯 MVP

**Goal** : un bouton dans Réglages ouvre la page, qui se ferme pour revenir à Réglages

**Independent Test** : depuis Réglages, cliquer sur le bouton, vérifier la page, la fermer et vérifier que Réglages est intact

- [ ] T008 [US1] Modifier `src/settings/SettingsScreen.tsx` : ajouter la prop `onOpenDesignSystem: () => void` et un bouton « Design system » dans le panneau qui l'appelle. Aucune garde `import.meta.env.DEV` (clarification Q2 : visible en production). Réutiliser les classes de bouton existantes
- [ ] T009 [US1] Modifier `src/workspaces/WorkspaceSwitcher.tsx`, composant `ActiveSettings` : état local `designSystemOpen` (faux par défaut). Quand il est faux, rendre `SettingsScreen` avec `onOpenDesignSystem` qui le passe à vrai ; quand il est vrai, rendre `DesignSystemPage` avec `onClose` qui le repasse à faux. Réinitialisation : quand Réglages se ferme, `designSystemOpen` repasse à faux. Si `ActiveSettings` reste monté après la fermeture, remettre l'état à faux explicitement dans le handler de fermeture ; s'il se démonte, l'état disparaît avec lui. Dépend de T007 et T008
- [ ] T010 [US1] Modifier `src/settings/SettingsScreen.test.tsx` : cas où un clic sur le bouton « Design system » appelle `onOpenDesignSystem` une fois. Dépend de T008

**Checkpoint** : US1 utilisable seule : Réglages → page → fermeture → Réglages.

---

## Phase 4 : User Story 2 - Changer de thème (Priority: P1)

**Goal** : le choix d'un thème met à jour toute la page immédiatement ; Néon et Symvibe affichent lumières et animations, les autres thèmes restent sobres

**Independent Test** : ouvrir la page, passer d'un thème à l'autre, vérifier que chaque contrôle reflète le thème

- [ ] T011 [US2] Créer `src/design-system/DesignSystemPage.test.tsx` (jsdom, même rendu que `SettingsScreen.test.tsx`), écrit avant T007 (TDD) : (a) la page s'ouvre sur `data-theme="atelier"` ; (b) cliquer sur Néon passe `data-theme="neon"` et `--ds-accent` prend la valeur de Néon, sans démontage ; (c) Escape appelle `onClose` ; (d) changer de thème pendant une animation Néon ne démonte pas la page (même nœud DOM, aucune classe d'animation orpheline). Doit échouer avant T007, passe après T007
- [ ] T012 [US2] Modifier `src/design-system/designSystem.css` : sous `.ds-page[data-motion="expressif"]` (Néon et Symvibe), halos statiques en `box-shadow` avec `var(--ds-glow)`. Les animations en boucle n'animent que `transform` et `opacity`, et sont enveloppées dans `@media (prefers-reduced-motion: no-preference)` (research §3 et §4). Atelier et Sobre clair : aucun halo ni animation décorative (FR-009, FR-010). Dépend de T003 et T005
- [ ] T013 [US2] Modifier `src/design-system/sections.tsx` : ajouter une section « Animations » qui montre le rythme de chaque thème (discret ou expressif), chaque boucle étant sous la garde reduced-motion de T012. Dépend de T006 et T012

**Checkpoint** : US2 testable seule : changement de thème, Néon animé, autres thèmes sobres, boucles arrêtées sous réduction des animations.

---

## Phase 5 : User Story 3 - Voir chaque contrôle dans tous ses états (Priority: P2)

**Goal** : chaque famille de contrôles de FR-005 apparaît avec ses états

**Independent Test** : parcourir les sections et vérifier que chaque contrôle affiche ses états dans le thème courant

- [ ] T014 [US3] Modifier `src/design-system/sections.tsx` : section Boutons, variantes primaire, fantôme, pilule et icône, chacune en états `repos`, `survol`, `focus`, `actif`, `désactivé`. Utiliser les pseudo-classes réelles et des classes de démonstration statiques (`.is-hover`, `.is-focus`, `.is-active`) pour voir chaque état sans interaction. Écrit les règles de ces états dans `designSystem.css`. Dépend de T006 et T012
- [ ] T015 [US3] Modifier `src/design-system/sections.tsx` : section Champs, saisie et zone de texte en états `repos`, `survol`, `focus`, `actif`, `désactivé` et `erreur` (FR-008). Écrit les règles de ces états dans `designSystem.css`. Dépend de T014
- [ ] T016 [US3] Modifier `src/design-system/sections.tsx` : section Sélection : toggle (`role="switch"`), case à cocher, groupe radio, select et menu, onglets, chacun en `repos`, `survol`, `focus`, `actif`, `désactivé`. Dépend de T015
- [ ] T017 [US3] Modifier `src/design-system/sections.tsx` : section Badges et chips en états `repos`, `survol` (chips cliquables), `focus`, `actif` (chip sélectionné) et `désactivé`, plus les statuts d'agent (en cours, terminé, erreur). Chaque statut porte un texte, jamais la couleur seule (FR-011). Écrit les règles de ces états dans `designSystem.css`. Dépend de T016
- [ ] T018 [US3] Modifier `src/design-system/sections.tsx` : sections Cartes (états `repos`, `survol`, `focus`, `actif`, `désactivé`) et Dialogues / popovers (états `fermé`, `ouvert`, `focus`). Le dialogue est contrôlé par l'état React de la page, pour rester ouvert au changement de thème (US2, scénario 3). Écrit les règles de ces états dans `designSystem.css`. Dépend de T017
- [ ] T019 [US3] Modifier `src/design-system/sections.tsx` : sections Tooltips (états `masqué`, `visible` au survol ou au focus) et Toasts (états `info`, `succès`, `erreur`). Écrit les règles de ces états dans `designSystem.css`. Dépend de T018
- [ ] T020 [US3] Modifier `src/design-system/DesignSystemPage.test.tsx` : (a) pour chacun des quatre thèmes (SC-002), chaque famille de FR-005 a un titre rendu (boutons, champs, toggle, case à cocher, radio, select, menu, onglets, badges, chips, cartes, dialogues, popovers, tooltips, toasts) ; (b) un dialogue ouvert reste ouvert après changement de thème ; (c) vérification automatisée du focus (FR-013) : pour chacun des quatre thèmes, `--ds-focus` atteint 3:1 sur `bg` (contraste non textuel WCAG), et `designSystem.css` contient une règle `:focus-visible` qui utilise `var(--ds-focus)` (lecture du fichier avec `?raw`). Dépend de T019 et T011

**Checkpoint** : US3 testable seule : tous les contrôles présents avec leurs états.

---

## Phase 6 : User Story 4 - Éléments propres à Swarmify (Priority: P2)

**Goal** : barre de commande, rail, zoom, cadre de groupe, carte agent et carte de module, avec leurs états et liens visuels, dans chaque thème

**Independent Test** : chaque élément de FR-006 est présent, avec un état actif et un état repos, dans les quatre thèmes

- [ ] T021 [US4] Modifier `src/design-system/swarmifyElements.tsx` : barre de commande, rail d'outils, contrôle de zoom, cadre de groupe (couleur de rôle plus libellé texte, forme `.group-frame.active` de `DESIGN.md`), carte agent (Claude et Codex, chacune avec un libellé texte, états `actif` et `repos`), carte de module. Afficher neuf cartes agent pour le test de performance SC-007. Écrit les règles d'état `repos` et `actif` de ces éléments dans `designSystem.css`. Dépend de T006 et T012
- [ ] T022 [US4] Modifier `src/design-system/swarmifyElements.tsx` : liens visuels entre cartes d'exemple, en chemins SVG statiques inline, états `actif` et `repos`, couleurs issues des tokens du thème ; règles d'état `actif` et `repos` dans `designSystem.css`. Aucun import du canvas ni de `@xyflow/react` (FR-007, hors périmètre). Dépend de T021
- [ ] T023 [US4] Modifier `src/design-system/DesignSystemPage.test.tsx` : les cartes agent Claude et Codex affichent un libellé texte (FR-011, US4 scénario 3). Dépend de T022 et T020

**Checkpoint** : US4 testable seule : éléments Swarmify présents dans les quatre thèmes.

---

## Phase 7 : User Story 5 - Comprendre chaque contrôle (Priority: P3)

**Goal** : chaque section indique son rôle, son usage et, si nécessaire, sa variation par thème

**Independent Test** : chaque section affiche titre, usage et, si le comportement varie, une note par thème

- [ ] T024 [US5] Modifier `src/design-system/sections.tsx` : ajouter à chaque section `title`, `role`, `usage` et `themeNote` optionnel (`Partial<Record<ThemeId, string>>`), puis les afficher au-dessus des contrôles (FR-016, data-model `ControlSection`). Contrainte : `states` ∈ {`repos`, `survol`, `focus`, `actif`, `désactivé`, `erreur`}. Dépend de T013 à T019
- [ ] T025 [US5] Modifier `src/design-system/sections.tsx` : renseigner `themeNote` pour les sections dont le comportement varie (halos et animations de Néon et Symvibe, absence de halo dans Atelier et Sobre clair). Dépend de T024

**Checkpoint** : US5 terminée, chaque section est documentée.

---

## Phase 8 : Polish & sujets transverses

**Purpose** : validation finale et passes obligatoires

- [ ] T026 Lancer `npm test` puis `npm run build` ; les deux passent (quickstart §1 et §2)
- [ ] T027 [P] Vérifier `git diff --name-only` : seuls `src/settings/SettingsScreen.tsx`, `src/settings/SettingsScreen.test.tsx`, `src/workspaces/WorkspaceSwitcher.tsx` et `src/design-system/*` apparaissent ; `src/App.tsx`, `src/App.css` et `DESIGN.md` n'apparaissent pas (FR-015, SC-004)
- [ ] T028 Vérifier la réduction des animations en Néon avec l'outil `browser_emulate_media` (reduce) : aucune boucle active, états visibles (SC-006, quickstart §5)
- [ ] T029 Mesurer Néon avec neuf cartes agent : trace de performance pendant saisie et défilement, au moins 60 images par seconde (SC-007, quickstart §6)
- [ ] T030 Parcourir le scénario manuel de quickstart §4 : ouverture, changement de thème, Escape, retour à Réglages (SC-001) ; mesurer le délai de changement de thème, qui doit rester sous 1 seconde (SC-003)
- [ ] T031 Lancer la passe `impeccable` sur `src/design-system/` et `src/settings/SettingsScreen.tsx` avant la revue de code (constitution, Constitution Check du plan)

---

## Phase 9 : Ajout du thème Symvibe (itération post-livraison)

**Goal** : quatrième thème Symvibe, fond brun chaud et accents orange inspirés de symvibe.com, avec les animations de Néon. Aucun logo, police ni image du site n'est copié ; aucune dépendance ajoutée.

- [ ] T032 Écrire d'abord les tests en échec : `themes.test.ts` (Symvibe présent dans `THEMES`, `motion` = `expressif`, mêmes clés de palette, contrastes WCAG) ; `DesignSystemPage.test.tsx` (Symvibe anime halo et pulsation comme Néon, un dialogue ouvert persiste au changement vers Symvibe). Doivent échouer avant T033
- [ ] T033 [P] Ajouter `"symvibe"` à `ThemeId` et l'entrée Symvibe à `THEMES` dans `src/design-system/themes.ts` (palette : fond `#14110E`, surface `#1F1A16`, texte `#F1E9DD`, accent `#FF6B3D`, accent texte `#FF8038`, focus `#E8B04B`, Codex `#5C79B8`). Passe T032 sur ce fichier
- [ ] T034 Remplacer les sélecteurs `[data-theme="neon"]` par `[data-motion="expressif"]` dans `src/design-system/designSystem.css`, ajouter `data-motion` à la racine de `DesignSystemPage.tsx`, adapter `swarmifyElements.tsx` (`animated` piloté par le motion) et les notes de `sections.tsx`. Dépend de T033
- [ ] T035 Validation : `npx vitest run src/design-system`, `npx tsc --noEmit`, `npm test` complet et `npm run build`. Dépend de T034

**Checkpoint** : Symvibe disponible comme quatrième thème, animé comme Néon, sans modification de l'écran principal.

---

## Dépendances et ordre d'exécution

### Dépendances entre phases

- **Setup (Phase 1)** : aucune dépendance
- **Foundational (Phase 2)** : après Setup ; bloque toutes les stories
- **US1 et US2 (P1)** : après Foundational. Elles partagent `DesignSystemPage.test.tsx` et la chaîne de placement, donc à faire dans l'ordre US1 puis US2
- **US3 (P2)** : après US2 (T012 et T013 pour les états et animations)
- **US4 (P2)** : après Foundational et T012 ; peut suivre US3 en séquence
- **US5 (P3)** : après US3 et US4
- **Polish** : après toutes les stories

### Dépendances entre tâches clés

- T004 (test) avant T003 ; T003 → T005, T007, T012, T021
- T005 → T007, T012, T013
- T011 (test) avant T007 ; T007 → T009
- T008 → T009, T010
- T012 → T013, T014, T021
- T020 → T023

### Conflits de fichiers

`sections.tsx` (T013 à T019, T024, T025), `designSystem.css` (T005, T012) et `DesignSystemPage.test.tsx` (T011, T020, T023) sont modifiés plusieurs fois. Ces tâches se font donc dans l'ordre, par un seul implémenteur.

---

## Exemple d'exécution parallèle

```text
# Setup : lecture seule, en parallèle
T002 : grep de src/App.css

# Foundational : fichiers distincts
T006 : placeholders sections.tsx et swarmifyElements.tsx
```

---

## Stratégie d'implémentation

### MVP d'abord (US1 + US2)

1. Phase 1 : Setup
2. Phase 2 : Foundational (bloquant)
3. Phase 3 : US1, accès depuis Réglages
4. Phase 4 : US2, changement de thème
5. **STOP** : valider la page sur les deux thèmes principaux, puis décider de la suite

### Livraison incrémentale

1. Setup + Foundational
2. US1 + US2 (MVP)
3. US3 : états des contrôles
4. US4 : éléments Swarmify et liens visuels
5. US5 : documentation
6. Polish : validations et passe impeccable

---

## Notes

- [P] = fichiers distincts, sans dépendance
- [Story] relie chaque tâche à sa user story
- Les tâches ne modifient jamais `App.tsx`, `App.css` ni `DESIGN.md` (FR-015)
- Ne pas lancer `/speckit-implement` : l'exécution se fait avec `superpowers:subagent-driven-development` ou `superpowers:executing-plans`
- Sous-agents : `claude-haiku-5.5`
