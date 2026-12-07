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

**Décision** : chaque push sur la branche de la PR, par un dev puis au merge, se fait en fast-forward uniquement, avec le compte `jm-parent`. Aucun force-push. Si la PR a bougé, rebase automatique puis nouvelle vérification ; un conflit arrête le cycle et crée une alerte.

**Pourquoi** : AGENTS.md impose `jm-parent` pour toute action Git distante. Un force-push est exclu par FR-018.

## 8. Signalement de décision (FR-026)

**Décision** : un agent de dev signale un besoin de décision en écrivant son fichier de résultat `results/<tâche>.json` avec `state: "décision"` et un objet `decision` (question, explication, options `{ id, libelle }`, au moins deux, identifiants uniques). À la fin du tour, Swarmify lit ce fichier (`read_task_result`) et appelle `raise_task_decision`. Ce canal est celui du résultat, donc il n'ajoute pas de bloc à parser dans la sortie de l'agent. La tâche reste `en cours`, la correction passe à `alerte` avec une alerte `decision`, et la popup affiche un bouton par option. Le bandeau garde l'alerte tant qu'elle n'a pas de réponse, donc fermer la popup sans choisir ne la fait pas disparaître (FR-028).

**Arrêt des autres agents** : l'agent qui décide s'arrête (FR-026). Les autres cartes de dev vivantes de la même correction sont aussi arrêtées, car un résultat n'est accepté que pendant `en cours`. Sans cet arrêt, leur travail serait perdu ou doublé à la relance. Le choix humain relance ensuite l'orchestrateur, qui replanifie.

Le choix passe par `answer_decision`, puis l'orchestrateur relance l'agent concerné avec ce choix. La correction repasse à `en cours`.

**Pourquoi** : l'humain décide, mais c'est l'orchestrateur qui conduit la suite, comme pour le reste de la correction. Les options viennent de l'agent, car lui seul connaît les alternatives réelles. Passer par le fichier de résultat évite un second format de sortie à parser.

**Point à confirmer** : le brief des agents de dev doit décrire ce format `décision`. Le brief n'est pas encore branché.

**Brief des devs** (`devStartCommand`) : il décrit le format `décision`, le commit `[dev: <agent>]` puis un fichier de résultat par tâche, et la règle « ne rien laisser non commité ». Les devs partagent `CORRECTION_WORKTREE` : chacun ne touche que ses fichiers, et n'édite ni ne commit rien s'il doit décider. Cette règle est une consigne au prompt, pas une garantie technique. Le risque résiduel est qu'un dev modifie le worktree malgré la consigne.

**Aucune tâche retenue** : si le triage ne retient aucun constat bloquant ou majeur, la correction passe à `Done` au dispatch, sans branche de dev ni contrôle. Aucun agent n'est lancé.

**Échecs sans résultat** : les tâches d'un dev sans fichier de résultat vérifiable (fin de tour sans fichier, fichier illisible, délai dépassé) partent en un seul appel `record_dev_failures`. Cet appel a lieu avant toute décision levée par le même dev, car une décision arrête les cartes et la correction n'accepte plus de résultat. Un enregistrement tâche par tâche arrêtait la correction au premier échec et laissait les tâches suivantes du dev en cours, sans carte pour les finir.

**Échec d'une tâche avec d'autres en attente** : la correction ne s'arrête que lorsqu'aucune tâche ne tourne (choix humain, option conservée). Les tâches en attente restent en attente. Quand la dernière tâche en cours échoue, la correction passe en `blocage`.

**Commit tardif** : après le délai de 60 min, la carte reste vivante (pas d'arrêt). Les tâches passées en échec au délai sont surveillées jusqu'à ce que la carte devienne idle (ou un second délai de 60 min). Si le fichier de résultat d'une tâche est `terminée` avec un `commitSha`, `report_late_commit` ajoute une alerte `blocage`. La tâche et la correction ne changent pas d'état. Limite : la détection repose sur le fichier de résultat. Un commit sans ce fichier n'est pas signalé.

## Inconnues restantes

Aucune. Les deux points à confirmer (valeur de `retryDelayMs`, format du préfixe de commit) sont des choix modifiables sans changer l'architecture.
