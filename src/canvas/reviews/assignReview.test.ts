import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { createBoardStore, type BoardStore } from "../boardStore";
import { useImportNotice } from "../ImportNotice";
import { closeReview } from "../reports/reportOps";
import type { BoardNode } from "../types";
import { startReviewDispatch } from "./reviewDispatch";
import { assignPrToReviewTeam, ORCHESTRATOR_PRESET } from "./assignReview";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./reviewDispatch", () => ({ startReviewDispatch: vi.fn() }));
vi.mock("../reports/reportOps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../reports/reportOps")>()),
  closeReview: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);
const dispatchMock = vi.mocked(startReviewDispatch);
const closeMock = vi.mocked(closeReview);
const prRef = { owner: "acme", repo: "app", number: 7 };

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
    const { reviewId } = invokeMock.mock.calls[0][1] as { reviewId: string };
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
    invokeMock.mockRejectedValueOnce(new Error("dépôt refusé"));

    await assignPrToReviewTeam(store, groupId, prRef);

    expect(store.getState().nodes).toBe(before);
    expect(dispatchMock).not.toHaveBeenCalled();
    expect(useImportNotice.getState().messages[0]).toContain("dépôt refusé");
  });

  it("closes the review when the team disappears while it was being created", async () => {
    const store = createBoardStore("ws-test", "C:\\projet", []);
    const groupId = reviewTeam(store);
    invokeMock.mockImplementationOnce(async () => {
      store.setState({ nodes: [] });
    });

    await assignPrToReviewTeam(store, groupId, prRef);

    const { reviewId } = invokeMock.mock.calls[0][1] as { reviewId: string };
    expect(closeMock).toHaveBeenCalledWith("ws-test", reviewId);
    expect(dispatchMock).not.toHaveBeenCalled();
    expect(store.getState().nodes.some((n) => n.type === "pr-report")).toBe(false);
  });
});
