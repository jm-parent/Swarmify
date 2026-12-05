# Research : Correction et fusion de PR (spec 012)

Ce document tranche les points ouverts de la spec et du plan. Chaque décision reprend une convention déjà présente dans le code, sauf mention contraire.

## 1. Fichier de configuration du workspace (FR-008)

**Décision** : `.swarmify/correction.json` à la racine du dépôt, lu depuis la branche de base avec `git show <base>:.swarmify/correction.json`. Absent = détection automatique seule.

**Format** :

```json
{
  "version": 1,
  "build": "npm run build",
  "test": "npm test",
  "retryDelayMs": 2000
}
```

Chaque clé est optionnelle. `build` et `test` remplacent la détection automatique quand ils sont présents.

**Pourquoi** :
- FR-008 impose une lecture depuis la base, jamais depuis la PR. Lire via `git show <base>:...` évite de toucher à l'arbre de travail de la PR.
- Le préfixe `.swarmify/` suit le nom du produit. Aucun fichier de config du même type n'existe dans le dépôt, donc pas de conflit.
- Le JSON reprend le format déjà utilisé pour `review.json` et `publications.json`. Pas de nouveau parseur.

**Alternatives rejetées** :
- TOML : pas de parseur TOML dans le projet, il faudrait ajouter une dépendance.
- Lecture depuis l'arbre de travail : une PR pourrait modifier ses propres contrôles, ce que FR-008 interdit.

## 2. Délai et retry avant alerte (FR-035)

**Décision** : `retryDelayMs` vaut 2000 par défaut, avec un seul retry après le délai. Ce retry unique couvre les agents de dev, les exécutions de build et de tests, et la review de contrôle.

**Pourquoi** :
- `review_comments.rs:779` définit `RETRY_DELAYS_MS: [u64; 2] = [2000, 4000]` pour la publication GitHub. Le même `2000` sert de point de départ.
- FR-035 demande un seul retry. Le tableau de 2 délais de la publication ne sert donc pas tel quel : `review_correction.rs` porte un helper dédié (`retryDelayMs`, un seul retry), sur le même modèle. `publish_with_retry` n'est pas modifié, le code de la spec 011 reste intact.

**Point à confirmer** : la valeur 2000 ms est un choix de conception. L'utilisateur peut la changer dans `.swarmify/correction.json`.

## 3. Verrou par PR (FR-033)

**Décision** : un verrou par tête de PR, sur le modèle de `ReviewLocks` (`reviews.rs:199-201`) : `Mutex<HashMap<String, Arc<Mutex<()>>>>`, indexé par identifiant de PR.

**Pourquoi** : la convention existe déjà pour `review.json`. Le verrou ne protège que le cycle de correction, pas la lecture de l'état.

**Comportement** : une seconde correction demandée pour la même PR se met en file (statut `en attente`), elle ne s'exécute pas en parallèle.

## 4. Écriture de `correction.json`

**Décision** : `write_atomic` de `hooks.rs`, comme `review.json` et `publications.json`.

**Pourquoi** : un redémarrage en cours d'écriture ne doit pas laisser un fichier corrompu (FR-031 conserve l'état complet).

## 5. Reprise après redémarrage (FR-031)

**Décision** : au démarrage, une correction dont le statut est `en cours` passe à `interrompue`, une alerte de blocage est créée, et la relance reste humaine. Le triage, les tâches terminées et le cycle en cours sont conservés dans `correction.json`.

**Pourquoi** : c'est la décision de clarification déjà validée. Le même traitement suit `active_review_ids()` (`reviews.rs:139`), qui recalcule l'état des reviews au démarrage.

## 6. Commit par agent de dev (FR-034)

**Décision** : le nom de l'agent figure dans le message de commit, sous la forme `[dev: <nom-agent>] <résumé>`. Le nom est celui de l'agent affiché sur la carte, validé par `is_valid_reviewer_name` (`reviews.rs:81`) ou une règle équivalente.

**Point à confirmer** : format exact du préfixe. Modifiable sans impact sur le reste.

## 7. Fast-forward et rebase (FR-018, FR-019)

**Décision** : le merge se fait en fast-forward uniquement, avec le compte `jm-parent`. Aucun force-push. Si la PR a bougé, rebase automatique puis nouvelle vérification ; un conflit arrête le cycle et crée une alerte.

**Pourquoi** : AGENTS.md impose `jm-parent` pour toute action Git distante. Un force-push est exclu par FR-018.

## 8. Signalement de décision (FR-026)

**Décision** : un agent de dev ou l'orchestrateur signale un besoin de décision par un bloc structuré dans sa sortie : question, explication et options (identifiant et libellé, au moins deux). Swarmify crée une alerte `decision` avec ces champs, émet `correction://alert`, et ouvre une popup avec un bouton par option. Le bandeau garde l'alerte tant qu'elle n'a pas de réponse, donc fermer la popup sans choisir ne la fait pas disparaître (FR-028). Le choix passe par `answer_decision`, puis l'orchestrateur relance l'agent concerné avec ce choix. La correction repasse à `en cours`.

**Pourquoi** : l'humain décide, mais c'est l'orchestrateur qui conduit la suite, comme pour le reste de la correction. Les options viennent de l'agent, car lui seul connaît les alternatives réelles.

**Point à confirmer** : le format exact du bloc émis par l'agent. Il est défini en T036 et reste modifiable sans changer l'architecture.

## Inconnues restantes

Aucune. Les deux points à confirmer (valeur de `retryDelayMs`, format du préfixe de commit) sont des choix modifiables sans changer l'architecture.
