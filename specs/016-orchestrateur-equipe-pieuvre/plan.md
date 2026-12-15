# Implementation Plan: Orchestrateur unique et équipe en pieuvre

**Branch**: `016-orchestrateur-equipe-pieuvre` | **Date**: 2026-12-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/016-orchestrateur-equipe-pieuvre/spec.md`

## Summary

Une PR a un seul orchestrateur, nommé, qui le reste pour tout le cycle (revue, correction, contrôle, décision). L'orchestrateur recrute des reviewers (analyse), puis des devs et des testeurs (correction), puis réaffecte le contrôle aux reviewers déjà recrutés. Chaque recrue garde son prénom et reste rattachée à l'équipe de la PR. Un dev redevient libre dès qu'il remet sa correction. Un testeur exécute la suite de tests du dépôt, ou la commande donnée, et rapporte l'échec sans jamais le présenter comme un succès. Le tableau principal relie l'orchestrateur à chacune de ses équipes, et le groupe de reviewers n'est créé qu'au premier recrutement. Il n'y a pas de vue pieuvre.

Approche technique : réutiliser ce qui existe. Les reviewers libres sont déjà réutilisés (`freeReviewers`, `reviewDispatch.ts` l.223), l'orchestrateur est déjà repris pour le contrôle (`startReviewDispatch` avec `control`, l.694–725), et les groupes du canvas existent (`groupOps.ts`). Les changements portent sur la durée de vie de l'orchestrateur, la réutilisation des devs, le rôle testeur, la clé d'acquittement des blocages et la vue.

## Technical Context

**Language/Version**: TypeScript 5 (frontend React 19), Rust (backend Tauri 2)

**Primary Dependencies**: React 19, Tauri 2, `@xyflow/react` (déjà utilisé par `src/canvas/cards/AgentCard.tsx` l.3), store du board (`BoardStore`). Aucune nouvelle dépendance.

**Storage**: état du board persisté avec le workspace (`src/canvas/persistence.ts`), dossiers de revue sous le workspace (`reviews/<reviewId>/` : `plan.json`, `correction.json`, `status/<personId>.md`, `findings/`, `briefs/`). Pas de nouveau fichier d'équipe : l'équipe se dérive du board, comme la liste des reviewers en spec 015.

**Testing**: vitest (frontend, ex. `src/canvas/dashboard/useDashboardData.test.ts`), `cargo test` / `cargo check --locked` (backend), passe `impeccable` pour la vue.

**Target Platform**: application desktop Tauri (Windows en usage courant).

**Project Type**: desktop-app (frontend React + backend Rust Tauri).

**Performance Goals**: le tableau principal se met à jour sans rechargement (FR-014). SC-004 : repérage en moins de 10 s. Pas de cible de débit : une équipe compte quelques personnes.

**Constraints**: les chemins utilisent le `personId` ASCII (`is_valid_id` refuse le non-ASCII, `src/canvas/agentNames.ts`). Toute nouvelle commande Tauri doit être synchronisée dans `src-tauri/build.rs`, `src-tauri/capabilities/default.json` et `generate_handler!` (`src-tauri/src/lib.rs` l.41), sinon « not allowed ». Les règles Advisor de `docs/superpowers/advisor-rules.md` ne concernent que le développement de Swarmify, pas les agents lancés par l'application.

**Scale/Scope**: plusieurs PR en parallèle, une équipe par PR, quelques personnes par équipe.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Calibrage : feature multi-composants (types, dispatch, Rust, vue canvas), donc cadre complet (`.specify/memory/constitution.md`, section Calibrage).

| Principe | Vérification | Statut |
|---|---|---|
| 1. Cadrage avant code | Spec 016 écrite et clarifiée (3 questions), checklist 16/16. | PASS |
| 2. Brainstorming en conversation | Décisions prises en conversation avec l'utilisateur, consignées dans la spec (section Clarifications). | PASS |
| 3. Exécution confiée à Superpowers | Prévue à l'étape tasks/implement, sans `/speckit-implement`. | PASS (différé) |
| 4. Le plan est tasks.md | Ce plan est une conception ; l'ordre d'exécution viendra de `tasks.md`. | PASS |
| 5. La spec suit le code | La spec décrit le comportement ; les chemins de code ne figurent que dans le plan. | PASS |
| Passe front (impeccable) | Les liens et statuts du tableau modifient l'interface sous `src/` : passe `impeccable` après exécution, avant revue de code. | GATE à exécuter |

Aucune violation. Re-contrôle après Phase 1 : identique (les contrats et le modèle de données ne touchent aucune règle de la constitution).

## Project Structure

### Documentation (this feature)

```text
specs/016-orchestrateur-equipe-pieuvre/
├── spec.md              # Spec clarifiée
├── plan.md              # Ce fichier
├── research.md          # Phase 0 : décisions
├── data-model.md        # Phase 1 : entités, champs, transitions
├── quickstart.md        # Phase 1 : scénarios de validation
├── contracts/
│   └── dispatch-plan.md # Phase 1 : plan.json étendu, résultat testeur, clé d'acquittement
├── checklists/
│   └── requirements.md
└── tasks.md             # NON créé ici (étape /speckit-tasks)
```

### Source Code (repository root)

```text
src/canvas/
├── types.ts                         # PersonRole : ajouter "testeur" et "autre" ; champs d'équipe sur CardData
├── agentLog.ts                      # takeCard / freeCard : transitions libre ↔ en mission
├── agentNames.ts                    # prénoms et makePersonId (réutilisés pour les recrues)
├── statusFile.ts                    # lecture de status/<personId>.md (statut en direct de la vue)
├── groups/groupOps.ts               # groupes par rôle autour de l'orchestrateur (GROUP_ROLES l.5)
├── cards/AgentCard.tsx              # nœud de personne : statut, blocage
├── Board.tsx                        # liens orchestrateur-équipes (edges @xyflow/react, orchestratorLinks.ts)
├── reviews/
│   ├── reviewDispatch.ts            # orchestrateur : prise l.725 ; libération en fin de revue l.238–242 (à changer) ; freeReviewers l.223
│   ├── controlReview.ts             # contrôle : réutilise l'orchestrateur existant
│   ├── assignReview.ts              # affectation PR → équipe (REVIEW_TEAM_NAME l.11)
│   └── correction/
│       ├── correctionDispatch.ts    # recrutement des devs (spawn l.67–70, DEV_TEAM_NAME l.139, libération fin de cycle l.103)
│       ├── devCards.ts              # suivi des devs : libération à la remise l.200 (apres_remise)
│       ├── types.ts                 # DispatchRole l.106, DispatchAgent l.108, DispatchPlan l.114, cleAlerte l.75
│       └── correctionApi.ts         # acquittement d'alerte
└── dashboard/
    └── actionModel.ts               # une carte par PR (inchangé, SC-003)

src-tauri/src/
├── review_correction.rs             # machine d'état du cycle, blocage.json, ids de contrôle
├── reviews.rs                       # MAX_ID_LEN l.17 (64)
└── lib.rs                           # generate_handler! l.41 : enregistrer toute nouvelle commande
src-tauri/build.rs                   # liste des commandes (à synchroniser)
src-tauri/capabilities/default.json  # allow-* (à synchroniser)
```

**Structure Decision**: aucun nouveau module de stockage ni nouvelle couche. Les changements restent dans les modules existants listés ci-dessus. Aucune vue dédiée : les liens sont des edges du tableau principal, calculés par `src/canvas/reviews/orchestratorLinks.ts`.

## Complexity Tracking

> Aucune violation de la Constitution Check : rien à justifier.
