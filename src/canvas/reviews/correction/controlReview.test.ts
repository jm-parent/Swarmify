import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { startControlReviewDispatch } from "./controlReview";
import { startReviewDispatch } from "../reviewDispatch";
import { CORRECTION_CONTROL_REVIEW_EVENT, type ControlReviewPayload } from "./types";

const h = vi.hoisted(() => ({ open: {} as Record<string, unknown>, show: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../reviewDispatch", () => ({ startReviewDispatch: vi.fn(async () => {}) }));
vi.mock("../../../workspaces/workspaceStore", () => ({ useWorkspaceStore: { getState: () => ({ open: h.open }) } }));
vi.mock("../../ImportNotice", () => ({ useImportNotice: { getState: () => ({ show: h.show }) } }));

const payload: ControlReviewPayload = {
  workspaceId: "ws1",
  reviewId: "r1",
  controlReviewId: "r1-control-1",
  branch: "swarmify/correction-c1",
  worktree: "C:/wt/correction",
  headSha: "abc123",
  retryDelayMs: 2000,
};

async function emit(event: ControlReviewPayload) {
  await startControlReviewDispatch();
  const handler = vi.mocked(listen).mock.calls.find(([name]) => name === CORRECTION_CONTROL_REVIEW_EVENT)?.[1] as (e: {
    payload: ControlReviewPayload;
  }) => void;
  handler({ payload: event });
}

describe("startControlReviewDispatch", () => {
  beforeEach(() => {
    vi.mocked(listen).mockClear();
    vi.mocked(startReviewDispatch).mockClear();
    vi.mocked(invoke).mockClear();
    h.show.mockClear();
  });

  it("starts the control review on the orchestrator card of the source review", async () => {
    h.open = { ws1: { store: { getState: () => ({ nodes: [{ id: "orch", data: { orchestrator: { reviewId: "r1" } } }] }) } } };
    await emit(payload);
    await vi.waitFor(() =>
      expect(startReviewDispatch).toHaveBeenCalledWith("r1", "orch", {
        workspaceId: "ws1",
        reviewId: "r1-control-1",
        worktree: payload.worktree,
        branch: payload.branch,
        headSha: payload.headSha,
        retryDelayMs: 2000,
      }),
    );
  });

  it("notifies and starts nothing when no orchestrator card owns the review", async () => {
    h.open = { ws1: { store: { getState: () => ({ nodes: [] }) } } };
    await emit(payload);
    await vi.waitFor(() => expect(h.show).toHaveBeenCalledOnce());
    expect(h.show.mock.calls[0][0][0]).toContain("orchestrateur introuvable");
    expect(startReviewDispatch).not.toHaveBeenCalled();
  });

  it("records the blocage on the source review when no orchestrator card owns it (R3)", async () => {
    h.open = { ws1: { store: { getState: () => ({ nodes: [] }) } } };
    await emit(payload);
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("report_control_review_failure", {
        workspaceId: "ws1",
        reviewId: "r1",
        motif: expect.stringContaining("orchestrateur introuvable"),
      }),
    );
  });
});
