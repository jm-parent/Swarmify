# Contrat : plan de dispatch étendu

Contrat entre le frontend (`src/canvas/reviews/correction/types.ts`) et le backend (`src-tauri/src/review_correction.rs`). Il étend `DispatchPlan` sans casser les plans existants.

## Rôles d'agent (`DispatchRole`)

```
DispatchRole = "orchestrateur" | "dev" | "architecte" | "reviewer" | "testeur" | "autre"
```

Un plan qui ne contient que `orchestrateur`, `dev` et `architecte` reste valide (compatibilité). L'entrée `orchestrateur` désigne le cerveau de la PR, déjà présent sur le tableau : le frontend ne crée pas de carte pour elle, il lui transmet le brief du plan (pas de rôle `orchestrateur` dans `add_correction_agent`).

## Entrée d'agent (`DispatchAgent`)

```json
{ "role": "testeur", "name": "Camille", "brief": "Lancer la suite de tests du dépôt" }
```

- `name` : prénom. Si une recrue libre du même rôle existe dans l'équipe, son `name` est réutilisé (FR-006).
- `brief` : consigne. Pour un `testeur`, la commande est précisée dans le brief si l'orchestrateur en donne une ; sinon la suite du dépôt est utilisée.

## Résultat de test (`test-result.json`)

Écrit par le testeur dans son dossier de statut.

```json
{
  "etat": "echec",
  "commande": "npm test",
  "motif": "2 tests en échec dans panier.test.ts"
}
```

- `etat` : `"reussi" | "echec" | "non_execute"`.
- `motif` : obligatoire si `echec` ou `non_execute`.
- Un `echec` ou un `non_execute` bloque le verdict (FR-020, FR-012).

## Verdict final

Fichier `reviews/<reviewId>/verdict-final.json`, écrit par l'orchestrateur quand la PR est entièrement revue (A1). Contrat proposé : `{ "decision": "pr_complete", "date": "<ISO 8601>" }`. Swarmify libère l'orchestrateur seulement si ce fichier existe et que le dernier `test-result.json` n'est ni `echec` ni `non_execute` (FR-001, FR-020). Voir data-model.md, Verdict final.

## Blocage (`blocage.json`)

Existe déjà pour le contrôle (`read_control_block_motif`). Ce contrat ajoute un identifiant d'occurrence :

```json
{ "motif": "…", "occurrence": "2026-12-11T10:42:00Z" }
```

- `occurrence` : requis pour la clé d'acquittement (R6). Absent = ancienne forme, traitée comme occurrence unique.

## Clé d'acquittement

Format : `<reviewId>:blocage:<occurrence>`. Une nouvelle occurrence donne une nouvelle clé, donc la même alerte réapparaît (clarification `reapparait_toujours`).

## Compatibilité

- Un `blocage.json` sans `occurrence` reste lisible. Aucun changement de comportement pour les revues en cours.
- Les nouvelles commandes Tauri éventuelles doivent être synchronisées dans `build.rs`, `capabilities/default.json` et `generate_handler!` (voir `plan.md`, Constraints).
