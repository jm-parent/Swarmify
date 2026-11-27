import { describe, it, expect, vi } from "vitest";
import type { ActionResult, Target } from "./registry";
import { registerCommand } from "./registry";
import { planLot, runLot, type ExecutableCommand } from "./executor";

const ctx = { workspace: "test" };

function result(name: string, status: ActionResult["status"]): ActionResult {
  return { name, status, message: status };
}

function register(def: ExecutableCommand): ExecutableCommand {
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
      run: () => result("exec_creation", "done"),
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
    expect(run).not.toHaveBeenCalled();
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
