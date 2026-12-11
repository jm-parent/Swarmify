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

// La liste des revues sur disque part avant create_review : on isole l'appel de création.
function createReviewArgs(): { reviewId: string } {
  return invokeMock.mock.calls.find(([cmd]) => cmd === "create_review")?.[1] as { reviewId: string };
}

function reviewTeam(store: BoardStore): string {
  return store.getState().createGroup({ name: "Équipe Review", role: "reviewers", teamType: "review", position: { x: 0, y: 0 } });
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
    const groupId = reviewTeam(store);
    let nodesAtDispatch: BoardNode[] = [];
    dispatchMock.mockImplementation(async () => {
      nodesAtDispatch = store.getState().nodes;
    });

    await assignPrToReviewTeam(store, groupId, prRef);

    expect(invokeMock).toHaveBeenCalledWith(
      "create_review",
      expect.objectContaining({ workspaceId: "ws-test", groupId, prRef }),
    );
    const reviewId = createReviewArgs().reviewId;
    const [, orchestratorId] = dispatchMock.mock.calls[0];
    const orchestrator = nodesAtDispatch.find((n) => n.id === orchestratorId);
    expect(orchestrator?.type).toBe("agent");
    expect(orchestrator?.data.terminal?.preset).toBe(ORCHESTRATOR_PRESET);
    const report = nodesAtDispatch.find((n) => n.type === "pr-report" && n.data.review?.reviewId === reviewId);
    expect(report?.data.review).toMatchObject({ groupId, state: "running", report: { kind: "missing" } });
    expect(dispatchMock).toHaveBeenCalledWith(reviewId, orchestratorId);
  });

  it("leaves the board untouched and shows the error when the review cannot be created", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    const groupId = reviewTeam(store);
    const before = store.getState().nodes;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "create_review") throw new Error("dépôt refusé");
      return undefined;
    });

    await assignPrToReviewTeam(store, groupId, prRef);

    expect(store.getState().nodes).toBe(before);
    expect(dispatchMock).not.toHaveBeenCalled();
    expect(useImportNotice.getState().messages[0]).toContain("dépôt refusé");
  });

  it("closes the review when the team disappears while it was being created", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    const groupId = reviewTeam(store);
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "create_review") store.setState({ nodes: [] });
      return undefined;
    });

    await assignPrToReviewTeam(store, groupId, prRef);

    const reviewId = createReviewArgs().reviewId;
    expect(closeMock).toHaveBeenCalledWith("ws-test", reviewId);
    expect(dispatchMock).not.toHaveBeenCalled();
    expect(store.getState().nodes.some((n) => n.type === "pr-report")).toBe(false);
  });

  it("reuses a fresh copilot agent of the team as orchestrator, without creating a second one", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    const groupId = reviewTeam(store);
    const agentId = store.getState().addAgentsToGroup(groupId, [ORCHESTRATOR_PRESET])[0];

    await assignPrToReviewTeam(store, groupId, prRef);

    const reviewId = createReviewArgs().reviewId;
    expect(dispatchMock).toHaveBeenCalledWith(reviewId, agentId);
    expect(store.getState().nodes.filter((n) => n.type === "agent")).toHaveLength(1);
    const agent = store.getState().nodes.find((n) => n.id === agentId);
    expect(agent?.data.orchestrator).toMatchObject({ reviewId, reviewFolder: `C:\\data\\reviews\\${reviewId}` });
    expect(agent?.data.pendingLaunch).toBe(true);
  });

  it("reuses the orchestrator still in mission from a finished review, without creating a second one", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    const groupId = reviewTeam(store);
    const orchestratorId = store.getState().addAgentsToGroup(groupId, [ORCHESTRATOR_PRESET])[0];
    store.getState().updateCard(orchestratorId, { orchestrator: { reviewId: "rev-old", reviewFolder: "C:\\x", assignedAt: 0 } });

    await assignPrToReviewTeam(store, groupId, prRef);

    const reviewId = createReviewArgs().reviewId;
    expect(reviewId).not.toBe("rev-old");
    expect(dispatchMock).toHaveBeenCalledWith(reviewId, orchestratorId);
    expect(store.getState().nodes.filter((n) => n.type === "agent")).toHaveLength(1);
    expect(store.getState().nodes.find((n) => n.id === orchestratorId)?.data.orchestrator?.reviewId).toBe(reviewId);
  });

  it("refuses the assignment when the orchestrator of the team is already in a running review", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    const groupId = reviewTeam(store);
    const orchestratorId = store.getState().addAgentsToGroup(groupId, [ORCHESTRATOR_PRESET])[0];
    store.getState().updateCard(orchestratorId, { orchestrator: { reviewId: "rev-busy", reviewFolder: "C:\\x", assignedAt: 0 } });
    store.setState({
      nodes: [
        ...store.getState().nodes,
        {
          id: "report-busy",
          type: "pr-report",
          position: { x: 0, y: 0 },
          data: { review: { reviewId: "rev-busy", groupId, state: "running" } },
        } as unknown as BoardNode,
      ],
    });

    await assignPrToReviewTeam(store, groupId, prRef);

    expect(invokeMock).not.toHaveBeenCalledWith("create_review", expect.anything());
    expect(store.getState().nodes.filter((n) => n.type === "agent")).toHaveLength(1);
    expect(useImportNotice.getState().messages[0]).toContain("déjà en revue");
  });

  it("does not take a copilot agent that is currently running, and adds a new orchestrator instead", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    const groupId = reviewTeam(store);
    const busyId = store.getState().addAgentsToGroup(groupId, [ORCHESTRATOR_PRESET])[0];
    store.setState({ signals: { [busyId]: { state: "running", at: Date.now() } } as never });

    await assignPrToReviewTeam(store, groupId, prRef);

    const [, orchestratorId] = dispatchMock.mock.calls[0];
    expect(orchestratorId).not.toBe(busyId);
    expect(store.getState().nodes.filter((n) => n.type === "agent")).toHaveLength(2);
    const orchestrator = store.getState().nodes.find((n) => n.id === orchestratorId);
    expect(orchestrator?.data.orchestrator?.reviewId).toBeDefined();
  });

  describe("PR déjà terminée", () => {
    function addReviewReport(store: BoardStore, groupId: string, reviewId: string, reportPrRef = prRef) {
      store.setState({
        nodes: [
          ...store.getState().nodes,
          {
            id: `report-${reviewId}`,
            type: "pr-report",
            position: { x: 0, y: 0 },
            data: { review: { reviewId, groupId, prRef: reportPrRef, state: "done" } },
          } as unknown as BoardNode,
        ],
      });
    }

    it("refuse une nouvelle revue quand une revue de la même PR a un verdict-final.json", async () => {
      const store = createBoardStore("ws-test", "C:\\projet", []);
      const groupId = reviewTeam(store);
      addReviewReport(store, groupId, "rev-old");
      const before = store.getState().nodes;
      invokeMock.mockImplementation(async (cmd: string) => (cmd === "review_files_exist" ? [] : undefined));

      await assignPrToReviewTeam(store, groupId, prRef);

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

      await assignPrToReviewTeam(store, groupId, prRef);

      expect(invokeMock).toHaveBeenCalledWith("create_review", expect.objectContaining({ groupId, prRef }));
      expect(dispatchMock).toHaveBeenCalled();
    });

    it("refuse une nouvelle revue quand la revue terminée n'a plus de carte mais garde un verdict-final.json sur disque", async () => {
      const store = createBoardStore("ws-test", "C:\\projet", []);
      const groupId = reviewTeam(store);
      const before = store.getState().nodes;
      invokeMock.mockImplementation(async (cmd: string) => {
        if (cmd === "list_review_reports") return [{ reviewId: "rev-supprimee", prRef, state: "done" }];
        return cmd === "review_files_exist" ? [] : undefined;
      });

      await assignPrToReviewTeam(store, groupId, prRef);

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

      await assignPrToReviewTeam(store, groupId, prRef);

      expect(invokeMock).toHaveBeenCalledWith("create_review", expect.objectContaining({ groupId, prRef }));
      expect(useImportNotice.getState().messages).toEqual([]);
    });

    it("une revue terminée d'une AUTRE PR n'empêche pas l'affectation", async () => {
      const store = createBoardStore("ws-test", "C:\\projet", []);
      const groupId = reviewTeam(store);
      addReviewReport(store, groupId, "rev-other", { owner: "acme", repo: "app", number: 8 });
      invokeMock.mockImplementation(async (cmd: string) => (cmd === "review_files_exist" ? [] : undefined));

      await assignPrToReviewTeam(store, groupId, prRef);

      expect(invokeMock).toHaveBeenCalledWith("create_review", expect.objectContaining({ groupId, prRef }));
      expect(dispatchMock).toHaveBeenCalled();
      expect(useImportNotice.getState().messages).not.toContain("PR déjà terminée, aucun nouveau cycle");
    });

    it("PR sans carte : pas de refus, aucune vérification de verdict", async () => {
      const store = createBoardStore("ws-test", "C:\\projet", []);
      const groupId = reviewTeam(store);

      await assignPrToReviewTeam(store, groupId, prRef);

      expect(invokeMock).not.toHaveBeenCalledWith("review_files_exist", expect.anything());
      expect(invokeMock).toHaveBeenCalledWith("create_review", expect.objectContaining({ groupId, prRef }));
      expect(dispatchMock).toHaveBeenCalled();
      expect(useImportNotice.getState().messages).toEqual([]);
    });
  });
});
