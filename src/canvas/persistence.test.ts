import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { serializeBoard } from "./boardFile";
import { createBoardStore, createCard } from "./boardStore";
import { createGroup } from "./groups/groupOps";
import { attachAutosave, attachReviewDiscovery, dismissReviewReports, hideRetiredReportNodes, loadWorkspaceNodes, toReportContent, withFolder } from "./persistence";
import { createReportCard } from "./reports/reportOps";
import type { BoardNode } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => path,
  invoke: vi.fn(async () => null),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));

const IMAGE_FILE = "11111111-2222-3333-4444-555555555555.png";

function agentNode(id: string, cwd: string): BoardNode {
  return {
    id,
    type: "agent",
    position: { x: 0, y: 0 },
    width: 560,
    height: 380,
    selected: false,
    data: {
      title: "Agent",
      status: "idle",
      collapsed: false,
      terminal: { shell: "powershell", preset: "copilot", cwd, sessionId: `session-${id}` },
    },
  };
}

function imageNode(): BoardNode {
  return {
    id: "img",
    type: "image",
    position: { x: 10, y: 10 },
    width: 280,
    height: 200,
    selected: false,
    data: {
      title: "photo.png",
      status: "idle",
      collapsed: false,
      image: {
        file: IMAGE_FILE,
        format: "png",
        originalName: "photo.png",
        bytes: 10,
        width: 280,
        height: 200,
        addedAt: "2026-01-01T00:00:00.000Z",
      },
    },
  };
}

describe("persistence", () => {
  beforeEach(() => {
    vi.stubGlobal("window", new EventTarget());
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("withFolder remplace le cwd des agents seulement", () => {
    const nodes = [agentNode("a", "C:\\ancien"), createCard("note", { x: 0, y: 0 })];
    const out = withFolder(nodes, "C:\\projet");
    expect(out[0].data.terminal?.cwd).toBe("C:\\projet");
    expect(out[1]).toEqual(nodes[1]);
  });

  it("detach annule la sauvegarde en attente", () => {
    vi.useFakeTimers();
    const store = createBoardStore("ws-1", "C:\\projet", []);
    const detach = attachAutosave(store);
    store.getState().addCard("note", { x: 0, y: 0 });
    detach();
    vi.runAllTimers();
    expect(invoke).not.toHaveBeenCalledWith("save_board", expect.anything());
  });

  it("sauvegarde le board du workspace après le délai de debounce", () => {
    vi.useFakeTimers();
    const store = createBoardStore("ws-1", "C:\\projet", []);
    const detach = attachAutosave(store);
    store.getState().addCard("note", { x: 0, y: 0 });

    vi.advanceTimersByTime(499);
    expect(invoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(invoke).toHaveBeenCalledWith("save_board", { workspaceId: "ws-1", data: expect.any(String) });
    detach();
  });

  it("écrit la sauvegarde en attente au beforeunload", () => {
    vi.useFakeTimers();
    const store = createBoardStore("ws-1", "C:\\projet", []);
    const detach = attachAutosave(store);
    store.getState().addCard("note", { x: 0, y: 0 });

    window.dispatchEvent(new Event("beforeunload"));
    expect(invoke).toHaveBeenCalledWith("save_board", { workspaceId: "ws-1", data: expect.any(String) });
    detach();
  });

  it("charge les nœuds sauvegardés avec le dossier courant et purge les images inutilisées", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) =>
      command === "load_board" ? serializeBoard([agentNode("a", "C:\\ancien"), imageNode()]) : null,
    );

    const nodes = await loadWorkspaceNodes("ws-1", "C:\\projet");

    expect(invoke).toHaveBeenCalledWith("load_board", { workspaceId: "ws-1" });
    expect(nodes?.[0].data.terminal?.cwd).toBe("C:\\projet");
    expect(nodes?.[1].data.image?.file).toBe(IMAGE_FILE);
    expect(invoke).toHaveBeenCalledWith("purge_unused_images", { workspaceId: "ws-1", referenced: [IMAGE_FILE] });
  });

  it("ne purge un workspace qu'une fois par lancement, pas à chaque rechargement", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) =>
      command === "load_board" ? serializeBoard([imageNode()]) : null,
    );

    await loadWorkspaceNodes("ws-purge-once", "C:\\projet");
    await loadWorkspaceNodes("ws-purge-once", "C:\\projet");

    const purges = vi.mocked(invoke).mock.calls.filter(([command]) => command === "purge_unused_images");
    expect(purges).toHaveLength(1);
  });

  it("renvoie undefined quand rien n'est sauvegardé", async () => {
    expect(await loadWorkspaceNodes("ws-1", "C:\\projet")).toBeUndefined();
  });

  it("hideRetiredReportNodes retire pr-report et pr-progress, garde les autres nœuds, sans modifier l'entrée", () => {
    const retired = (id: string, type: string) => ({ ...agentNode(id, "C:\\projet"), id, type }) as BoardNode;
    const input = [agentNode("a1", "C:\\projet"), retired("r1", "pr-report"), retired("p1", "pr-progress")];

    const visible = hideRetiredReportNodes(input);

    expect(visible.map((n) => n.id)).toEqual(["a1"]);
    expect(input.map((n) => n.id)).toEqual(["a1", "r1", "p1"]);
  });

  it("lève une erreur quand le chargement échoue ou que le board ne se lit pas", async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error("base indisponible"));
    await expect(loadWorkspaceNodes("ws-1", "C:\\projet")).rejects.toThrow("Chargement du board impossible");

    vi.mocked(invoke).mockResolvedValueOnce("pas du json");
    await expect(loadWorkspaceNodes("ws-1", "C:\\projet")).rejects.toThrow("Chargement du board impossible");
  });

  describe("conversion du rapport", () => {
    it("transmet le markdown brut tel quel", () => {
      expect(toReportContent({ kind: "text", raw: "# Titre\n\n## Verdict\n- `a.ts:1` — Texte." })).toEqual({
        kind: "text",
        raw: "# Titre\n\n## Verdict\n- `a.ts:1` — Texte.",
      });
    });
  });

  describe("découverte des rapports de revue", () => {
    const REVIEW = {
      reviewId: "rev-1",
      groupId: "g1",
      prRef: { owner: "o", repo: "r", number: 7 },
      state: "done",
      errorReason: null,
      failedReviewers: [],
      dismissed: false,
      startedAt: 1,
      endedAt: 2,
    };

    function groupNode(id: string): BoardNode {
      return createGroup([], { id }).nodes[0];
    }

    it("crée au chargement la carte d'une review listée dont le groupe existe", async () => {
      vi.mocked(invoke).mockImplementation(async (command: string) => {
        if (command === "load_board") return serializeBoard([groupNode("g1")]);
        if (command === "list_review_reports") return [REVIEW];
        if (command === "read_review_report") return { review: REVIEW, report: { kind: "text", raw: "# Rapport" } };
        return null;
      });

      const nodes = await loadWorkspaceNodes("ws-review", "C:\\projet");

      const card = nodes?.find((n) => n.type === "pr-report");
      expect(card?.data.review).toMatchObject({
        reviewId: "rev-1",
        groupId: "g1",
        report: { kind: "text", raw: "# Rapport" },
      });
      expect(nodes?.some((n) => n.type === "pr-progress")).toBe(false);
      expect(invoke).toHaveBeenCalledWith("read_review_report", { workspaceId: "ws-review", reviewId: "rev-1" });
    });

    it("ne crée pas de carte pour une review dont le groupe est absent, et ne la lit pas", async () => {
      vi.mocked(invoke).mockImplementation(async (command: string) => {
        if (command === "load_board") return serializeBoard([groupNode("autre")]);
        if (command === "list_review_reports") return [REVIEW];
        return null;
      });

      const nodes = await loadWorkspaceNodes("ws-review-absent", "C:\\projet");

      expect(nodes?.some((n) => n.type === "pr-report")).toBe(false);
      expect(invoke).not.toHaveBeenCalledWith("read_review_report", expect.anything());
    });

    it("ne crée pas de carte pour la revue de contrôle d'une PR, et ne la lit pas", async () => {
      const CONTROL = { ...REVIEW, reviewId: "rev-1-control-1" };
      vi.mocked(invoke).mockImplementation(async (command: string) => {
        if (command === "load_board") return serializeBoard([groupNode("g1")]);
        if (command === "list_review_reports") return [CONTROL];
        return null;
      });

      const nodes = await loadWorkspaceNodes("ws-review-control", "C:\\projet");

      expect(nodes?.some((n) => n.type === "pr-report")).toBe(false);
      expect(invoke).not.toHaveBeenCalledWith("read_review_report", expect.anything());
    });

    it("ne duplique pas la carte d'une review à la passe de découverte suivante", async () => {
      vi.useFakeTimers();
      vi.mocked(invoke).mockImplementation(async (command: string) => {
        if (command === "list_review_reports") return [REVIEW];
        if (command === "read_review_report") return { review: REVIEW, report: { kind: "missing", expectedPath: "rapport.md" } };
        return null;
      });
      const store = createBoardStore("ws-review-live", "C:\\projet", [groupNode("g1")]);
      const detach = attachReviewDiscovery(store);

      await vi.advanceTimersByTimeAsync(2000);
      expect(store.getState().nodes.filter((n) => n.type === "pr-report")).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(2000);
      detach();

      expect(store.getState().nodes.filter((n) => n.type === "pr-report")).toHaveLength(1);
      expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "read_review_report")).toHaveLength(1);
    });

    it("met à jour l'état et le rapport d'une carte déjà posée quand la review se termine", async () => {
      vi.useFakeTimers();
      vi.mocked(invoke).mockImplementation(async (command: string) => {
        if (command === "list_review_reports") return [REVIEW];
        if (command === "read_review_report") return { review: REVIEW, report: { kind: "text", raw: "# Rapport" } };
        return null;
      });
      const group = groupNode("g1");
      const running = createReportCard(group, { ...REVIEW, state: "running", errorReason: undefined }, { kind: "missing", expectedPath: "rapport.md" });
      const store = createBoardStore("ws-review-sync", "C:\\projet", [group, running]);
      const detach = attachReviewDiscovery(store);

      await vi.advanceTimersByTimeAsync(2000);
      detach();

      const cards = store.getState().nodes.filter((n) => n.type === "pr-report");
      expect(cards).toHaveLength(1);
      expect(cards[0].data.review).toMatchObject({ state: "done", report: { kind: "text", raw: "# Rapport" } });
    });
  });

  describe("fermeture d'une carte de rapport", () => {
    const CLOSED_REVIEW = {
      reviewId: "rev-closed",
      groupId: "g-closed",
      prRef: { owner: "o", repo: "r", number: 9 },
      state: "done" as const,
      failedReviewers: [],
      dismissed: false,
    };

    function groupNode(id: string): BoardNode {
      return createGroup([], { id }).nodes[0];
    }

    it("marque dismissed uniquement les cartes de rapport transmises", () => {
      const card = createReportCard(groupNode("g-closed"), CLOSED_REVIEW, { kind: "missing", expectedPath: "rapport.md" });

      dismissReviewReports("ws-close", [card, createCard("note", { x: 0, y: 0 }), agentNode("a", "C:\\projet")]);

      expect(invoke).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledWith("dismiss_review_report", { workspaceId: "ws-close", reviewId: "rev-closed" });
    });

    it("ne recrée pas la carte d'une review fermée au polling suivant", async () => {
      vi.useFakeTimers();
      vi.mocked(invoke).mockImplementation(async (command: string) => {
        if (command === "list_review_reports") return [CLOSED_REVIEW];
        if (command === "read_review_report")
          return { review: CLOSED_REVIEW, report: { kind: "missing", expectedPath: "rapport.md" } };
        return null;
      });
      const store = createBoardStore("ws-close-poll", "C:\\projet", [groupNode("g-closed")]);
      const detach = attachReviewDiscovery(store);

      dismissReviewReports("ws-close-poll", [
        createReportCard(groupNode("g-closed"), CLOSED_REVIEW, { kind: "missing", expectedPath: "rapport.md" }),
      ]);
      await vi.advanceTimersByTimeAsync(2000);
      detach();

      expect(invoke).toHaveBeenCalledWith("list_review_reports", { workspaceId: "ws-close-poll" });
      expect(store.getState().nodes.some((n) => n.type === "pr-report")).toBe(false);
      expect(invoke).not.toHaveBeenCalledWith("read_review_report", expect.anything());
    });
  });
});
