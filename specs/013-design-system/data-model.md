# Modèle de données : Design system

Ce modèle décrit des objets de code (palettes, descriptions de contrôles), pas des données persistées. Source : [spec.md](./spec.md), section Key Entities.

## Thème (`ThemeDefinition`)

Défini dans `src/design-system/themes.ts`.

| Champ | Type | Règle |
|-------|------|-------|
| `id` | `"atelier" \| "neon" \| "sobre" \| "symvibe"` | Unique. Valeur de `data-theme` |
| `label` | string | Libellé affiché dans le sélecteur (« Atelier », « Néon », « Sobre clair ») |
| `description` | string | Ton du thème, affiché dans l'en-tête de la page |
| `palette` | `Record<PaletteToken, string>` | Toutes les clés présentes dans chaque thème |
| `motion` | `"discret" \| "expressif"` | Politique d'animation (FR-009). `expressif` active les effets Néon et Symvibe, sous réserve de `no-preference` |

Validation :
- Chaque thème déclare exactement les mêmes `PaletteToken` (un token absent casse le rendu d'un contrôle).
- Pour chaque paire texte / fond courante : ratio WCAG >= 4,5:1 (SC-005, `themes.test.ts`).

Jetons de palette (`PaletteToken`) : `bg`, `surface`, `text`, `textMuted`, `accent`, `accentText`, `codex`, `codexText`, `focus`, `border`, `glow` (vide ou transparent hors Néon).

## Section de contrôles (`ControlSection`)

Défini dans `sections.tsx`. Chaque section rend un bloc titré (FR-016).

| Champ | Type | Règle |
|-------|------|-------|
| `id` | string | Unique, sert d'ancre de navigation |
| `title` | string | Nom du contrôle ou de la famille |
| `role` | string | Rôle dans l'interface (FR-016) |
| `usage` | string | Usage prévu pour la refonte (FR-016) |
| `themeNote` | `Partial<Record<ThemeId, string>>` | Optionnel. Variation par thème. Présent seulement si le comportement varie |
| `states` | `StateName[]` Pour les contrôles : `repos`, `survol`, `focus`, `actif`, `désactivé` (FR-008) ; les champs ajoutent `erreur`. Exceptions documentées : Animations (non-contrôle) liste `repos` et `actif` ; Toasts (notifications) liste uniquement les états démontrés |

`StateName` : `repos`, `survol`, `focus`, `actif`, `désactivé`, `erreur`.

Familles couvertes (FR-005) : boutons (primaire, fantôme, pilule, icône), champs (saisie, zone de texte, erreur), toggle, case à cocher, radio, select et menu, onglets, badges et chips (statut d'agent), cartes, dialogues et popovers, tooltips et toasts, animations.

## Élément Swarmify (`SwarmifyElement`)

Défini dans `swarmifyElements.tsx`. Modèle non branché au canvas (FR-006, hors périmètre).

| Champ | Type | Règle |
|-------|------|-------|
| `id` | `"command-bar" \| "tool-rail" \| "zoom" \| "group-frame" \| "agent-card" \| "module-card"` | Liste de FR-006 |
| `states` | `StateName[]` | Au moins un état actif et un état repos (spec, US4) |
| `role` | `"claude" \| "codex" \| "neutre"` (sur les cartes agent) | Toujours accompagné d'un libellé texte (FR-011) |

## Lien visuel (`VisualLink`)

| Champ | Type | Règle |
|-------|------|-------|
| `from`, `to` | `string` | Identifiants de cartes d'exemple de la page |
| `state` | `"actif" \| "repos"` | Affichage du lien selon l'état |

Les liens sont dessinés en SVG statique. Ils ne lisent aucune donnée de Swarmify.

## Relations

- Un `ThemeDefinition` est appliqué à toute la page. Il est lu par chaque `ControlSection` et chaque `SwarmifyElement`.
- Une `ControlSection` contient des contrôles. Chaque contrôle porte ses `StateName`.
- Un `SwarmifyElement` de type carte agent est en relation de `VisualLink` avec d'autres cartes.
