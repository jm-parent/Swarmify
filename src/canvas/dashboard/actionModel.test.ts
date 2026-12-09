import { describe, expect, it } from "vitest";
import type { ReviewRecord } from "../persistence";
import type { CorrectionRecord } from "../reviews/correction/types";
import { applyFilters, buildDashboardActions, groupByPr, toThreadProgress, type DashboardAction } from "./actionModel";
import type { DashboardFilters } from "./dashboardStore";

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

  it("affiche PR fermée pour une action non terminée dont la PR est fermée, et garde terminée sinon", () => {
    const fermee = () => true;
    const [enCours] = buildDashboardActions([review(1000)], new Map([["rev-1", correction({ state: "en cours" })]]), 10_000, fermee);
    const [terminee] = buildDashboardActions(
      [review(1000)],
      new Map([["rev-1", correction({ state: "terminée", updatedAt: 2000 })]]),
      10_000,
      fermee,
    );

    expect(enCours.status).toBe("PR fermée");
    expect(terminee.status).toBe("terminée");
  });

  it("garde en erreur et son message quand la PR est fermée sans fusion", () => {
    const [action] = buildDashboardActions(
      [{ ...review(1000), errorReason: "Interrompue par le réseau" }],
      new Map([["rev-1", correction({ state: "interrompue" })]]),
      10_000,
      () => true,
    );

    expect(action.status).toBe("en erreur");
    expect(action.errorMessage).toBe("Interrompue par le réseau");
  });

  it("affiche en attente de démarrage pour une correction en cours sans tâche lancée", () => {
    const action = actionFor(correction({ state: "en cours", tasks: [] }));

    expect(action.status).toBe("en cours");
    expect(action.step).toBe("En attente de démarrage");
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

describe("archivable (matrice de data-model.md)", () => {
  function actionAvecPr(record: CorrectionRecord | undefined, prFermee = false): DashboardAction {
    const corrections = new Map(record ? [["rev-1", record]] : []);
    const [action] = buildDashboardActions([review(1000)], corrections, 10_000, () => prFermee);
    return action;
  }

  it.each<[string, Partial<CorrectionRecord>, string]>([
    ["terminée", { state: "terminée", updatedAt: 2000 }, "terminée"],
    ["arrêtée", { state: "arrêtée" }, "en erreur"],
    ["interrompue", { state: "interrompue" }, "en erreur"],
  ])("rend archivable une correction %s affichée en %s", (_, overrides, statut) => {
    const action = actionAvecPr(correction(overrides));

    expect(action.status).toBe(statut);
    expect(action.archivable).toBe(true);
  });

  it.each<[string, Partial<CorrectionRecord>]>([
    ["terminée", { state: "terminée", updatedAt: 2000 }],
    ["arrêtée", { state: "arrêtée" }],
  ])("rend archivable une correction %s sur PR fermée", (_, overrides) => {
    expect(actionAvecPr(correction(overrides), true).archivable).toBe(true);
  });

  it.each<[string, Partial<CorrectionRecord>]>([
    ["en cours", { state: "en cours" }],
    ["en attente", { state: "en attente" }],
    ["alerte", { state: "alerte" }],
  ])("ne rend pas archivable une correction %s", (_, overrides) => {
    expect(actionAvecPr(correction(overrides)).archivable).toBe(false);
  });

  it.each<[string, Partial<CorrectionRecord>]>([
    ["en cours", { state: "en cours" }],
    ["en attente", { state: "en attente" }],
  ])("ne rend pas archivable une correction %s sur PR fermée", (_, overrides) => {
    const action = actionAvecPr(correction(overrides), true);

    expect(action.status).toBe("PR fermée");
    expect(action.archivable).toBe(false);
  });

  it("ne rend pas archivable une revue sans correction", () => {
    expect(actionAvecPr(undefined).archivable).toBe(false);
  });

  it.each<[string, Partial<CorrectionRecord>, boolean, boolean]>([
    ["en cours sur PR fermée", { state: "en cours" }, true, true],
    ["en attente sur PR fermée", { state: "en attente" }, true, true],
    ["alerte", { state: "alerte" }, false, true],
    ["terminée", { state: "terminée", updatedAt: 2000 }, false, false],
    ["arrêtée", { state: "arrêtée" }, false, false],
  ])("signale une correction %s comme active selon son état", (_, overrides, prFermee, active) => {
    expect(actionAvecPr(correction(overrides), prFermee).correctionActive).toBe(active);
  });
});

describe("applyFilters", () => {
  const TOUS: DashboardFilters = { status: "all", repo: "all", group: "all" };

  // a : terminée, acme/app, g-1 · b : en cours, acme/app, g-2 · c : terminée, acme/web, g-1 · d : terminée, other/lib, g-2
  function actionsDeTest(): DashboardAction[] {
    const reviews: ReviewRecord[] = [
      { ...review(1000), reviewId: "a", groupId: "g-1", prRef: { owner: "acme", repo: "app", number: 1 } },
      { ...review(2000), reviewId: "b", groupId: "g-2", prRef: { owner: "acme", repo: "app", number: 2 }, state: "running" },
      { ...review(3000), reviewId: "c", groupId: "g-1", prRef: { owner: "acme", repo: "web", number: 3 } },
      { ...review(4000), reviewId: "d", groupId: "g-2", prRef: { owner: "other", repo: "lib", number: 4 } },
    ];
    return buildDashboardActions(reviews, new Map(), 10_000);
  }

  const keys = (actions: DashboardAction[]) => actions.map((action) => action.key);

  it("laisse passer toutes les actions avec des filtres à « all »", () => {
    expect(keys(applyFilters(actionsDeTest(), TOUS))).toEqual(["a", "b", "c", "d"]);
  });

  it("filtre sur le statut seul", () => {
    expect(keys(applyFilters(actionsDeTest(), { ...TOUS, status: "en cours" }))).toEqual(["b"]);
  });

  it("filtre sur le dépôt seul, au format owner/repo", () => {
    expect(keys(applyFilters(actionsDeTest(), { ...TOUS, repo: "acme/web" }))).toEqual(["c"]);
  });

  it("filtre sur le groupe seul", () => {
    expect(keys(applyFilters(actionsDeTest(), { ...TOUS, group: "g-2" }))).toEqual(["b", "d"]);
  });

  it("combine les trois filtres par intersection", () => {
    expect(keys(applyFilters(actionsDeTest(), { status: "terminée", repo: "acme/app", group: "g-1" }))).toEqual(["a"]);
  });

  it("ne mute pas le tableau d'entrée et garde son ordre", () => {
    const entree = [...actionsDeTest()].reverse();
    const avant = [...entree];

    const filtrees = applyFilters(entree, { ...TOUS, status: "terminée" });

    expect(entree).toEqual(avant);
    expect(keys(filtrees)).toEqual(["d", "c", "a"]);
  });
});

describe("groupByPr", () => {
  it("regroupe par PR, groupes dans l'ordre de première apparition, actions par startedAt croissant", () => {
    const reviews: ReviewRecord[] = [
      { ...review(3000), reviewId: "x", prRef: { owner: "acme", repo: "app", number: 2 } },
      { ...review(2000), reviewId: "y", prRef: { owner: "acme", repo: "app", number: 1 } },
      { ...review(1000), reviewId: "z", prRef: { owner: "acme", repo: "app", number: 2 } },
    ];
    const groupes = groupByPr(buildDashboardActions(reviews, new Map(), 10_000));

    expect(groupes.map((groupe) => groupe.key)).toEqual(["acme/app#2", "acme/app#1"]);
    expect(groupes[0].actions.map((action) => action.key)).toEqual(["z", "x"]);
    expect(groupes[1].actions.map((action) => action.key)).toEqual(["y"]);
  });

  it("ne mute pas le tableau d'entrée", () => {
    const actions = buildDashboardActions(
      [
        { ...review(2000), reviewId: "p", prRef: { owner: "acme", repo: "app", number: 5 } },
        { ...review(1000), reviewId: "q", prRef: { owner: "acme", repo: "app", number: 5 } },
      ],
      new Map(),
      10_000,
    );
    const avant = actions.map((action) => action.key);

    groupByPr(actions);

    expect(actions.map((action) => action.key)).toEqual(avant);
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
