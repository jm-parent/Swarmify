import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import "../../chat/commands";
import { forgetChat, setChatContext } from "../../chat/chatRegistry";
import type { ChatContext } from "../../chat/commands";
import { useWorkspaceStore } from "../../workspaces/workspaceStore";
import { createBoardStore } from "../boardStore";
import { ptyWrite, sessionForCard } from "../terminal/ptyBridge";
import type { BoardNode, ReviewData } from "../types";
import { startReviewDispatch } from "./reviewDispatch";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: vi.fn() }));
vi.mock("../terminal/ptyBridge", () => ({ ptyWrite: vi.fn(), sessionForCard: vi.fn() }));

const WS = "ws-dispatch";
const IMAGES_DIR = "C:\\data\\workspaces\\ws-dispatch\\images";
const ORCH_CARD = "orch";
const ORCH_SESSION = "orch#1";
const POLL_MS = 2000;

type Read = string | null | Error;
type ReviewerAction = { name: "add_reviewer"; args: Record<string, unknown> };

let nextId = 0;

function reviewFolder(reviewId: string) {
  return `C:\\data\\workspaces\\ws-dispatch\\reviews\\${reviewId}`;
}

function reviewer(name: string, cli = "copilot"): ReviewerAction {
  return { name: "add_reviewer", args: { reviewer: name, title: `Reviewer ${name}`, cli, brief: `briefs/${name}.md` } };
}

function planOf(...actions: ReviewerAction[]): string {
  return JSON.stringify({ version: 1, actions });
}

function reviewData(reviewId: string): ReviewData {
  return {
    reviewId,
    groupId: "group",
    prRef: { owner: "acme", repo: "app", number: 42 },
    state: "running",
    failedReviewers: [],
    dismissed: false,
    report: { kind: "missing", expectedPath: "report.md" },
  };
}

// Un board avec la review, son groupe et l'orchestrateur ; les reads de plan.json sont servis dans l'ordre.
function setup(
  reads: Read[] = [],
  extraNodes: (reviewId: string) => BoardNode[] = () => [],
  missingBriefs: string[] = [],
) {
  const reviewId = `rev-${++nextId}`;
  const store = createBoardStore(WS, "C:\\projet", [
    { id: "pr", type: "pr-report", position: { x: 0, y: 0 }, data: { title: "PR", review: reviewData(reviewId) } },
    { id: "group", type: "group", position: { x: 0, y: 0 }, data: { title: "Review", role: "reviewers" } },
    ...extraNodes(reviewId),
  ] as unknown as BoardNode[]);
  const ctx: ChatContext = {
    store,
    screenCenter: () => ({ x: 0, y: 0 }),
    fitView: vi.fn(),
    resetZoom: vi.fn(),
    reorganize: vi.fn(() => true),
    openImagePicker: vi.fn(),
    centerOn: vi.fn(),
    setZoom: vi.fn(),
  };
  setChatContext(WS, ctx);
  useWorkspaceStore.setState({ activeId: WS, open: { [WS]: { store, detach: () => {} } } });

  const queue = [...reads];
  vi.mocked(invoke).mockImplementation(async (command: string) => {
    switch (command) {
      case "images_dir":
        return IMAGES_DIR;
      case "read_review_plan": {
        const next = queue.shift() ?? null;
        if (next instanceof Error) throw next;
        return next;
      }
      case "review_files_exist":
        return missingBriefs;
      case "prepare_review_worktree":
        return "C:\\data\\workspaces\\ws-dispatch\\reviews\\rev\\worktree";
      default:
        return undefined;
    }
  });
  vi.mocked(sessionForCard).mockImplementation((cardId) => (cardId === ORCH_CARD ? ORCH_SESSION : undefined));
  return { reviewId, store };
}

function calls(command: string) {
  return vi.mocked(invoke).mock.calls.filter(([name]) => name === command);
}

function readCount() {
  return calls("read_review_plan").length;
}

function outcomes() {
  return calls("record_review_outcome").map(([, args]) => (args as { outcome: { state: string; errorReason?: string } }).outcome);
}

function sent(): string[] {
  return vi.mocked(ptyWrite).mock.calls.map(([, data]) => data as string);
}

function agentCards(store: ReturnType<typeof setup>["store"], reviewId: string) {
  return store
    .getState()
    .nodes.filter((n) => n.type === "agent" && n.data.reviewId === reviewId);
}

async function poll(ms = POLL_MS) {
  await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(invoke).mockReset();
  vi.mocked(ptyWrite).mockReset();
  vi.mocked(sessionForCard).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  useWorkspaceStore.setState({ activeId: null, open: {} });
  forgetChat(WS);
});

describe("startReviewDispatch : plan valide", () => {
  it("crée une carte par reviewer, rattachée au groupe, avec son brief", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite", "copilot"), reviewer("perf", "claude"))]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();

    const cards = agentCards(store, reviewId);
    expect(cards.map((c) => c.data.reviewer).sort()).toEqual(["perf", "securite"]);
    for (const card of cards) {
      const name = card.data.reviewer as string;
      expect(card.parentId).toBe("group");
      expect(card.data.startCommand).toContain(`${reviewFolder(reviewId)}\\briefs\\${name}.md`);
    }
    expect(cards.find((c) => c.data.reviewer === "perf")?.data.terminal?.preset).toBe("claude");
  });

  it("envoie la demande de plan à l'orchestrateur sur une ligne, avec le dossier de la review", async () => {
    const { reviewId } = setup();

    await startReviewDispatch(reviewId, ORCH_CARD);

    const [first] = sent();
    expect(vi.mocked(ptyWrite).mock.calls[0][0]).toBe(ORCH_SESSION);
    expect(first.endsWith("\r")).toBe(true);
    expect(first.slice(0, -1)).not.toMatch(/\r|\n/);
    expect(first).toContain(`Review ${reviewId}`);
    expect(first).toContain(reviewFolder(reviewId));
    expect(first).toContain("acme/app#42");
  });
});

describe("startReviewDispatch : plan refusé ou déjà dispatché", () => {
  it("un second plan après dispatch est ignoré : ni relu ni transformé en carte", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite")), planOf(reviewer("perf"))]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    await poll(POLL_MS * 5);

    expect(readCount()).toBe(1);
    expect(agentCards(store, reviewId).map((c) => c.data.reviewer)).toEqual(["securite"]);
  });

  it("un reviewer déjà présent sur le plateau fait refuser le plan sans créer de carte", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))], (id) => [
      {
        id: "old",
        type: "agent",
        position: { x: 0, y: 0 },
        data: { title: "Sécurité", status: "idle", collapsed: false, reviewId: id, reviewer: "securite" },
      } as unknown as BoardNode,
    ]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();

    expect(agentCards(store, reviewId).map((c) => c.id)).toEqual(["old"]);
    expect(outcomes()).toEqual([expect.objectContaining({ state: "error" })]);
    expect(sent().filter((line) => line.includes("Plan refusé"))).toHaveLength(1);
  });

  it("un plan refusé passe la review en erreur avec un errorReason « Plan refusé : »", async () => {
    const { reviewId } = setup([planOf(reviewer("securite", "shell"))]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();

    expect(outcomes()).toEqual([
      expect.objectContaining({ state: "error", errorReason: expect.stringMatching(/^Plan refusé :/) }),
    ]);
  });

  it("un brief absent fait refuser le plan sans créer de carte", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))], () => [], ["briefs/securite.md"]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();

    expect(outcomes()).toEqual([
      expect.objectContaining({
        state: "error",
        errorReason: expect.stringMatching(/^Plan refusé : brief absent .*briefs\/securite\.md/),
      }),
    ]);
    expect(agentCards(store, reviewId)).toHaveLength(0);
    expect(sent().filter((line) => line.includes("Plan refusé"))).toHaveLength(1);
  });

  it("le message de refus part une fois, sur une ligne sans caractère de contrôle", async () => {
    const { reviewId } = setup([planOf(reviewer("a\nb"))]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    await poll(POLL_MS * 3);

    const refusals = sent().filter((line) => line.includes("Plan refusé"));
    expect(refusals).toHaveLength(1);
    const [line] = refusals;
    expect(line.endsWith("\r")).toBe(true);
    expect(line.slice(0, -1)).not.toMatch(/\p{Cc}/u);
    expect(line).toContain(`Review ${reviewId} : Plan refusé : reviewer "a b"`);
    expect(readCount()).toBe(1);
  });
});

describe("startReviewDispatch : plan.json illisible", () => {
  it("cinq lectures invalides de suite passent la review en erreur et arrêtent le sondage", async () => {
    const { reviewId } = setup(Array(5).fill("pas du json"));

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll(POLL_MS * 5);
    await poll(POLL_MS * 3);

    expect(readCount()).toBe(5);
    expect(outcomes()).toEqual([
      expect.objectContaining({ state: "error", errorReason: expect.stringMatching(/^Plan refusé :/) }),
    ]);
  });

  it("aucun message de refus n'est envoyé à l'orchestrateur après cinq lectures invalides", async () => {
    const { reviewId } = setup(Array(5).fill("{ pas du json"));

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll(POLL_MS * 5);

    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain(`Review ${reviewId}`);
    expect(sent()[0]).not.toContain("Plan refusé");
  });

  it("quatre lectures invalides suivies d'une absence ne passent pas la review en erreur", async () => {
    const { reviewId } = setup(["pas du json", "pas du json", "pas du json", "pas du json", null]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll(POLL_MS * 5);

    expect(readCount()).toBe(5);
    expect(outcomes()).toEqual([]);
  });

  it("une erreur de lecture compte comme lecture invalide", async () => {
    const { reviewId } = setup(Array.from({ length: 5 }, () => new Error("disque indisponible")));

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll(POLL_MS * 5);

    expect(outcomes()).toEqual([expect.objectContaining({ state: "error" })]);
  });

  it("un fichier absent n'est pas compté comme lecture invalide", async () => {
    const { reviewId } = setup([]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll(POLL_MS * 8);

    expect(readCount()).toBe(8);
    expect(outcomes()).toEqual([]);
  });
});

describe("startReviewDispatch : phase en mémoire", () => {
  it("un second appel pour la même review ne relance ni le message 1 ni le sondage", async () => {
    const { reviewId } = setup([null]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();

    expect(sent()).toHaveLength(1);
    expect(readCount()).toBe(1);
  });
});

describe("startReviewDispatch : worktree", () => {
  it("un échec de préparation du worktree passe la review en erreur sans message ni sondage", async () => {
    const { reviewId } = setup([planOf(reviewer("securite"))]);
    const base = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "prepare_review_worktree") throw "gh: not found";
      return base?.(command, args);
    });

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll(POLL_MS * 3);

    expect(outcomes()).toEqual([
      expect.objectContaining({
        state: "error",
        errorReason: expect.stringMatching(/^Worktree de review non préparé : gh: not found$/),
      }),
    ]);
    expect(sent()).toEqual([]);
    expect(readCount()).toBe(0);
  });
});
