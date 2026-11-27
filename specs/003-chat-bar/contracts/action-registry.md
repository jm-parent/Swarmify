# Contract: registre d'actions et réponse du moteur

**Feature**: [spec.md](../spec.md) · **Data model**: [data-model.md](../data-model.md)

Le moteur ne fait que proposer. Swarmify valide la proposition contre ce registre, puis exécute. Cette page fixe la forme de la réponse attendue et les actions V1.

## Forme de la réponse attendue

Le prompt demande une réponse finale unique, contenant un objet JSON :

```json
{
  "reply": "Phrase courte pour l'utilisateur.",
  "actions": [
    { "name": "create_agent", "args": { "provider": "claude" } }
  ]
}
```

Règles de validation (côté front, avant toute exécution) :

1. Le texte final contient un objet JSON valide. Sinon : `parse_error`, aucune action (FR-004).
2. Le champ `actions` est un tableau, éventuellement vide. Une liste vide est une réponse sans action : `reply` seul est affiché.
3. Chaque `name` existe dans le registre. Un nom inconnu rejette **le lot entier**.
4. Chaque `args` respecte le schéma de sa commande : types, champs obligatoires, valeurs possibles. Un champ inconnu rejette le lot.
5. Si une commande demande confirmation (`requiresConfirmation` retourne des cibles), le lot entier passe en `awaiting_confirmation` (clarification 2026-11-27).

Une réponse qui ne passe pas ces règles n'entraîne aucune modification du board (SC-008).

## Interface d'une commande

```ts
interface ArgSpec {
  name: string;
  type: "string" | "number" | "boolean" | "enum";
  required: boolean;
  values?: readonly string[];          // pour enum
  description: string;
}

interface CommandDefinition<A = Record<string, unknown>> {
  name: string;                        // snake_case, unique
  description: string;                 // lue par le moteur
  args: readonly ArgSpec[];
  requiresConfirmation?: (args: A, ctx: ActionContext) => Target[] | null;
  // Résolution d'une cible (FR-025). Appelé pendant la validation, avant toute exécution.
  // `ok: false` rejette le lot entier et liste les candidats.
  resolve?: (args: A, ctx: ActionContext) => { ok: true } | { ok: false; candidates: Target[] };
  run: (args: A, ctx: ActionContext) => ActionResult;
}
```

`ActionContext` porte le workspace capturé à l'envoi, son store de board, les actions de caméra (`setCenter`, centre de vue), et l'ouverture du sélecteur de fichiers. Une commande ne lit jamais un store de workspace par nom global.

## Actions V1

| Nom | Args | Confirmation | Effet |
|---|---|---|---|
| `create_agent` | `provider` : enum `claude`, `codex`, `copilot`, `shell` ; `name?` : string | Non | Crée une carte agent au centre de la vue, démarre la session dans le dossier du workspace |
| `create_card` | `kind` : enum `note`, `kanban`, `image` | Non | Crée la carte au centre de la vue. Pour `image`, ouvre le sélecteur de fichiers |
| `move_camera` | `target_id?` : string ; `zoom?` : number (0.22 à 1) | Non | Centre sur la carte `target_id` et/ou règle le zoom. Ne modifie pas le board |
| `close_agent` | `agent_id` : string | **Oui** | Arrête la session (`pty_kill`) puis retire la carte |
| `delete_card` | `card_id` : string | **Oui** | Retire la carte. Si c'est un agent actif, arrête la session avant |
| `create_group` | `name` : string | Non | **Bloquée : dépend de la feature 002.** Non enregistrée tant que son modèle n'est pas validé |
| `add_agent_to_group` | `agent_id`, `group_id` | Non | **Bloquée : dépend de la feature 002.** Non enregistrée tant que son modèle n'est pas validé |

Les deux dernières lignes ne sont pas enregistrées dans le registre au moment de la livraison V1 : l'enregistrement est une tâche distincte qui attend la validation de la spec de la feature 002 (clarification 2026-11-27). Un nom absent du registre est traité comme inconnu (règle 3).

## Confirmation

Pour `close_agent` et `delete_card`, `requiresConfirmation` retourne les cibles. Le dialogue réutilise `ConfirmDialog` (`src/canvas/ConfirmDialog.tsx`) et liste chaque cible avec son nombre. Sans validation, aucun élément du lot n'est exécuté, y compris les créations du même lot (règle 5).

## Ordre et arrêt

Les actions s'exécutent dans l'ordre du tableau. Au premier `failed` ou `target_missing`, le lot s'arrête : les actions suivantes reçoivent `not_run` (edge case « lot arrêté »). Les actions déjà réussies ne sont pas annulées.

## Ajouter une capacité

1. Déclarer un `CommandDefinition` dans `src/chat/commands/` et l'ajouter à la liste d'enregistrement.
2. Écrire ses tests (validation des args, confirmation, effet sur un board de test).
3. Aucune modification du parseur, du dialogue, de l'envoi ni du fil (FR-007, SC-006).
