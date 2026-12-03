import {
  getCommand,
  type ActionResult,
  type ArgSpec,
  type CommandDefinition,
  type Target,
} from "./registry";

export interface LotAction {
  name: string;
  args: Record<string, unknown>;
}

export interface PlannedAction<C = unknown> {
  name: string;
  command: CommandDefinition<Record<string, unknown>, C>;
  args: Record<string, unknown>;
}

export type PlanResult<C = unknown> =
  | {
      kind: "rejected";
      reason: "unknown_command" | "invalid_args" | "ambiguous";
      message: string;
      candidates?: Target[];
    }
  | { kind: "confirmation"; targets: Target[]; plan: PlannedAction<C>[] }
  | { kind: "ready"; plan: PlannedAction<C>[] };

const NOT_RUN_MESSAGE = "Non exécutée : une action précédente a échoué ou sa cible est absente.";

function rejected<C>(
  reason: "unknown_command" | "invalid_args" | "ambiguous",
  message: string,
  candidates?: Target[],
): PlanResult<C> {
  return candidates ? { kind: "rejected", reason, message, candidates } : { kind: "rejected", reason, message };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function matchesSpec(spec: ArgSpec, value: unknown): boolean {
  switch (spec.type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "enum":
      return typeof value === "string" && (spec.values?.includes(value) ?? false);
  }
}

function checkArgs(command: { name: string; args: readonly ArgSpec[] }, args: Record<string, unknown>): string | null {
  const declared = new Set(command.args.map((spec) => spec.name));
  for (const key of Object.keys(args)) {
    if (!declared.has(key)) {
      return `Argument inconnu "${key}" pour "${command.name}".`;
    }
  }
  for (const spec of command.args) {
    const present = Object.prototype.hasOwnProperty.call(args, spec.name);
    if (!present || args[spec.name] === undefined) {
      if (spec.required) {
        return `Argument obligatoire absent "${spec.name}" pour "${command.name}".`;
      }
      continue;
    }
    if (!matchesSpec(spec, args[spec.name])) {
      return `Valeur invalide pour "${spec.name}" dans "${command.name}".`;
    }
  }
  return null;
}

export interface PlanOptions {
  // Seul le dispatch des reviews l'active : une commande interne est sinon traitée comme inconnue.
  allowInternal?: boolean;
}

/**
 * Valide le lot entier avant toute exécution. Un seul défaut rejette tout le lot.
 * Si une commande demande confirmation, rien n'est exécuté et les cibles sont renvoyées.
 */
export function planLot<C>(lot: readonly LotAction[], ctx: C, options: PlanOptions = {}): PlanResult<C> {
  const plan: PlannedAction<C>[] = [];

  for (const action of lot) {
    const command = getCommand<Record<string, unknown>, C>(action.name);
    if (!command || (command.internal && !options.allowInternal)) {
      return rejected("unknown_command", `Commande inconnue : "${action.name}".`);
    }
    if (!isPlainObject(action.args)) {
      return rejected("invalid_args", `Arguments invalides pour "${action.name}".`);
    }
    const problem = checkArgs(command, action.args);
    if (problem) {
      return rejected("invalid_args", problem);
    }
    if (command.resolve) {
      let resolution;
      try {
        resolution = command.resolve(action.args, ctx);
      } catch (error) {
        return rejected("invalid_args", error instanceof Error ? error.message : String(error));
      }
      if (!resolution.ok) {
        const labels = resolution.candidates.map((target) => target.label).join(", ");
        return rejected(
          "ambiguous",
          `Cible ambiguë pour "${command.name}" : ${labels}.`,
          resolution.candidates,
        );
      }
    }
    plan.push({ name: command.name, command, args: action.args });
  }

  const targets: Target[] = [];
  let needsConfirmation = false;
  for (const step of plan) {
    const found = step.command.requiresConfirmation?.(step.args, ctx);
    if (found != null) {
      needsConfirmation = true;
      targets.push(...found);
    }
  }
  return needsConfirmation ? { kind: "confirmation", targets, plan } : { kind: "ready", plan };
}

/**
 * Exécute le plan dans l'ordre. Au premier `failed` ou `target_missing`, les actions suivantes ne sont pas lancées.
 */
export function runLot<C>(plan: readonly PlannedAction<C>[], ctx: C): ActionResult[] {
  const results: ActionResult[] = [];
  let stopped = false;

  for (const step of plan) {
    if (stopped) {
      results.push({ name: step.name, status: "not_run", message: NOT_RUN_MESSAGE });
      continue;
    }
    const result = execute(step, ctx);
    results.push(result);
    if (result.status === "failed" || result.status === "target_missing") {
      stopped = true;
    }
  }
  return results;
}

function execute<C>(step: PlannedAction<C>, ctx: C): ActionResult {
  try {
    return step.command.run(step.args, ctx);
  } catch (error) {
    return {
      name: step.name,
      status: "failed",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
