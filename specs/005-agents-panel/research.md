# Recherche : Panneau de gestion des agents (005)

Chaque décision est vérifiée dans le code de `src/canvas/` au commit `450a6ad`.

## R1. Nouveau type de carte « agents-panel »

- **Decision** : ajouter `"agents-panel"` à `CardType` (`src/canvas/types.ts:4`), à `CARD_TYPES` (`src/canvas/boardFile.ts:6`) et à `nodeTypes` (`src/canvas/Board.tsx:48`).
- **Rationale** : `parseBoard` ignore tout nœud dont le type n'est pas dans `CARD_TYPES` (`boardFile.ts:68`). Sans cette entrée, le panneau disparaît au rechargement. `nodeTypes` est la table que React Flow utilise pour rendre la carte.
- **Alternatives** : `"roster"` (plus court, mais le spec parle de « panneau »). Écarté pour cohérence avec la demande.
- **Effet de bord** : une version antérieure de l'application ignorera ce nœud à la lecture. Comportement accepté, car `parseBoard` ignore déjà les nœuds invalides.

## R2. Ne pas réutiliser `deriveSupervision` telle quelle

- **Decision** : extraire la classification par carte dans une fonction exportée `agentSupervisionState(card, signal, hooksEnabled)` qui renvoie `"waiting" | "active" | "error" | "idle"`. `deriveSupervision` garde son comportement en l'appelant.
- **Rationale** : `classify` renvoie `null` pour un agent inactif (`src/canvas/supervision/deriveSupervision.ts`, fonction `classify`). Le bandeau n'affiche donc que les agents en attente, en cours ou en erreur. Le panneau doit lister tous les agents, y compris « Inactif » (FR-002, FR-005). Réutiliser `deriveSupervision` telle quelle oublierait des lignes.
- **Alternatives** : (a) ajouter une option `includeIdle` à `deriveSupervision` : mélange deux usages dans une même fonction. (b) Dupliquer la règle : deux sources de vérité, qui peuvent diverger (spec 004 et 005 doivent compter pareil, FR-008). Écarté.
- **Garantie** : `usableSignal` reste dans `deriveSupervision.ts` et est utilisé par `agentSupervisionState`, pour que le filtrage par `launchedAt` soit identique pour le bandeau et le panneau.

## R3. Partager sections et centrage avec le bandeau

- **Decision** : extraire `sectionsOf` (`SupervisionBanner.tsx:36`) dans `supervision/groupSections.ts`, en version générique sur `{ groupId, groupTitle }`. Extraire `jumpToCard` (`SupervisionBanner.tsx:70`) dans `supervision/useJumpToCard.ts`.
- **Rationale** : la spec demande explicitement de réutiliser ces comportements (Assumptions, clic sur une ligne). Deux copies divergeraient vite (règle « Sans groupe » en dernier, centrage avec `getZoom()`).
- **Alternatives** : importer directement depuis `SupervisionBanner.tsx`. Écarté : un module de rendu ne doit pas être la source d'un autre.
- **Contrainte** : le rendu et le comportement du bandeau ne changent pas (FR-012). Les tests existants du bandeau servent de filet.

## R4. Temps réel par abonnement au store

- **Decision** : le panneau lit `nodes`, `signals` et `launchedAt` dans le store via `useBoardStore`, comme le bandeau (`SupervisionBanner.tsx:61-63`). Aucun polling.
- **Rationale** : `useCardSignals()` est monté une seule fois dans `Board` (`Board.tsx:149`) et met à jour `signals` dans le store. Chaque changement d'état est donc déjà propagé à tous les abonnés. SC-002 (< 2 s) est tenu sans code supplémentaire.
- **Alternatives** : un abonnement dédié aux signaux dans le panneau. Écarté : ce serait une seconde source de vérité et un second polling.

## R5. Nom de l'agent = titre de la carte

- **Decision** : le nom affiché est `data.title`. Les initiales sont calculées depuis ce titre. Pas de champ de nom séparé.
- **Rationale** : `createCard` assigne le prénom comme `title` à la création (`src/canvas/boardStore.ts:34`, qui appelle `pickAgentName` défini dans `src/canvas/agentNames.ts:23`). Une carte ancienne a aussi un titre (Edge case de la spec). Cela résout la question ouverte de la spec : il n'y a pas de champ séparé.
- **Alternatives** : ajouter un champ `name`. Écarté : migration du fichier de board pour rien.

## R6. Libellé de preset

- **Decision** : réutiliser la même recherche que `AgentCard` : `PROVIDERS` (`src/canvas/providers.tsx:14-17`) pour Claude Code, Codex et Copilot CLI, et « Shell seul » pour le preset shell.
- **Rationale** : un seul libellé par preset dans l'application. Spec Assumptions : le libellé de modèle est celui du preset.

## R7. Filtres et état local

- **Decision** : le filtre (`"all" | "active" | "waiting"`) est un `useState` dans le composant de la carte. Il n'est pas écrit dans le store ni dans le fichier de board.
- **Rationale** : la spec demande qu'il ne soit pas persisté (Assumptions, edge case). Un état local garantit aussi l'indépendance entre plusieurs panneaux (edge case).

## R8. Interactions dans un nœud React Flow

- **Decision** : les lignes et les filtres portent `nodrag` pour ne pas déplacer la carte, et la liste porte `nowheel` pour que la molette fasse défiler la liste sans zoomer le canevas. Le clic sur une ligne appelle `useJumpToCard` et arrête la propagation.
- **Rationale** : une carte React Flow capte le glisser et la molette. Sans ces classes, cliquer ou défiler sur le panneau déplace ou zoome le canevas.
- **Référence** : `SupervisionBanner` gère déjà ce cas avec `pointerEvents` (panneau `none`, enfants `auto`). Le panneau est en revanche une carte, donc la solution passe par les classes.

## R9. Tests

- **Decision** : tests unitaires du modèle pur (sections, compteurs, filtres, initiales, ordre des lignes). Un test de rendu de la carte : filtres, clic et message vide, avec le motif `react-dom/client` + `act` et les mocks de `useReactFlow` et `useHooksEnabled` déjà utilisés dans les tests existants.
- **Rationale** : la logique de comptage est le cœur des critères SC-004. Elle se teste mieux sans DOM.
- **Alternatives** : testing-library. Écarté : absent du projet, et ajouter une dépendance n'est pas justifié.

## R10. Contrats

- **Decision** : pas de dossier `contracts/`.
- **Rationale** : le panneau n'expose aucune interface externe (ni API, ni CLI, ni protocole). Sa seule surface partagée est la valeur `"agents-panel"` dans le fichier de board, décrite dans `data-model.md`.
