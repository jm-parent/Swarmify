import { describe, expect, it } from "vitest";

import { validatePlan } from "./planValidation";

const validArgs = {
  reviewer: "securite",
  title: "Sécurité",
  cli: "copilot",
  brief: "briefs/securite.md",
};

function addReviewer(args: Record<string, unknown>) {
  return { name: "add_reviewer", args: { ...validArgs, ...args } };
}

function planOf(actions: unknown[], version: unknown = 1) {
  return JSON.stringify({ version, actions });
}

function validPlan(args: Record<string, unknown> = {}) {
  return planOf([addReviewer(args)]);
}

function accepted(raw: string, existingReviewerNames: string[] = []) {
  const result = validatePlan(raw, existingReviewerNames);
  if (!result.ok) throw new Error(`plan refusé : ${result.reason}`);
  return result.reviewers;
}

function refusal(raw: string, existingReviewerNames: string[] = []) {
  const result = validatePlan(raw, existingReviewerNames);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("plan accepté alors qu'il devait être refusé");
  expect(result.reason.trim().length).toBeGreaterThan(0);
  return result.reason;
}

describe("validatePlan : plan valide", () => {
  it("accepte un plan valide et renvoie les reviewers", () => {
    expect(accepted(validPlan())).toEqual([
      {
        reviewer: "securite",
        title: "Sécurité",
        cli: "copilot",
        brief: "briefs/securite.md",
      },
    ]);
  });

  it.each(["claude", "codex", "shell"])(
    "accepte seulement le cli copilot, refuse le cli %s",
    (cli) => {
      expect(refusal(validPlan({ cli }))).toContain("cli non autorisé");
    },
  );

  it("accepte copilot", () => {
    expect(accepted(validPlan({ cli: "copilot" }))[0].cli).toBe("copilot");
  });

  it("accepte exactement 4 actions (plafond inclus)", () => {
    const actions = ["a", "b", "c", "d"].map((reviewer) =>
      addReviewer({ reviewer, brief: `briefs/${reviewer}.md` }),
    );
    expect(accepted(planOf(actions))).toHaveLength(4);
  });

  it("ignore les champs inconnus au niveau racine et dans args", () => {
    const raw = JSON.stringify({
      version: 1,
      comment: "ignoré",
      actions: [addReviewer({ extra: 42 })],
    });
    expect(accepted(raw)).toEqual([
      {
        reviewer: "securite",
        title: "Sécurité",
        cli: "copilot",
        brief: "briefs/securite.md",
      },
    ]);
  });

  it("accepte un reviewer absent de existingReviewerNames", () => {
    expect(accepted(validPlan(), ["perf"])).toHaveLength(1);
  });
});

describe("validatePlan : forme du plan", () => {
  it("refuse une version différente de 1", () => {
    refusal(planOf([addReviewer({})], 2));
  });

  it("refuse un JSON invalide", () => {
    refusal('{"version":1,"actions":[');
  });

  it("refuse un texte qui n'est pas du JSON", () => {
    refusal("pas du json");
  });

  it("refuse plus de 4 actions", () => {
    const actions = ["a", "b", "c", "d", "e"].map((reviewer) =>
      addReviewer({ reviewer, brief: `briefs/${reviewer}.md` }),
    );
    refusal(planOf(actions));
  });

  it("refuse une action dont le nom n'est pas add_reviewer", () => {
    refusal(planOf([{ name: "remove_reviewer", args: validArgs }]));
  });

  it("refuse un titre vide", () => {
    refusal(validPlan({ title: "" }));
  });

  it("refuse le champ group", () => {
    refusal(validPlan({ group: "groupe-1" }));
  });

  it.each(["gemini", "Copilot", ""])("refuse le cli %j", (cli) => {
    refusal(validPlan({ cli }));
  });

  it("refuse tout le plan si une seule action est invalide", () => {
    const raw = planOf([
      addReviewer({ reviewer: "perf", brief: "briefs/perf.md" }),
      addReviewer({
        reviewer: "qualite",
        cli: "gemini",
        brief: "briefs/qualite.md",
      }),
    ]);
    refusal(raw);
  });
});

describe("validatePlan : nom du reviewer", () => {
  it.each(["sécurité", "sec urité", "../secu", "sécu.rite", "Sec_2-b"])(
    "refuse le nom %j qui n'est pas un personId",
    (reviewer) => {
      const reason = refusal(validPlan({ reviewer, brief: `briefs/${reviewer}.md` }));
      expect(reason).toContain(reviewer);
    },
  );

  it("accepte un personId : minuscules, chiffres et tirets", () => {
    expect(
      accepted(validPlan({ reviewer: "sec-2-b", brief: "briefs/sec-2-b.md" })),
    ).toHaveLength(1);
  });
});

describe("validatePlan : unicité du reviewer", () => {
  it("refuse deux actions qui portent le même reviewer", () => {
    const reason = refusal(
      planOf([addReviewer({}), addReviewer({ title: "Autre" })]),
    );
    expect(reason).toContain("securite");
  });

  it("refuse un reviewer déjà présent sur le plateau", () => {
    const reason = refusal(validPlan(), ["securite"]);
    expect(reason).toContain("securite");
  });
});

describe("validatePlan : brief", () => {
  it.each([
    "briefs/autre.md",
    "securite.md",
    "/briefs/securite.md",
    "briefs/securite.txt",
  ])("refuse le brief %j différent de briefs/<reviewer>.md", (brief) => {
    const reason = refusal(validPlan({ brief }));
    expect(reason).toContain("securite");
  });
});
