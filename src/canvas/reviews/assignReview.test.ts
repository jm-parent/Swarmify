import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { createBoardStore, type BoardStore } from "../boardStore";
import { useImportNotice } from "../ImportNotice";
import { closeReview } from "../reports/reportOps";
import type { BoardNode } from "../types";
import { startReviewDispatch } from "./reviewDispatch";
import { assignPrToReviewTeam, ORCHESTRATOR_PRESET } from "./assignReview";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./reviewDispatch", () => ({
  startReviewDispatch: vi.fn(),
  reviewFolder: vi.fn(async (_ws: string, reviewId: string) => ({ folder: `C:\\data\\reviews\\${reviewId}`, sep: "\\" })),
}));
vi.mock("../reports/reportOps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../reports/reportOps")>()),
  closeReview: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);
const dispatchMock = vi.mocked(startReviewDispatch);
const closeMock = vi.mocked(closeReview);
const prRef = { owner: "acme", repo: "app", number: 7 };
const origin = { x: 100, y: 200 };

// La liste des revues sur disque part avant create_review : on isole l'appel de création.
function createReviewArgs(): { reviewId: string } {
  return invokeMock.mock.calls.find(([cmd]) => cmd === "create_review")?.[1] as { reviewId: string };
}

function reviewTeam(store: BoardStore): string {
  return store.getState().createGroup({ name: "Équipe Review", role: "reviewers", teamType: "review", position: { x: 0, y: 0 } });
}

// Orchestrateur hors équipe, tel que le crée assignPrToReviewTeam, rattaché à une revue de la PR.
function addOrchestrator(store: BoardStore, reviewId: string): string {
  const id = store.getState().addCard("agent", { x: 2000, y: 0 });
  store.getState().updateCard(id, {
    terminal: { shell: "powershell", preset: ORCHESTRATOR_PRESET, cwd: "", sessionId: "s-orchestrateur" },
    orchestrator: { reviewId, reviewFolder: "C:\\x", assignedAt: 0 },
  });
  return id;
}

function addPrReport(store: BoardStore, groupId: string | null, reviewId: string, state: string, reportPrRef = prRef) {
  store.setState({
    nodes: [
      ...store.getState().nodes,
      {
        id: `report-${reviewId}`,
        type: "pr-report",
        position: { x: 0, y: 0 },
        data: { review: { reviewId, groupId, prRef: reportPrRef, state } },
      } as unknown as BoardNode,
    ],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  invokeMock.mockResolvedValue(undefined);
  dispatchMock.mockResolvedValue(undefined);
  closeMock.mockResolvedValue({} as never);
  useImportNotice.setState({ messages: [] });
});

describe("assignPrToReviewTeam", () => {
  it("adds the orchestrator and a running report card before the dispatch starts", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    let nodesAtDispatch: BoardNode[] = [];
    dispatchMock.mockImplementation(async () => {
      nodesAtDispatch = store.getState().nodes;
    });

    await assignPrToReviewTeam(store, prRef, origin);

    expect(invokeMock).toHaveBeenCalledWith(
      "create_review",
      expect.objectContaining({ workspaceId: "ws-test", groupId: null, prRef }),
    );
    const reviewId = createReviewArgs().reviewId;
    const [, orchestratorId] = dispatchMock.mock.calls[0];
    const orchestrator = nodesAtDispatch.find((n) => n.id === orchestratorId);
    expect(orchestrator?.type).toBe("agent");
    expect(orchestrator?.data.terminal?.preset).toBe(ORCHESTRATOR_PRESET);
    expect(orchestrator?.parentId).toBeUndefined();
    const report = nodesAtDispatch.find((n) => n.type === "pr-report" && n.data.review?.reviewId === reviewId);
    expect(report?.data.review).toMatchObject({ groupId: null, state: "running", report: { kind: "missing" } });
    expect(store.getState().nodes.some((n) => n.type === "group")).toBe(false);
    expect(dispatchMock).toHaveBeenCalledWith(reviewId, orchestratorId);
  });

  it("leaves the board untouched and shows the error when the review cannot be created", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    const before = store.getState().nodes;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "create_review") throw new Error("dépôt refusé");
      return undefined;
    });

    await assignPrToReviewTeam(store, prRef, origin);

    expect(store.getState().nodes).toBe(before);
    expect(dispatchMock).not.toHaveBeenCalled();
    expect(useImportNotice.getState().messages[0]).toContain("dépôt refusé");
  });

  it("ne reprend pas un agent copilot libre de l'équipe : l'orchestrateur est une carte hors groupe", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    const groupId = reviewTeam(store);
    const freeId = store.getState().addAgentsToGroup(groupId, [ORCHESTRATOR_PRESET])[0];

    await assignPrToReviewTeam(store, prRef, origin);

    const reviewId = createReviewArgs().reviewId;
    const [, orchestratorId] = dispatchMock.mock.calls[0];
    expect(orchestratorId).not.toBe(freeId);
    const orchestrator = store.getState().nodes.find((n) => n.id === orchestratorId);
    expect(orchestrator?.parentId).toBeUndefined();
    expect(orchestrator?.data.orchestrator?.reviewId).toBe(reviewId);
    expect(store.getState().nodes.find((n) => n.id === freeId)?.data.orchestrator).toBeUndefined();
  });

  it("reprend l'orchestrateur de la PR encore en mission après une revue terminée, sans en créer un second", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    addPrReport(store, null, "rev-old", "done");
    const orchestratorId = addOrchestrator(store, "rev-old");

    await assignPrToReviewTeam(store, prRef, origin);

    const reviewId = createReviewArgs().reviewId;
    expect(reviewId).not.toBe("rev-old");
    expect(dispatchMock).toHaveBeenCalledWith(reviewId, orchestratorId);
    expect(store.getState().nodes.filter((n) => n.type === "agent")).toHaveLength(1);
    expect(store.getState().nodes.find((n) => n.id === orchestratorId)?.data.orchestrator?.reviewId).toBe(reviewId);
  });

  it("ignore l'orchestrateur d'une AUTRE PR et en crée un nouveau pour celle-ci", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    addPrReport(store, null, "rev-other", "done", { owner: "acme", repo: "app", number: 8 });
    const otherId = addOrchestrator(store, "rev-other");

    await assignPrToReviewTeam(store, prRef, origin);

    const [, orchestratorId] = dispatchMock.mock.calls[0];
    expect(orchestratorId).not.toBe(otherId);
    expect(store.getState().nodes.filter((n) => n.type === "agent")).toHaveLength(2);
  });

  it("refuse l'affectation quand l'orchestrateur de la PR est déjà dans une revue en cours", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    addPrReport(store, null, "rev-busy", "running");
    addOrchestrator(store, "rev-busy");

    await assignPrToReviewTeam(store, prRef, origin);

    expect(invokeMock).not.toHaveBeenCalledWith("create_review", expect.anything());
    expect(store.getState().nodes.filter((n) => n.type === "agent")).toHaveLength(1);
    expect(useImportNotice.getState().messages[0]).toContain("déjà en revue");
  });

  describe("PR déjà terminée", () => {
    const addReviewReport = (store: BoardStore, groupId: string, reviewId: string, reportPrRef = prRef) =>
      addPrReport(store, groupId, reviewId, "done", reportPrRef);

    it("refuse une nouvelle revue quand une revue de la même PR a un verdict-final.json", async () => {
      const store = createBoardStore("ws-test", "C:\\projet", []);
      const groupId = reviewTeam(store);
      addReviewReport(store, groupId, "rev-old");
      const before = store.getState().nodes;
      invokeMock.mockImplementation(async (cmd: string) => (cmd === "review_files_exist" ? [] : undefined));

      await assignPrToReviewTeam(store, prRef, origin);

      expect(invokeMock).not.toHaveBeenCalledWith("create_review", expect.anything());
      expect(dispatchMock).not.toHaveBeenCalled();
      expect(store.getState().nodes).toBe(before);
      expect(useImportNotice.getState().messages[0]).toBe("PR déjà terminée, aucun nouveau cycle");
    });

    it("accepte une nouvelle revue quand la revue existante n'a pas de verdict-final.json", async () => {
      const store = createBoardStore("ws-test", "C:\\projet", []);
      const groupId = reviewTeam(store);
      addReviewReport(store, groupId, "rev-old");
      invokeMock.mockImplementation(async (cmd: string) => (cmd === "review_files_exist" ? ["verdict-final.json"] : undefined));

      await assignPrToReviewTeam(store, prRef, origin);

      expect(invokeMock).toHaveBeenCalledWith("create_review", expect.objectContaining({ groupId: null, prRef }));
      expect(dispatchMock).toHaveBeenCalled();
    });

    it("refuse une nouvelle revue quand la revue terminée n'a plus de carte mais garde un verdict-final.json sur disque", async () => {
      const store = createBoardStore("ws-test", "C:\\projet", []);
      const before = store.getState().nodes;
      invokeMock.mockImplementation(async (cmd: string) => {
        if (cmd === "list_review_reports") return [{ reviewId: "rev-supprimee", prRef, state: "done" }];
        return cmd === "review_files_exist" ? [] : undefined;
      });

      await assignPrToReviewTeam(store, prRef, origin);

      expect(invokeMock).toHaveBeenCalledWith("review_files_exist", expect.objectContaining({ reviewId: "rev-supprimee" }));
      expect(invokeMock).not.toHaveBeenCalledWith("create_review", expect.anything());
      expect(store.getState().nodes).toBe(before);
      expect(useImportNotice.getState().messages[0]).toBe("PR déjà terminée, aucun nouveau cycle");
    });

    it("ne bloque pas quand la vérification du verdict échoue", async () => {
      const store = createBoardStore("ws-test", "C:\\projet", []);
      const groupId = reviewTeam(store);
      addReviewReport(store, groupId, "rev-old");
      invokeMock.mockImplementation(async (cmd: string) => {
        if (cmd === "review_files_exist") throw new Error("ipc indisponible");
        return undefined;
      });

      await assignPrToReviewTeam(store, prRef, origin);

      expect(invokeMock).toHaveBeenCalledWith("create_review", expect.objectContaining({ groupId: null, prRef }));
      expect(useImportNotice.getState().messages).toEqual([]);
    });

    it("une revue terminée d'une AUTRE PR n'empêche pas l'affectation", async () => {
      const store = createBoardStore("ws-test", "C:\\projet", []);
      const groupId = reviewTeam(store);
      addReviewReport(store, groupId, "rev-other", { owner: "acme", repo: "app", number: 8 });
      invokeMock.mockImplementation(async (cmd: string) => (cmd === "review_files_exist" ? [] : undefined));

      await assignPrToReviewTeam(store, prRef, origin);

      expect(invokeMock).toHaveBeenCalledWith("create_review", expect.objectContaining({ groupId: null, prRef }));
      expect(dispatchMock).toHaveBeenCalled();
      expect(useImportNotice.getState().messages).not.toContain("PR déjà terminée, aucun nouveau cycle");
    });

    it("PR sans carte : pas de refus, aucune vérification de verdict", async () => {
      const store = createBoardStore("ws-test", "C:\\projet", []);

      await assignPrToReviewTeam(store, prRef, origin);

      expect(invokeMock).not.toHaveBeenCalledWith("review_files_exist", expect.anything());
      expect(invokeMock).toHaveBeenCalledWith("create_review", expect.objectContaining({ groupId: null, prRef }));
      expect(dispatchMock).toHaveBeenCalled();
      expect(useImportNotice.getState().messages).toEqual([]);
    });
  });

  it("deux affectations concurrentes pour la même PR ne créent qu'une revue", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);

    await Promise.all([assignPrToReviewTeam(store, prRef, origin), assignPrToReviewTeam(store, prRef, origin)]);

    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === "create_review")).toHaveLength(1);
    expect(dispatchMock).toHaveBeenCalledTimes(1);
    expect(useImportNotice.getState().messages).toEqual(["Une affectation est déjà en cours pour cette PR"]);
  });

  it("un dispatch qui échoue ferme la revue, délie l'orchestrateur et libère le verrou de la PR", async () => {
    dispatchMock.mockRejectedValueOnce(new Error("dispatch KO"));
    const store = createBoardStore("ws-test", "C:\\projet", []);

    await assignPrToReviewTeam(store, prRef, origin);
    const reviewId = createReviewArgs().reviewId;
    const orchestratorId = dispatchMock.mock.calls[0][1];
    await vi.waitFor(() => expect(store.getState().nodes.find((n) => n.type === "pr-report")?.data.review?.state).toBe("error"));

    expect(closeMock).toHaveBeenCalledWith("ws-test", reviewId);
    expect(store.getState().nodes.find((n) => n.id === orchestratorId)?.data.orchestrator).toBeUndefined();
    expect(useImportNotice.getState().messages).toEqual(["Revue interrompue : dispatch KO"]);

    await assignPrToReviewTeam(store, prRef, origin);
    expect(dispatchMock).toHaveBeenCalledTimes(2);
  });
});
