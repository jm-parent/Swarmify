import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { BoardNode, ReviewState } from "../types";
import { closeReview, createReportEdge, followReportCards, reportEdgesOf, restackMeasuredReports, stackReportCards } from "./reportOps";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

function report(id: string, groupId: string, position = { x: 0, y: 0 }): BoardNode {
  return {
    id,
    type: "pr-report",
    position,
    width: 360,
    height: 320,
    data: {
      title: "Rapport de revue",
      status: "idle",
      collapsed: false,
      review: {
        reviewId: id,
        groupId,
        prRef: { owner: "o", repo: "r", number: 1 },
        state: "done",
        failedReviewers: [],
        dismissed: false,
        report: { kind: "missing", expectedPath: "x" },
      },
    },
  } as BoardNode;
}

function note(id: string, position = { x: 0, y: 0 }): BoardNode {
  return {
    id,
    type: "note",
    position,
    width: 280,
    height: 200,
    data: { title: "Note", status: "idle", body: "" },
  } as BoardNode;
}

function group(id: string, position: { x: number; y: number }): BoardNode {
  return {
    id,
    type: "group",
    position,
    width: 600,
    height: 440,
    data: { title: id, status: "idle", group: { role: "general", minSize: { width: 600, height: 440 } } },
  } as BoardNode;
}

describe("followReportCards", () => {
  it("ne déplace que les cartes de rapport du groupe ciblé", () => {
    const nodes = [
      report("r1", "gA", { x: 10, y: 20 }),
      report("r2", "gA", { x: 30, y: 40 }),
      report("r3", "gB", { x: 50, y: 60 }),
      note("n1", { x: 70, y: 80 }),
    ];
    const moved = followReportCards(nodes, "gA", { x: 100, y: -5 });
    expect(moved.find((n) => n.id === "r1")?.position).toEqual({ x: 110, y: 15 });
    expect(moved.find((n) => n.id === "r2")?.position).toEqual({ x: 130, y: 35 });
    expect(moved.find((n) => n.id === "r3")?.position).toEqual({ x: 50, y: 60 });
    expect(moved.find((n) => n.id === "n1")?.position).toEqual({ x: 70, y: 80 });
  });

  it("ne déplace pas les cartes listées dans skip", () => {
    const nodes = [report("r1", "gA", { x: 10, y: 20 }), report("r2", "gA", { x: 30, y: 40 })];
    const moved = followReportCards(nodes, "gA", { x: 5, y: 5 }, new Set(["r2"]));
    expect(moved.find((n) => n.id === "r1")?.position).toEqual({ x: 15, y: 25 });
    expect(moved.find((n) => n.id === "r2")?.position).toEqual({ x: 30, y: 40 });
  });

  it("renvoie les nœuds inchangés quand le groupe n'a aucune carte de rapport", () => {
    const nodes = [group("gA", { x: 0, y: 0 }), report("r1", "gB", { x: 10, y: 10 }), note("n1")];
    expect(followReportCards(nodes, "gA", { x: 100, y: 100 })).toEqual(nodes);
  });
});

describe("createReportEdge", () => {
  it("n'anime la flèche que pour une revue en cours", () => {
    expect(createReportEdge("gA", "r1", "running", false).animated).toBe(true);
  });

  it.each<ReviewState>(["done", "error"])("garde la flèche immobile pour l'état %s", (state) => {
    expect(createReportEdge("gA", "r1", state, false).animated).toBe(false);
  });

  it("garde la flèche immobile en running quand le mouvement est réduit", () => {
    expect(createReportEdge("gA", "r1", "running", true).animated).toBe(false);
  });
});

describe("reportEdgesOf", () => {
  it("ne relie que les cartes dont le groupe existe, sans animation en mouvement réduit", () => {
    const running = report("r1", "gA");
    running.data.review = { ...running.data.review!, state: "running" };
    const nodes = [group("gA", { x: 0, y: 0 }), running, report("r2", "gGone")];

    const edges = reportEdgesOf(nodes, true);

    expect(edges.map((e) => [e.source, e.target])).toEqual([["gA", "r1"]]);
    expect(edges[0].animated).toBe(false);
  });
});

describe("closeReview", () => {
  const prRef = { owner: "o", repo: "r", number: 1 };
  const missing = { kind: "missing", expectedPath: "rapport.md" };

  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it("appelle close_review puis relit la review avec les mêmes identifiants", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({
        review: { reviewId: "rev-1", groupId: "gA", prRef, state: "error", errorReason: "annulée par l'utilisateur", failedReviewers: [], dismissed: false, startedAt: 1 },
        report: missing,
      });

    await closeReview("ws-1", "rev-1");

    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["close_review", { workspaceId: "ws-1", reviewId: "rev-1" }],
      ["read_review_report", { workspaceId: "ws-1", reviewId: "rev-1" }],
    ]);
  });

  it("lève l'erreur de close_review sans relire la review", async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error("review.json illisible"));

    await expect(closeReview("ws-1", "rev-1")).rejects.toThrow("review.json illisible");
    expect(vi.mocked(invoke)).toHaveBeenCalledTimes(1);
  });

  it("signale que la review est close quand seule la relecture échoue", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("rapport illisible"));

    await expect(closeReview("ws-1", "rev-1")).rejects.toThrow("Review close ; relecture impossible : rapport illisible");
  });

  it("renvoie la review relue, en erreur « annulée par l'utilisateur »", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({
        review: { reviewId: "rev-1", groupId: "gA", prRef, state: "error", errorReason: "annulée par l'utilisateur", failedReviewers: [], dismissed: false, startedAt: 1 },
        report: missing,
      });

    await expect(closeReview("ws-1", "rev-1")).resolves.toEqual({
      reviewId: "rev-1",
      groupId: "gA",
      prRef,
      state: "error",
      errorReason: "annulée par l'utilisateur",
      failedReviewers: [],
      dismissed: false,
      report: missing,
    });
  });
});

describe("stackReportCards", () => {
  it("place la carte la plus récente au plus près de la sortie du groupe, espacées de 12 px", () => {
    const owner = group("gA", { x: 100, y: 200 });
    const [newest, middle, oldest] = stackReportCards(owner, [
      report("newest", "gA"),
      report("middle", "gA"),
      report("oldest", "gA"),
    ]).map((n) => n.position);

    const outputY = owner.position.y + (owner.height ?? 0) / 2;
    expect(newest.y).toBe(outputY);
    expect(newest.y).toBeLessThan(middle.y);
    expect(middle.y).toBeLessThan(oldest.y);
    expect(middle.y - newest.y - 320).toBe(12);
    expect(oldest.y - middle.y - 320).toBe(12);
    expect(newest.x).toBe(middle.x);
    expect(middle.x).toBe(oldest.x);
  });
});

describe("restackMeasuredReports", () => {
  it("descend la carte du dessous quand la carte du dessus est mesurée plus haute", () => {
    const owner = group("gA", { x: 100, y: 200 });
    const [newest, oldest] = stackReportCards(owner, [report("newest", "gA"), report("oldest", "gA")]);
    const before = [owner, oldest, newest];
    const after = before.map((n) => (n.id === "newest" ? { ...n, measured: { width: 360, height: 500 } } : n));

    const restacked = restackMeasuredReports(before, after);

    expect(restacked.find((n) => n.id === "newest")?.position.y).toBe(newest.position.y);
    expect(restacked.find((n) => n.id === "oldest")?.position.y).toBe(newest.position.y + 500 + 12);
  });
});
