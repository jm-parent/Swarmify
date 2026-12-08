import { describe, expect, it } from "vitest";
import type { ReviewRecord } from "../persistence";
import type { CorrectionRecord } from "../reviews/correction/types";
import { buildDashboardActions, toThreadProgress, type DashboardAction } from "./actionModel";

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

  it("reprend les constats dans l'ordre du triage avec fichier, ligne et statut", () => {
    const action = actionFor(
      correction({
        triage: [
          { id: "c-2", severity: "majeur", path: "src/b.ts", line: 9, status: "corrige" },
          { id: "c-1", severity: "bloquant", path: "src/a.ts", line: 3, status: "echec" },
        ],
      }),
    );

    expect(action.constatList.map(({ id, path, line, status }) => ({ id, path, line, status }))).toEqual([
      { id: "c-2", path: "src/b.ts", line: 9, status: "corrige" },
      { id: "c-1", path: "src/a.ts", line: 3, status: "echec" },
    ]);
  });

  it("reprend les constats écartés avec leur justification", () => {
    const action = actionFor(
      correction({ rejected: [{ constatId: "c-1", justification: "faux positif" }] }),
    );

    expect(action.decisions).toEqual([{ constatId: "c-1", justification: "faux positif" }]);
  });

  it("reprend les relecteurs en échec de la review", () => {
    const failedReviewers = [{ name: "securite", reason: "timeout" }];
    const [action] = buildDashboardActions([{ ...review(1000), failedReviewers }], new Map(), 10_000);

    expect(action.failedReviewers).toEqual(failedReviewers);
  });

  it("donne aux commentaires de la PR l'onglet Files de la PR", () => {
    const [action] = buildDashboardActions([review(1000)], new Map(), 10_000);

    expect(action.github.commentsUrl).toBe(`${action.github.prUrl}/files`);
  });

  it("donne des listes vides de constats, décisions et relecteurs sans correction enregistrée", () => {
    const [action] = buildDashboardActions([review(1000)], new Map(), 10_000);

    expect(action.constatList).toEqual([]);
    expect(action.decisions).toEqual([]);
    expect(action.failedReviewers).toEqual([]);
  });

  it("signale une correction illisible sans retirer l'action", () => {
    const [action] = buildDashboardActions([review(1000)], new Map([["rev-1", "illisible"]]), 10_000);

    expect(action.correctionUnreadable).toBe(true);
    expect(action.step).toBe("rapport indisponible");
  });

  it("ne signale pas de correction illisible pour une correction lisible", () => {
    expect(actionFor(correction({ state: "en cours" })).correctionUnreadable).toBe(false);
  });
});

describe("toThreadProgress", () => {
  it("reprend les trois compteurs et calcule les fils en attente", () => {
    expect(toThreadProgress({ comments: 5, replies: 2, resolved: 3 }, "2026-12-08T10:00:00.000Z")).toEqual({
      commentaires: 5,
      reponses: 2,
      resolus: 3,
      enAttente: 2,
      lectureAt: "2026-12-08T10:00:00.000Z",
    });
  });

  it("ramène les fils en attente à 0 quand plus de fils sont résolus que de commentaires", () => {
    expect(toThreadProgress({ comments: 1, replies: 0, resolved: 3 }, "t").enAttente).toBe(0);
  });
});
