# Implementation Plan: Design system (013)

**Branch**: `agents/design-system-implementation` | **Date**: 2026-12-05 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/013-design-system/spec.md`

## Summary

Ajouter une page design system indépendante, ouverte depuis l'écran Réglages, qui présente les contrôles de Swarmify dans quatre thèmes (Atelier, Néon, Sobre clair, Symvibe) sans toucher à l'écran principal. Approche : une page React isolée dans `src/design-system/`. Les palettes vivent dans un module TypeScript unique (`themes.ts`) et sont appliquées comme variables CSS sur la racine de la page, jamais sur `:root`. Les animations en boucle sont gardées par `prefers-reduced-motion: no-preference`. Aucune dépendance ajoutée. Décisions détaillées dans [research.md](./research.md).

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: TypeScript ~6.0.3 (`tsc` strict via `npm run build`), React 19.1

**Primary Dependencies**: React 19, zustand (drapeau `settingsOpen` existant), lucide-react (icônes déjà utilisées). CSS simple, sans Tailwind ni bibliothèque de composants. Aucune nouvelle dépendance.

**Storage**: N/A. Le thème choisi n'est pas persisté (clarification Q1 : Atelier à chaque ouverture).

**Testing**: Vitest 5 avec jsdom par fichier (`// @vitest-environment jsdom`), rendu React via `createElement` et `act`, comme `src/settings/SettingsScreen.test.tsx`. Le rendu CSS (réduction des animations, FPS) se vérifie dans un navigateur (quickstart.md).

**Target Platform**: Application desktop Tauri (WebView), y compris build de production (clarification Q2)

**Project Type**: Desktop app (Tauri + React/Vite), feature frontend uniquement, sans backend

**Performance Goals**: 60 fps minimum en thème Néon avec neuf cartes agent, pendant saisie et défilement (SC-007). Changement de thème en moins d'une seconde (SC-003)

**Constraints**: Aucun changement visuel ou comportemental de l'écran principal (FR-002, SC-004). Néon confiné à la page (FR-014). `DESIGN.md` et `src/App.css` intacts (FR-015). Contraste 4,5:1 pour le texte courant (SC-005). Animations en boucle arrêtées sous réduction des animations (FR-010, SC-006). Couleur jamais seule porteuse de sens (FR-011)

**Scale/Scope**: 1 page, 3 thèmes, 9 sections de contrôles (boutons, champs, sélection, badges et chips, cartes, dialogues et popovers, tooltips, toasts, animations), 6 éléments Swarmify, liens visuels. Jeu de test perf : 9 cartes agent

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Source : `.specify/memory/constitution.md` (v1.0.0) et `docs/dev-workflow.md`.

| Règle | Statut | Justification |
|-------|--------|---------------|
| 1. Cadrage avant code | PASS | `spec.md` validé, 4 clarifications intégrées (section Clarifications) |
| 2. Brainstorming en conversation | PASS | Choix de thèmes, périmètre et emplacement tranchés avant la spec |
| 3. Exécution confiée à Superpowers | PASS (prévu) | Exécution via `subagent-driven-development` ou `executing-plans` sur `tasks.md`, pas de `/speckit-implement` |
| 4. Le plan est `tasks.md` | PASS (prévu) | `tasks.md` généré par `/speckit-tasks` puis vérifié par `/speckit-analyze` |
| 5. La spec suit le code | PASS (prévu) | Si l'emplacement d'entrée ou les fichiers divergent, `spec.md` est mis à jour |
| Passe front `impeccable` | REQUIRED | Feature sous `src/` qui crée des composants et des styles. Passe après exécution, avant revue |
| Calibrage | Cadre complet | Multi-composants (page, thèmes, sections, entrée Réglages) |
| `DESIGN.md` | PASS avec écart assumé | `DESIGN.md` n'est pas modifié (FR-015). Le thème Néon contredit ses règles (glow, couleurs décoratives) uniquement dans la page, décision documentée dans research.md |

**Résultat** : gates passés, aucune violation à justifier. Re-vérifié après Phase 1 (voir bas de document).

## Project Structure

### Documentation (this feature)

```text
specs/013-design-system/
├── spec.md              # Spécification et clarifications
├── plan.md              # Ce fichier
├── research.md          # Phase 0 : décisions techniques
├── data-model.md        # Phase 1 : thèmes, contrôles, éléments Swarmify
├── quickstart.md        # Phase 1 : validation pas à pas
├── checklists/requirements.md
└── tasks.md             # Produit par /speckit-tasks (pas par /speckit-plan)

# Pas de contracts/ : la feature n'expose aucune interface externe.
```

### Source Code (repository root)

```text
src/design-system/
├── DesignSystemPage.tsx        # Shell : en-tête, sélecteur de thème, sections, fermeture (Escape)
├── DesignSystemPage.test.tsx   # Changement de thème, fermeture, dialogue qui suit le thème
├── themes.ts                   # Thèmes Atelier / Néon / Sobre clair : palettes, libellés, politique de mouvement
├── themes.test.ts              # Contraste texte >= 4,5:1 dans chaque thème
├── designSystem.css            # Styles des contrôles, tout sous .ds-page, consomment les variables --ds-*
├── sections.tsx                # Sections de contrôles : boutons, champs, sélection, badges, cartes, superpositions, animations
└── swarmifyElements.tsx        # Barre de commande, rail, zoom, cadre de groupe, carte agent, carte module, liens visuels

src/settings/SettingsScreen.tsx       # + bouton « Design system » (FR-001), prop onOpenDesignSystem
src/settings/SettingsScreen.test.tsx  # + cas du bouton
src/workspaces/WorkspaceSwitcher.tsx  # ActiveSettings : bascule Réglages ↔ page design system
```

**Structure Decision**: Dossier dédié `src/design-system/`, séparé du canvas et des styles de l'app. Cinq fichiers de code suffisent (ponytail : pas de sous-dossier par contrôle). `App.tsx`, `App.css` et `DESIGN.md` ne sont pas modifiés. Le point d'entrée est un bouton dans `SettingsScreen` et une bascule locale dans `ActiveSettings` (`WorkspaceSwitcher.tsx`) : la page remplace le panneau Réglages et Escape ferme la page, puis revient à Réglages. Une seule écoute clavier active à la fois.

## Complexity Tracking

Aucune violation de la Constitution à justifier.

## Re-vérification de la Constitution après Phase 1

Les artefacts `research.md`, `data-model.md` et `quickstart.md` ne créent aucune exception. Ils restent dans `src/design-system/`, `SettingsScreen` et `ActiveSettings`, sans toucher `App.tsx`, `App.css` ni `DESIGN.md`. Les règles 1 à 5, la passe `impeccable` et le calibrage restent inchangés. **Résultat : gates passés.**

