# Contrat : commande `reorganize` du chat

Point d'entrée exposé au chat du workspace uniquement. Il n'est pas exposé au shell des agents ni à la CLI (FR-012).

## Enregistrement

- **Fichier** : `src/chat/commands.ts`, via `register<Args, ChatContext>(...)`.
- **Nom** : `reorganize`.
- **Description** : « Réorganise le workspace en grille : chaque groupe forme un bloc, les cartes hors groupe un bloc à part. »
- **Arguments** : aucun (`args: []`).

## Contexte requis

`ChatContext` (`commands.ts`) gagne un champ :

```text
reorganize: () => boolean
```

Il est fourni par `ChatBar` dans `setChatContext(workspaceId, { ..., reorganize })`, à partir de la fonction de `Board` (`useReorganizeWorkspace`).

## Résultat

Même forme que les autres commandes : `{ name, status, message, cardId? }`.

| Cas | `status` | `message` |
|-----|----------|-----------|
| Le board a changé | `ok` | « Workspace réorganisé. » |
| Board vide ou disposition déjà identique | `ok` | « Rien à réorganiser. » |

Aucun cas ne renvoie `error` pendant la réorganisation. Une erreur de chargement du board reste gérée par le chargement existant (spec, Edge Cases).

## Équivalence avec le bouton

La commande et le bouton « Réorganiser » appellent la même fonction `reorganize()`. Le résultat est identique (FR-011, SC-004). Une seconde exécution ne change rien (idempotence).
