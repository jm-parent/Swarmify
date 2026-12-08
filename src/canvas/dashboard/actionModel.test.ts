import { describe, expect, it } from "vitest";
import type { ReviewRecord } from "../persistence";
import type { CorrectionRecord } from "../reviews/correction/types";
import { buildDashboardActions, type DashboardAction } from "./actionModel";

const PR = { owner: "acme", repo: "app", number: 7 };

function review(startedAt: number): ReviewRecord {
  return {
    reviewId: "rev-1",
    groupId: "g-1",
    prRef: PR,
    state: "done",
    errorReason: null,
    failedReviewers: [],
    dismissed: false,
    startedAt,
  };
}

function correction(overrides: Partial<CorrectionRecord>): CorrectionRecord {
  return {
    version: 1,
    reviewId: "rev-1",
    headSha: "abc123",
    state: "en cours",
    cycles: 0,
    triage: [],
    tasks: [],
    rejected: [],
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function actionFor(record: CorrectionRecord, startedAt = 1000, now = 10_000): DashboardAction {
  const [action] = buildDashboardActions([review(startedAt)], new Map([["rev-1", record]]), now);
  return action;
}

describe("buildDashboardActions", () => {
  it("reprend le titre de la PR de la review dans la ligne d'action", () => {
    const [action] = buildDashboardActions([{ ...review(1000), prTitle: "Ajoute le cache" }], new Map(), 10_000);
    expect(action.prTitle).toBe("Ajoute le cache");
  });

  it("affiche terminée quand la correction est terminée après une review terminée", () => {
    expect(actionFor(correction({ state: "terminée", updatedAt: 2000 })).status).toBe("terminée");
  });

  it("affiche en cours quand la correction attend une décision ouverte", () => {
    expect(actionFor(correction({ state: "alerte" })).status).toBe("en cours");
  });

  it("donne une durée nulle quand la fin précède le début", () => {
    expect(actionFor(correction({ state: "terminée", updatedAt: 500 }), 1000).durationMs).toBeNull();
  });

  it("affiche le nombre de cycles brut hors bornes et classe un constat sans sévérité en information", () => {
    const action = actionFor(
      correction({
        cycles: 5,
        triage: [{ id: "c-1", path: "src/a.ts", line: 3, status: "a_traiter" }],
      }),
    );

    expect(action.cycles).toEqual({ used: 5, max: 2 });
    expect(action.constats.information).toBe(1);
  });
});
