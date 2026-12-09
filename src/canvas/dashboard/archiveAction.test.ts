import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBoardStore, type BoardStore } from "../boardStore";
import type { BoardNode } from "../types";
import { useWorkspaceStore } from "../../workspaces/workspaceStore";
import { archiveAndRemove } from "./archiveAction";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

const WS = "ws-archive";
const TEAM = "team";
const ARCHIVE_PATH = "C:\\archives\\rev-A";

function team(): BoardNode {
  return {
    id: TEAM,
    type: "group",
    position: { x: 0, y: 0 },
    width: 600,
    height: 400,
    data: {
      title: "Équipe Dev",
      status: "idle",
      collapsed: false,
      group: { role: "general", teamType: "standard", minSize: { width: 300, height: 200 } },
    },
  };
}

function devAgent(id: string, reviewId: string): BoardNode {
  return {
    id,
    type: "agent",
    position: { x: 20, y: 20 },
    parentId: TEAM,
    width: 200,
    height: 120,
    data: { title: id, status: "idle", collapsed: false, correction: { reviewId, role: "dev" } },
  };
}

function prReport(id: string, reviewId: string): BoardNode {
  return {
    id,
    type: "pr-report",
    position: { x: 800, y: 0 },
    width: 360,
    data: {
      title: "Rapport de revue",
      status: "idle",
      collapsed: false,
      review: {
        reviewId,
        groupId: "review-group",
        prRef: { owner: "acme", repo: "app", number: 42 },
        state: "done",
        failedReviewers: [],
        dismissed: false,
        report: { kind: "missing", expectedPath: "report.md" },
      },
    },
  } as unknown as BoardNode;
}

// archiveAndRemove n'a pas de store en argument : il retrouve le board du workspace actif.
function openBoard(nodes: BoardNode[]): BoardStore {
  const store = createBoardStore(WS, "C:\\projet", nodes);
  useWorkspaceStore.setState({ activeId: WS, open: { [WS]: { store, detach: () => {} } } });
  return store;
}

function ids(store: BoardStore): string[] {
  return store.getState().nodes.map((n) => n.id).sort();
}

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  useWorkspaceStore.setState({ activeId: null, open: {} });
});

describe("archiveAndRemove", () => {
  it("après succès, retire les agents de la review puis garde le groupe s'il reste un membre", async () => {
    const store = openBoard([team(), devAgent("a1", "rev-A"), devAgent("a2", "rev-A"), devAgent("b1", "rev-B")]);
    invokeMock.mockResolvedValue(ARCHIVE_PATH);

    await expect(archiveAndRemove(WS, "rev-A")).resolves.toBe(ARCHIVE_PATH);

    expect(invokeMock).toHaveBeenCalledWith("archive_correction", { workspaceId: WS, reviewId: "rev-A" });
    expect(ids(store)).toEqual(["b1", TEAM]);
    expect(store.getState().nodes.find((n) => n.id === "b1")?.parentId).toBe(TEAM);
  });

  it("après succès, retire le groupe d'équipe quand il ne contient plus que des agents archivés", async () => {
    const store = openBoard([team(), devAgent("a1", "rev-A"), devAgent("a2", "rev-A")]);
    invokeMock.mockResolvedValue(ARCHIVE_PATH);

    await archiveAndRemove(WS, "rev-A");

    expect(store.getState().nodes).toEqual([]);
  });

  it("après échec, propage l'erreur et ne retire aucun nœud", async () => {
    const nodes = [team(), devAgent("a1", "rev-A"), devAgent("a2", "rev-A")];
    const store = openBoard(nodes);
    invokeMock.mockRejectedValue(new Error("Archive refusée : dossier verrouillé"));

    await expect(archiveAndRemove(WS, "rev-A")).rejects.toThrow("Archive refusée : dossier verrouillé");

    expect(store.getState().nodes).toEqual(nodes);
  });

  it("ne lève pas d'erreur quand le dossier pr-report a disparu, et retire l'agent rev-A", async () => {
    const store = openBoard([team(), devAgent("a1", "rev-A"), prReport("report", "rev-A")]);
    invokeMock.mockResolvedValue(ARCHIVE_PATH);

    await expect(archiveAndRemove(WS, "rev-A")).resolves.toBe(ARCHIVE_PATH);

    expect(store.getState().nodes.some((n) => n.id === "a1")).toBe(false);
  });
});
