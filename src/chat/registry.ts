export interface ArgSpec {
  name: string;
  type: "string" | "number" | "boolean" | "enum";
  required: boolean;
  values?: readonly string[];
  description: string;
}

export interface Target {
  id: string;
  label: string;
  kind: "agent" | "note" | "kanban" | "image" | "group";
}

export interface ActionResult {
  name: string;
  status: "done" | "failed" | "not_run" | "target_missing";
  message: string;
  cardId?: string;
}

export interface CommandDefinition<A = Record<string, unknown>, C = unknown> {
  name: string;
  description: string;
  args: readonly ArgSpec[];
  requiresConfirmation?: (args: A, ctx: C) => Target[] | null;
  resolve?: (args: A, ctx: C) => { ok: true } | { ok: false; candidates: Target[] };
  run: (args: A, ctx: C) => ActionResult;
  // Commande réservée au code applicatif : absente du catalogue envoyé au modèle.
  internal?: boolean;
}

const NAME_PATTERN = /^[a-z][a-z0-9_]*$/;

const commands = new Map<string, CommandDefinition<never, never>>();

export function registerCommand<A, C>(def: CommandDefinition<A, C>): void {
  if (!NAME_PATTERN.test(def.name)) {
    throw new Error(`Nom de commande invalide : "${def.name}"`);
  }
  if (commands.has(def.name)) {
    throw new Error(`Commande déjà enregistrée : "${def.name}"`);
  }
  commands.set(def.name, def);
}

export function getCommand<A = Record<string, unknown>, C = unknown>(
  name: string,
): CommandDefinition<A, C> | undefined {
  return commands.get(name) as CommandDefinition<A, C> | undefined;
}

export function listCommands(): { name: string; description: string; args: readonly ArgSpec[] }[] {
  return [...commands.values()]
    .filter((def) => !def.internal)
    .map(({ name, description, args }) => ({ name, description, args }));
}
