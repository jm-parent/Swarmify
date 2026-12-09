# Règles Advisor — Haiku + Sonnet/Opus

## Objectif
Haiku (Executor) réalise la majorité du travail pour rester rapide et économique.
Il consulte un modèle plus puissant **uniquement** dans les situations complexes, pour gagner en qualité sans exploser le coût.

## Rôles
- **Executor** : Haiku (modèle principal)
- **Advisor** : Sonnet 5.5 (par défaut) ou Opus 5.5 (cas très complexes)

## Caractère de la consultation

La consultation est **recommandée**, pas obligatoire : Haiku peut poursuivre seul si le cas est clair.
Dès qu'un déclencheur ci-dessous est atteint, Haiku demande l'avis de l'Advisor, sauf s'il peut justifier brièvement pourquoi ce n'est pas nécessaire.

## Quand Haiku DEVRAIT demander de l'aide

Haiku devrait demander l'avis d'un Advisor dans les cas suivants :

1. **Décision technique non triviale**
   - Choix d'architecture / design
   - Refactoring multi-fichiers
   - Plusieurs solutions possibles avec des trade-offs

2. **Erreur ou échec qui se répète**
   - Même erreur après 2 tentatives ou plus
   - Tests qui échouent malgré les corrections
   - Boucle de debug inefficace

3. **Avant de valider une lane / vague complexe**
   - Vérification de la solidité de l'implémentation
   - Risque d'edge cases ou de dette technique
   - Avant de passer à la revue de code

4. **Divergence ou ambiguïté avec la spec**
   - Incertitude forte sur l'intention de `spec.md` / `tasks.md`
   - Besoin de clarifier un contrat ou une contrainte importante

5. **Modifications UI / front importantes**
   - Avant ou pendant la passe `impeccable` si le design est ambigu ou risqué

## Quelle Advisor choisir ?

| Situation                              | Advisor recommandé |
|----------------------------------------|--------------------|
| Cas standard / moyen                   | Sonnet 5.5         |
| Architecture, design, ou problème très complexe | Opus 5.5  |
| Erreur récurrente difficile            | Opus 5.5           |
| Simple clarification                   | Sonnet 5.5         |

## Comment formuler la demande

Quand Haiku décide de consulter un Advisor, il doit utiliser ce format :

```text
[Consultation Advisor — Sonnet 5.5]   ← ou Opus 5.5

Contexte :
- Feature / tâche : ...
- Fichiers concernés : ...
- Ce qui a déjà été tenté : ...
- Problème / décision actuelle : ...

Question précise :
Quelle approche est la plus robuste et la plus alignée avec la spec ? Pourquoi ?
```

## Procédure de consultation

Un subagent Haiku ne peut pas lancer lui-même un autre subagent. La consultation passe donc par l'agent qui pilote la tâche (le contrôleur de `superpowers:subagent-driven-development` ou `superpowers:executing-plans`) :

1. Haiku s'arrête sur le point de blocage et renvoie au contrôleur sa demande, au format ci-dessus, avec le statut `NEEDS_CONTEXT` ou `DONE_WITH_CONCERNS`.
2. Le contrôleur choisit l'Advisor selon le tableau, puis lance une tâche avec `model` = `claude-sonnet-5.5` ou `claude-opus-5.5`. Le paramètre `model` n'est fixé que parce que ces modèles sont nommés ici.
3. Le contrôleur transmet la réponse de l'Advisor à Haiku, puis Haiku reprend l'exécution. L'Advisor ne modifie pas le code : il répond à la question.

## Plafond de consultations

- Une consultation par déclencheur et par tâche.
- Au maximum deux consultations par tâche. Au-delà, Haiku renvoie la tâche au contrôleur avec le statut `BLOCKED`.

Ce plafond de deux consultations par tâche a été validé par le responsable du projet.
