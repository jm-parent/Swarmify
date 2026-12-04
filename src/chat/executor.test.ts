import { describe, it, expect, vi } from "vitest";
import type { ActionResult, CommandDefinition, Target } from "./registry";
import { registerCommand } from "./registry";
import { planLot, runLot } from "./executor";

const ctx = { workspace: "test" };

function result(name: string, status: ActionResult["status"]): ActionResult {
  return { name, status, message: status };
}

function register(def: CommandDefinition): CommandDefinition {
  registerCommand(def);
  return def;
}

describe("planLot", () => {
  it("rejette tout le lot pour un nom inconnu, sans exécuter les autres actions", () => {
    const run = vi.fn(() => result("exec_nom_ok", "done"));
    register({ name: "exec_nom_ok", description: "", args: [], run });

    const plan = planLot(
      [
        { name: "exec_nom_ok", args: {} },
        { name: "exec_nom_absente", args: {} },
      ],
      ctx,
    );

    expect(plan.kind).toBe("rejected");
    expect(plan).toMatchObject({ reason: "unknown_command" });
    expect(run).not.toHaveBeenCalled();
  });

  it("rejette tout le lot pour un champ d'arguments non déclaré", () => {
    const run = vi.fn(() => result("exec_champ", "done"));
    register({
      name: "exec_champ",
      description: "",
      args: [{ name: "provider", type: "enum", required: true, values: ["claude", "codex"], description: "" }],
      run,
    });

    const plan = planLot([{ name: "exec_champ", args: { provider: "claude", extra: 1 } }], ctx);

    expect(plan).toMatchObject({ kind: "rejected", reason: "invalid_args" });
    expect(run).not.toHaveBeenCalled();
  });

  it("rejette une valeur d'enum hors des valeurs possibles", () => {
    register({
      name: "exec_enum",
      description: "",
      args: [{ name: "provider", type: "enum", required: true, values: ["claude", "codex"], description: "" }],
      run: () => result("exec_enum", "done"),
    });

    const plan = planLot([{ name: "exec_enum", args: { provider: "gemini" } }], ctx);

    expect(plan).toMatchObject({ kind: "rejected", reason: "invalid_args" });
  });

  it("ne considère pas un champ hérité du prototype comme présent", () => {
    register({
      name: "exec_prototype",
      description: "",
      args: [{ name: "name", type: "string", required: true, description: "" }],
      run: () => result("exec_prototype", "done"),
    });

    const plan = planLot([{ name: "exec_prototype", args: {} }], ctx);

    expect(plan).toMatchObject({ kind: "rejected", reason: "invalid_args" });
  });

  it("rejette le lot et liste les candidats quand la cible est ambiguë", () => {
    const run = vi.fn(() => result("exec_ambigu", "done"));
    const candidates: Target[] = [
      { id: "a1", label: "Agent Alpha", kind: "agent" },
      { id: "a2", label: "Agent Alpha bis", kind: "agent" },
    ];
    register({
      name: "exec_ambigu",
      description: "",
      args: [{ name: "agent_id", type: "string", required: true, description: "" }],
      resolve: () => ({ ok: false, candidates }),
      run,
    });

    const plan = planLot([{ name: "exec_ambigu", args: { agent_id: "alpha" } }], ctx);

    expect(plan).toMatchObject({ kind: "rejected", reason: "ambiguous", candidates });
    expect(run).not.toHaveBeenCalled();
  });

  it("renvoie confirmation sans exécuter quand une commande demande confirmation", () => {
    const run = vi.fn(() => result("exec_confirme", "done"));
    const runCreation = vi.fn(() => result("exec_creation", "done"));
    const target: Target = { id: "c1", label: "Carte Note", kind: "note" };
    register({
      name: "exec_confirme",
      description: "",
      args: [{ name: "card_id", type: "string", required: true, description: "" }],
      requiresConfirmation: () => [target],
      run,
    });
    register({
      name: "exec_creation",
      description: "",
      args: [],
      run: runCreation,
    });

    const plan = planLot(
      [
        { name: "exec_creation", args: {} },
        { name: "exec_confirme", args: { card_id: "c1" } },
      ],
      ctx,
    );

    expect(plan).toMatchObject({ kind: "confirmation", targets: [target] });
    expect(plan.kind === "confirmation" && plan.plan.map((step) => step.name)).toEqual([
      "exec_creation",
      "exec_confirme",
    ]);
    expect(runCreation).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("garde une commande de confirmation vide (tableau vide) en confirmation", () => {
    register({
      name: "exec_confirme_vide",
      description: "",
      args: [],
      requiresConfirmation: () => [],
      run: () => result("exec_confirme_vide", "done"),
    });

    const plan = planLot([{ name: "exec_confirme_vide", args: {} }], ctx);

    expect(plan).toMatchObject({ kind: "confirmation", targets: [] });
  });

  it("rejette le lot, sans confirmation, si une action après la confirmation est inconnue", () => {
    const requiresConfirmation = vi.fn(() => [{ id: "c1", label: "Carte", kind: "note" as const }]);
    register({
      name: "exec_confirme_avant_inconnue",
      description: "",
      args: [],
      requiresConfirmation,
      run: () => result("exec_confirme_avant_inconnue", "done"),
    });

    const plan = planLot(
      [
        { name: "exec_confirme_avant_inconnue", args: {} },
        { name: "exec_nom_absente_apres", args: {} },
      ],
      ctx,
    );

    expect(plan).toMatchObject({ kind: "rejected", reason: "unknown_command" });
    expect(requiresConfirmation).not.toHaveBeenCalled();
  });

  it("passe en prêt quand resolve renvoie ok: true, et exécute ensuite", () => {
    const run = vi.fn(() => result("exec_resolu", "done"));
    const resolve = vi.fn(() => ({ ok: true as const }));
    register({
      name: "exec_resolu",
      description: "",
      args: [{ name: "agent_id", type: "string", required: true, description: "" }],
      resolve,
      run,
    });

    const plan = planLot([{ name: "exec_resolu", args: { agent_id: "a1" } }], ctx);

    expect(plan.kind).toBe("ready");
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    if (plan.kind !== "ready") return;
    expect(runLot(plan.plan, ctx)).toEqual([{ name: "exec_resolu", status: "done", message: "done" }]);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("rejette le lot avec invalid_args et le message de l'erreur si resolve lève une exception", () => {
    const run = vi.fn(() => result("exec_resolve_leve", "done"));
    register({
      name: "exec_resolve_leve",
      description: "",
      args: [],
      resolve: () => {
        throw new Error("resolve en panne");
      },
      run,
    });

    const plan = planLot([{ name: "exec_resolve_leve", args: {} }], ctx);

    expect(plan).toEqual({ kind: "rejected", reason: "invalid_args", message: "resolve en panne" });
    expect(run).not.toHaveBeenCalled();
  });

});

describe("planLot, commandes internes", () => {
  it("traite une commande interne comme inconnue sans allowInternal, et l'accepte avec", () => {
    const run = vi.fn(() => result("exec_interne", "done"));
    register({ name: "exec_interne", description: "", args: [], internal: true, run });

    const refused = planLot([{ name: "exec_interne", args: {} }], ctx);
    expect(refused).toMatchObject({ kind: "rejected", reason: "unknown_command" });

    const accepted = planLot([{ name: "exec_interne", args: {} }], ctx, { allowInternal: true });
    expect(accepted.kind).toBe("ready");
  });
});

describe("runLot", () => {
  it.each(["failed", "target_missing"] as const)(
    "arrête au premier statut %s et marque les suivantes not_run",
    (status) => {
      const [nameA, nameB, nameC] = [`exec_lot_a_${status}`, `exec_lot_b_${status}`, `exec_lot_c_${status}`];
      const runC = vi.fn(() => result(nameC, "done"));
      register({ name: nameA, description: "", args: [], run: () => result(nameA, "done") });
      register({ name: nameB, description: "", args: [], run: () => result(nameB, status) });
      register({ name: nameC, description: "", args: [], run: runC });

      const plan = planLot(
        [
          { name: nameA, args: {} },
          { name: nameB, args: {} },
          { name: nameC, args: {} },
        ],
        ctx,
      );
      expect(plan.kind).toBe("ready");
      if (plan.kind !== "ready") return;

      const results = runLot(plan.plan, ctx);

      expect(results.map((r) => r.status)).toEqual(["done", status, "not_run"]);
      expect(runC).not.toHaveBeenCalled();
    },
  );

  it("transforme une exception de run en failed avec le message de l'erreur", () => {
    register({
      name: "exec_leve",
      description: "",
      args: [],
      run: () => {
        throw new Error("boom");
      },
    });

    const plan = planLot([{ name: "exec_leve", args: {} }], ctx);
    expect(plan.kind).toBe("ready");
    if (plan.kind !== "ready") return;

    expect(runLot(plan.plan, ctx)).toEqual([{ name: "exec_leve", status: "failed", message: "boom" }]);
  });
});
