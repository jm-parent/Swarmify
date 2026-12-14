import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import "../../chat/commands";
import { forgetChat, setChatContext } from "../../chat/chatRegistry";
import type { ChatContext } from "../../chat/commands";
import { useWorkspaceStore } from "../../workspaces/workspaceStore";
import { AGENT_NAMES, makePersonId } from "../agentNames";
import { createBoardStore } from "../boardStore";
import { ptyWrite, sessionForCard } from "../terminal/ptyBridge";
import type { BoardNode, CardData, ReviewData } from "../types";
import { deriveEquipePR, startReviewDispatch } from "./reviewDispatch";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: vi.fn() }));
vi.mock("../terminal/ptyBridge", () => ({ ptyWrite: vi.fn(), sessionForCard: vi.fn() }));
vi.mock("../terminal/submit", async () => {
  const bridge = await import("../terminal/ptyBridge");
  return {
    ptySubmitConfirmed: (session: string, text: string) => bridge.ptyWrite(session, `${text}\r`),
    awaitPtyQuiet: async () => {},
    markPtyOutput: () => {},
  };
});

const WS = "ws-dispatch";
const IMAGES_DIR = "C:\\data\\workspaces\\ws-dispatch\\images";
const LONG_ROOT = "C:\\Users\\jeanmarie.parent\\AppData\\Local\\Swarmify\\workspaces\\ws-dispatch-chemin-tres-long-pour-le-test-du-rapport\\pr-review-orchestrator-feature-agents-009-dossier-de-test";
const ORCH_CARD = "orch";
const ORCH_SESSION = "orch#1";
const POLL_MS = 2000;
const RETRY_DELAY_MS = 5000;
const PLAN_GRACE_MS = 60_000;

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
      case "test_failures_block_verdict":
        return false;
      case "prepare_review_worktree":
        return "C:\\data\\workspaces\\ws-dispatch\\reviews\\rev\\worktree";
      case "clear_review_plan":
        return undefined;
      case "read_control_block_motif":
        return null;
      default:
        return undefined;
    }
  });
  vi.mocked(sessionForCard).mockImplementation((cardId) => (cardId === ORCH_CARD ? ORCH_SESSION : undefined));
  return { reviewId, store, ctx };
}

function calls(command: string) {
  return vi.mocked(invoke).mock.calls.filter(([name]) => name === command);
}

function readCount() {
  return calls("read_review_plan").length;
}

function verdictReads() {
  return calls("review_files_exist").filter(([, args]) => (args as { paths?: string[] }).paths?.[0] === "verdict-final.json");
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

function cardOf(store: ReturnType<typeof setup>["store"], reviewId: string, name: string): string {
  const card = agentCards(store, reviewId).find((c) => c.data.reviewer === name);
  if (!card) throw new Error(`carte ${name} introuvable`);
  return card.id;
}

// Marque les cartes de la review comme lancées maintenant : seuls les signaux postérieurs comptent.
function launchReviewers(store: ReturnType<typeof setup>["store"], reviewId: string) {
  const now = Date.now();
  for (const card of agentCards(store, reviewId)) store.getState().updateCard(card.id, { spawnedAt: now });
}

function setHook(store: ReturnType<typeof setup>["store"], cardId: string, state: "running" | "idle") {
  store.setState({ signals: { ...store.getState().signals, [cardId]: { state, at: Date.now() } } });
}

// Présence des findings/<reviewer>.md ; les autres chemins (briefs du plan) gardent le comportement par défaut.
function findingsPresent(present: string[]) {
  const base = vi.mocked(invoke).getMockImplementation();
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    const paths = (args as { paths?: string[] } | undefined)?.paths ?? [];
    if (command === "review_files_exist" && paths[0]?.startsWith("findings/")) {
      return paths.filter((p) => !present.includes(p));
    }
    return base?.(command, args);
  });
}

// Réponses successives de review_files_exist pour findings/ ; la dernière réponse se répète.
function findingsReplies(replies: Array<string[] | Error>) {
  const base = vi.mocked(invoke).getMockImplementation();
  const queue = [...replies];
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    const paths = (args as { paths?: string[] } | undefined)?.paths ?? [];
    if (command === "review_files_exist" && paths[0]?.startsWith("findings/")) {
      const next = queue.length > 1 ? queue.shift() : queue[0];
      if (next instanceof Error) throw next;
      return next;
    }
    return base?.(command, args);
  });
}

// Présence de commentaires.json : la revue ne se clôt que lorsque le fichier existe.
function commentsFileMissing(missing: boolean) {
  const base = vi.mocked(invoke).getMockImplementation();
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    const paths = (args as { paths?: string[] } | undefined)?.paths ?? [];
    if (command === "review_files_exist" && paths[0] === "commentaires.json") {
      return missing ? ["commentaires.json"] : [];
    }
    return base?.(command, args);
  });
}

// Présence de verdict-final.json : l'orchestrateur n'est libéré qu'à son existence ; une erreur simule un échec IPC.
function verdictFileMissing(missing: boolean | Error) {
  const base = vi.mocked(invoke).getMockImplementation();
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    const paths = (args as { paths?: string[] } | undefined)?.paths ?? [];
    if (command === "review_files_exist" && paths[0] === "verdict-final.json") {
      if (missing instanceof Error) throw missing;
      return missing ? ["verdict-final.json"] : [];
    }
    return base?.(command, args);
  });
}

// Résultat de test_failures_block_verdict : true bloque le verdict, une erreur IPC aussi.
function testFailuresBlock(result: boolean | Error) {
  const base = vi.mocked(invoke).getMockImplementation();
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "test_failures_block_verdict") {
      if (result instanceof Error) throw result;
      return result;
    }
    return base?.(command, args);
  });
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
    const { reviewId, store } = setup([planOf(reviewer("securite"), reviewer("perf"))]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();

    const cards = agentCards(store, reviewId);
    expect(cards.map((c) => c.data.reviewer).sort()).toEqual(["perf", "securite"]);
    for (const card of cards) {
      const name = card.data.reviewer as string;
      expect(card.parentId).toBe("group");
      expect(card.data.startCommand).toContain(`${reviewFolder(reviewId)}\\briefs\\${name}.md`);
      expect(card.data.startCommand).toContain(`${reviewFolder(reviewId)}\\findings\\${name}.md`);
    }
    expect(cards.find((c) => c.data.reviewer === "perf")?.data.terminal?.preset).toBe("copilot");
    expect(cards.find((c) => c.data.reviewer === "securite")?.data.reviewFolder).toBe(reviewFolder(reviewId));
  });

  it("sans équipe, crée l'équipe au premier recrutement, y range les reviewers et la rattache à la revue", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    store.setState({
      nodes: store
        .getState()
        .nodes.filter((n) => n.id !== "group")
        .map((n) => (n.type === "pr-report" ? { ...n, data: { ...n.data, review: { ...n.data.review, groupId: null } } } : n)) as BoardNode[],
    });

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();

    const groups = store.getState().nodes.filter((n) => n.type === "group");
    expect(groups).toHaveLength(1);
    expect(groups[0].data.group?.role).toBe("reviewers");
    expect(agentCards(store, reviewId).map((c) => c.parentId)).toEqual([groups[0].id]);
    const attach = calls("set_review_group");
    expect(attach.map(([, args]) => args)).toEqual([{ workspaceId: WS, reviewId, groupId: groups[0].id }]);
    const report = store.getState().nodes.find((n) => n.type === "pr-report");
    expect(report?.data.review?.groupId).toBe(groups[0].id);
  });

  it("attache du groupe en échec après un lot réussi : les reviewers restent suivis et le dispatch continue", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    store.setState({
      nodes: store
        .getState()
        .nodes.filter((n) => n.id !== "group")
        .map((n) => (n.type === "pr-report" ? { ...n, data: { ...n.data, review: { ...n.data.review, groupId: null } } } : n)) as BoardNode[],
    });
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (...params) => {
      if (params[0] === "set_review_group") throw new Error("disque plein");
      return base(...params);
    });

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    await poll(RETRY_DELAY_MS * 3);

    expect(agentCards(store, reviewId)).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Groupe de review non rattaché"));
    expect(sent().join("")).not.toContain("Plan refusé");
    expect(outcomes()).toEqual([]);
    warn.mockRestore();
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

  it("la demande de plan indique le fichier de statut de l'orchestrateur (personId)", async () => {
    const orchestrator = (reviewId: string) =>
      [
        {
          id: ORCH_CARD,
          type: "agent",
          position: { x: 0, y: 0 },
          data: { title: "Orchestrateur", personId: "orchestrateur", orchestrator: { reviewId, reviewFolder: reviewFolder(reviewId), assignedAt: 0 } },
        },
      ] as unknown as BoardNode[];
    const { reviewId } = setup([], orchestrator);

    await startReviewDispatch(reviewId, ORCH_CARD);

    expect(sent()[0]).toContain(`${reviewFolder(reviewId)}\\status\\orchestrateur.md`);
  });

  it("la demande de plan donne tout le pool de prénoms et la règle de personId", async () => {
    const { reviewId } = setup();

    await startReviewDispatch(reviewId, ORCH_CARD);

    const [first] = sent();
    for (const name of AGENT_NAMES) expect(first).toContain(name);
    expect(first).toContain('"Théo" donne "theo"');
  });

  it("la demande de plan propose les relecteurs libres de l'équipe, et seulement eux", async () => {
    const free = (id: string, personId: string, title: string, extra: Partial<BoardNode["data"]> = {}) =>
      ({
        id,
        type: "agent",
        parentId: "group",
        position: { x: 0, y: 0 },
        data: { title, displayName: title, personId, reviewer: personId, assignment: "libre", status: "idle", collapsed: false, ...extra },
      }) as unknown as BoardNode;
    const { reviewId } = setup([], () => [
      free("libre-equipe", "securite", "Sécurité"),
      free("occupe", "occupe", "Occupé", { assignment: "en mission" }),
      { ...free("autre-equipe", "autre", "Autre"), parentId: undefined } as unknown as BoardNode,
    ]);

    await startReviewDispatch(reviewId, ORCH_CARD);

    const [first] = sent();
    expect(first).toContain('« Sécurité » (personId « securite »)');
    expect(first).not.toContain("« Autre »");
    expect(first).not.toContain("« Occupé »");
    expect(first).toContain("Réaffecte-les d'abord");
  });

  it("une revue de contrôle propose aussi les relecteurs libres de l'équipe avant d'en recruter", async () => {
    const { reviewId } = setup([], () => [
      {
        id: "libre-equipe",
        type: "agent",
        parentId: "group",
        position: { x: 0, y: 0 },
        data: { title: "Sécurité", displayName: "Sécurité", personId: "securite", reviewer: "securite", assignment: "libre", status: "idle", collapsed: false },
      } as unknown as BoardNode,
    ]);

    await startReviewDispatch(reviewId, ORCH_CARD, {
      workspaceId: WS,
      worktree: "C:\\wt\\correction",
      branch: "swarmify/correction-c1",
      headSha: "abc1234def",
      retryDelayMs: RETRY_DELAY_MS,
      reviewId: `${reviewId}-control-1`,
    });

    const plan = sent().find((line) => line.includes("Réaffecte-les d'abord"));
    expect(plan).toContain('« Sécurité » (personId « securite »)');
  });

  it("la demande de plan ne propose pas le prénom d'une carte dev libre du board", async () => {
    const dev = {
      id: "dev-libre",
      type: "agent",
      position: { x: 0, y: 0 },
      data: { title: "Hugo", displayName: "Hugo", personId: makePersonId("Hugo"), assignment: "libre", status: "idle", collapsed: false },
    } as unknown as BoardNode;
    const { reviewId } = setup([], () => [dev]);

    await startReviewDispatch(reviewId, ORCH_CARD);

    expect(sent()[0]).not.toContain("Hugo");
  });

  it("un relecteur libre qui part en mission pendant l'attente de l'orchestrateur n'est pas proposé", async () => {
    const { reviewId, store } = setup([], () => [
      {
        id: "libre-equipe",
        type: "agent",
        parentId: "group",
        position: { x: 0, y: 0 },
        data: { title: "Sécurité", displayName: "Sécurité", personId: "securite", reviewer: "securite", assignment: "libre", status: "idle", collapsed: false },
      } as unknown as BoardNode,
    ]);
    // Pas encore de session pour l'orchestrateur : la demande attend. Pendant l'attente, le relecteur est réaffecté.
    let waiting = true;
    vi.mocked(sessionForCard).mockImplementation((cardId) => {
      if (cardId !== ORCH_CARD) return undefined;
      if (!waiting) return ORCH_SESSION;
      waiting = false;
      store.getState().updateCard("libre-equipe", { assignment: "en mission" });
      return undefined;
    });

    const run = startReviewDispatch(reviewId, ORCH_CARD);
    await vi.advanceTimersByTimeAsync(1000);
    await run;

    const [first] = sent();
    expect(first).toBeDefined();
    expect(first).not.toContain("« Sécurité »");
  });

  it("enregistre la liste des reviewers validés avant de créer les cartes", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"), reviewer("perf"))]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();

    const [[, args]] = calls("record_review_reviewers");
    expect(args).toEqual({ workspaceId: "ws-dispatch", reviewId, reviewers: ["securite", "perf"] });
    expect(agentCards(store, reviewId)).toHaveLength(2);
  });

  it("un échec d'enregistrement des reviewers passe la review en erreur sans carte", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "record_review_reviewers") throw new Error("disque plein");
      return base(command, args);
    });

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();

    expect(outcomes()).toEqual([
      expect.objectContaining({ state: "error", errorReason: expect.stringContaining("disque plein") }),
    ]);
    expect(agentCards(store, reviewId)).toHaveLength(0);
  });
});

describe("startReviewDispatch : relance du plan", () => {
  const busyElsewhere = (): BoardNode[] => [
    {
      id: "ailleurs",
      type: "agent",
      position: { x: 0, y: 0 },
      data: { title: "Sécurité", personId: "securite", reviewer: "securite", reviewId: "autre-revue", assignment: "en mission", status: "running", collapsed: false },
    } as unknown as BoardNode,
  ];

  it("un reviewer pris entre-temps relance le plan une fois, et le second plan aboutit", async () => {
    const { reviewId, store, ctx } = setup([planOf(reviewer("securite")), planOf(reviewer("perf"))], busyElsewhere);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    await poll();

    expect(calls("clear_review_plan")).toEqual([["clear_review_plan", { workspaceId: WS, reviewId }]]);
    expect(sent().filter((line) => line.includes("Relance du plan"))).toHaveLength(1);
    expect(agentCards(store, reviewId).map((c) => c.data.reviewer)).toEqual(["perf"]);
    expect(ctx.reorganize).toHaveBeenCalledTimes(1);
    expect(outcomes()).toEqual([]);
  });

  it("un reviewer encore pris après la relance fait échouer la review, sans troisième demande de plan", async () => {
    const { reviewId } = setup([planOf(reviewer("securite")), planOf(reviewer("securite"))], busyElsewhere);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    await poll();
    await poll(POLL_MS * 5);

    expect(outcomes()).toEqual([
      expect.objectContaining({
        state: "error",
        errorReason: "Plan refusé : reviewer déjà en mission sur une autre review, relance épuisée.",
      }),
    ]);
    expect(readCount()).toBe(2);
    expect(sent().filter((line) => line.includes("Tu es l'orchestrateur"))).toHaveLength(2);
    expect(sent().filter((line) => line.includes("relance épuisée"))).toHaveLength(1);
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

  it("un plan refusé arrête le suivi de statut de l'orchestrateur", async () => {
    const { reviewId } = setup([planOf(reviewer("securite", "shell"))], (id) => [
      {
        id: ORCH_CARD,
        type: "agent",
        position: { x: 0, y: 0 },
        data: { title: "Orchestrateur", status: "idle", orchestrator: { reviewId: id, reviewFolder: reviewFolder(id), assignedAt: 0 } },
      } as unknown as BoardNode,
    ]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    vi.mocked(invoke).mockClear();
    await poll(POLL_MS * 3);

    expect(calls("read_agent_log")).toHaveLength(0);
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

  it("un échec d'add_reviewer en cours de lot retire les cartes déjà créées par ce lot", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"), reviewer("perf"))]);
    const addToGroup = store.getState().addAgentToGroup;
    let attempts = 0;
    store.setState({
      addAgentToGroup: (agentId, groupId) => {
        if (++attempts === 2) throw new Error("groupe verrouillé");
        addToGroup(agentId, groupId);
      },
    });

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();

    expect(store.getState().nodes.filter((n) => n.type === "agent")).toHaveLength(0);
    expect(outcomes()).toEqual([
      expect.objectContaining({ state: "error", errorReason: "Plan refusé : groupe verrouillé" }),
    ]);
  });

  it("un échec de lot remet un relecteur réaffecté libre, avec son état d'avant", async () => {
    const free = {
      id: "a1",
      type: "agent",
      position: { x: 0, y: 0 },
      parentId: "group",
      data: {
        title: "Sec",
        displayName: "Sec",
        personId: "sec",
        reviewer: "sec",
        reviewId: "r0",
        assignment: "libre",
        startCommand: "ancienne mission",
        status: "idle",
        collapsed: false,
        terminal: { shell: "powershell", preset: "copilot", cwd: "", sessionId: "sess-sec" },
      },
    } as unknown as BoardNode;
    const { reviewId, store } = setup([planOf(reviewer("sec"), reviewer("perf"))], () => [free]);
    store.setState({ addAgentToGroup: () => { throw new Error("groupe verrouillé"); } });

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();

    const card = store.getState().nodes.find((n) => n.id === "a1");
    expect(card?.data).toMatchObject({ assignment: "libre", reviewId: "r0", startCommand: "ancienne mission", terminal: { sessionId: "sess-sec" } });
    expect(card?.data.pendingLaunch).toBeUndefined();
    expect(store.getState().nodes.filter((n) => n.type === "agent")).toHaveLength(1);
    expect(outcomes()).toEqual([expect.objectContaining({ state: "error", errorReason: "Plan refusé : groupe verrouillé" })]);
    await vi.waitFor(() =>
      expect(calls("append_agent_log").map(([, args]) => (args as { text: string }).text)).toContainEqual(expect.stringContaining("→ libre (échec du lot)")),
    );
  });

  it("un nettoyage qui échoue garde le motif du refus dans le message", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"), reviewer("perf"))]);
    const addToGroup = store.getState().addAgentToGroup;
    const removeCard = store.getState().removeCard;
    let attempts = 0;
    let removals = 0;
    store.setState({
      addAgentToGroup: (agentId, groupId) => {
        if (++attempts === 2) throw new Error("groupe verrouillé");
        addToGroup(agentId, groupId);
      },
      removeCard: (nodeId) => {
        if (++removals === 1) throw new Error("verrou");
        removeCard(nodeId);
      },
    });

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();

    expect(outcomes()).toEqual([
      expect.objectContaining({
        state: "error",
        errorReason: "Plan refusé : groupe verrouillé Nettoyage incomplet : verrou",
      }),
    ]);
    // La suppression de la première carte échoue ; la seconde doit tout de même être retirée.
    expect(agentCards(store, reviewId).map((c) => c.data.reviewer)).toEqual(["securite"]);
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

describe("startReviewDispatch : demande de plan non confirmée", () => {
  it("plan.json écrit pendant la période de grâce : la review continue sans erreur", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    vi.mocked(ptyWrite).mockImplementation(() => {
      throw new Error("pty fermé");
    });

    const started = startReviewDispatch(reviewId, ORCH_CARD);
    await poll(RETRY_DELAY_MS * 2);
    vi.mocked(ptyWrite).mockReset();
    await started;
    await poll();

    expect(agentCards(store, reviewId).map((c) => c.data.reviewer)).toEqual(["securite"]);
    expect(outcomes()).toEqual([]);
  });

  it("plan.json absent après la période de grâce : la review échoue", async () => {
    const { reviewId } = setup([], () => [], ["plan.json"]);
    vi.mocked(ptyWrite).mockImplementation(() => {
      throw new Error("pty fermé");
    });

    const started = startReviewDispatch(reviewId, ORCH_CARD);
    await poll(RETRY_DELAY_MS * 2 + PLAN_GRACE_MS + POLL_MS);
    vi.mocked(ptyWrite).mockReset();
    await started;

    expect(outcomes()).toEqual([
      expect.objectContaining({ state: "error", errorReason: "Demande de plan non envoyée : pty fermé" }),
    ]);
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
  it("un échec de préparation du worktree qui persiste après deux reprises passe la review en erreur sans message ni sondage", async () => {
    const { reviewId } = setup([planOf(reviewer("securite"))]);
    const base = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "prepare_review_worktree") throw "gh: not found";
      return base?.(command, args);
    });

    const started = startReviewDispatch(reviewId, ORCH_CARD);
    await poll(RETRY_DELAY_MS * 2);
    await started;
    await poll(POLL_MS * 3);

    expect(calls("prepare_review_worktree")).toHaveLength(3);
    expect(outcomes()).toEqual([
      expect.objectContaining({
        state: "error",
        errorReason: expect.stringMatching(/^Worktree de review non préparé : gh: not found$/),
      }),
    ]);
    expect(sent()).toEqual([]);
    expect(readCount()).toBe(0);
  });

  it("un échec ponctuel de préparation du worktree est repris après 5 s, puis la review démarre", async () => {
    const { reviewId } = setup([planOf(reviewer("securite"))]);
    const base = vi.mocked(invoke).getMockImplementation();
    let failures = 1;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "prepare_review_worktree" && failures-- > 0) throw "gh: timeout";
      return base?.(command, args);
    });

    const started = startReviewDispatch(reviewId, ORCH_CARD);
    await poll(RETRY_DELAY_MS);
    await started;

    expect(calls("prepare_review_worktree")).toHaveLength(2);
    expect(sent().some((line) => line.includes(`Review ${reviewId} : dossier`))).toBe(true);
    expect(outcomes()).toEqual([]);
  });
});

describe("startReviewDispatch : suivi des reviewers", () => {
  it("un reviewer idle sans findings passe la review en erreur, sans message sur le PTY", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent([]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    launchReviewers(store, reviewId);
    setHook(store, cardOf(store, reviewId, "securite"), "idle");
    await poll();

    expect(outcomes()).toEqual([
      expect.objectContaining({ state: "error", failedReviewers: [expect.objectContaining({ name: "securite" })] }),
    ]);
    expect(sent()).toHaveLength(1);
  });

  it("un reviewer encore en cours maintient le suivi : pas d'issue tant qu'il tourne", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent([]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    launchReviewers(store, reviewId);
    const cardId = cardOf(store, reviewId, "securite");
    setHook(store, cardId, "running");
    await poll(POLL_MS * 3);
    expect(outcomes()).toEqual([]);

    setHook(store, cardId, "idle");
    await poll();
    expect(outcomes()).toEqual([expect.objectContaining({ state: "error" })]);
  });

  it("deux reviewers : l'issue n'est enregistrée qu'une fois les deux réglés, avec le seul échec", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"), reviewer("perf"))]);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    launchReviewers(store, reviewId);
    const securite = cardOf(store, reviewId, "securite");
    setHook(store, securite, "running");
    setHook(store, cardOf(store, reviewId, "perf"), "idle");
    await poll();

    expect(outcomes()).toEqual([]);
    expect(agentCards(store, reviewId).find((c) => c.data.reviewer === "perf")?.data.status).toBe("error");

    setHook(store, securite, "idle");
    await poll();
    await poll();

    expect(outcomes().slice(-1)).toEqual([
      expect.objectContaining({ state: "done", failedReviewers: [expect.objectContaining({ name: "perf" })] }),
    ]);
  });

  it("un reviewer qui se termine sans erreur sans findings passe la review en erreur, même sans signal idle", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent([]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    launchReviewers(store, reviewId);
    const cardId = cardOf(store, reviewId, "securite");
    setHook(store, cardId, "running");
    store.getState().updateCard(cardId, { exitedAt: Date.now() });
    await poll();

    expect(outcomes()).toEqual([
      expect.objectContaining({ state: "error", failedReviewers: [expect.objectContaining({ name: "securite" })] }),
    ]);
  });

  it("un reviewer qui se termine sans erreur avec findings finit la review, même sans signal idle", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent(["findings/securite.md"]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    launchReviewers(store, reviewId);
    const cardId = cardOf(store, reviewId, "securite");
    setHook(store, cardId, "running");
    store.getState().updateCard(cardId, { exitedAt: Date.now() });
    await poll(POLL_MS * 3);

    expect(outcomes().slice(-1)).toEqual([expect.objectContaining({ state: "running" })]);
  });

  it("un reviewer en erreur sans signal idle passe la review en erreur et arrête le sondage", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    launchReviewers(store, reviewId);
    store.getState().updateCard(cardOf(store, reviewId, "securite"), { status: "error" });
    const sentBefore = sent().length;
    await poll();

    expect(outcomes()).toEqual([
      expect.objectContaining({
        state: "error",
        failedReviewers: [expect.objectContaining({ name: "securite", reason: "processus du reviewer terminé en erreur" })],
      }),
    ]);
    const checksBefore = calls("review_files_exist").length;
    await poll(POLL_MS * 3);
    expect(outcomes()).toHaveLength(1);
    expect(sent()).toHaveLength(sentBefore);
    expect(calls("review_files_exist")).toHaveLength(checksBefore);
  });

  it("un échec IPC ponctuel de review_files_exist ne fait pas échouer le reviewer", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsReplies([new Error("ipc"), []]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    launchReviewers(store, reviewId);
    setHook(store, cardOf(store, reviewId, "securite"), "idle");
    await poll();
    expect(outcomes()).toEqual([]);

    await poll();
    expect(outcomes()).toEqual([expect.objectContaining({ state: "running" })]);
    expect(calls("review_files_exist")).toHaveLength(3);
    await poll(POLL_MS * 3);
    expect(calls("review_files_exist")).toHaveLength(3);
  });

  it("trois échecs IPC de suite passent le reviewer, donc la review, en erreur", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsReplies([new Error("ipc"), new Error("ipc"), new Error("ipc")]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    launchReviewers(store, reviewId);
    setHook(store, cardOf(store, reviewId, "securite"), "idle");
    await poll(POLL_MS * 2);
    expect(outcomes()).toEqual([]);

    await poll();
    expect(outcomes()).toEqual([
      expect.objectContaining({
        state: "error",
        failedReviewers: [
          expect.objectContaining({
            name: "securite",
            reason: "vérification des findings impossible (appel IPC échoué)",
          }),
        ],
      }),
    ]);
    const securite = cardOf(store, reviewId, "securite");
    expect(store.getState().nodes.find((n) => n.id === securite)?.data.status).toBe("error");
  });
});

describe("startReviewDispatch : demande de rapport", () => {
  it("le message 2 garde le chemin complet et sa fin, même au-delà de 300 caractères", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent(["findings/securite.md"]);
    const base = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (command, args) =>
      command === "images_dir" ? `${LONG_ROOT}\\images` : base?.(command, args),
    );

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    launchReviewers(store, reviewId);
    setHook(store, cardOf(store, reviewId, "securite"), "idle");
    await poll();

    const report = sent()[1];
    expect(report).toContain(`${LONG_ROOT}\\reviews\\${reviewId}\\rapport.md`);
    expect(report).toMatch(/Ne réponds qu'une fois le fichier écrit\.\r?$/);
  });

  it("la demande de rapport exige une gravité par commentaire parmi les quatre valeurs", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent(["findings/securite.md"]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    launchReviewers(store, reviewId);
    setHook(store, cardOf(store, reviewId, "securite"), "idle");
    await poll();

    expect(sent()[1]).toContain('"severity":"<bloquant|majeur|mineur|information>"');
  });

  it("la demande de rapport dit d'écrire verdict-final.json seulement quand la PR est entièrement revue", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent(["findings/securite.md"]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    launchReviewers(store, reviewId);
    setHook(store, cardOf(store, reviewId, "securite"), "idle");
    await poll();

    const report = sent()[1];
    expect(report).toContain(`${reviewId}\\verdict-final.json`);
    expect(report).toContain('{"decision":"pr_complete","date":"<horodatage ISO 8601>"}');
    expect(report).toContain("Sinon, n'écris pas ce fichier");
  });

  it("ne envoie pas le message 2 quand la review a été close pendant le tour des reviewers", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent(["findings/securite.md"]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    store.getState().updateCard("pr", { review: { ...reviewData(reviewId), state: "error", errorReason: "annulée par l'utilisateur" } });
    launchReviewers(store, reviewId);
    setHook(store, cardOf(store, reviewId, "securite"), "idle");
    await poll(POLL_MS * 2);

    expect(sent()).toHaveLength(1);
  });
});

const VALID_REPORT = "# Revue\n## majeur\n- Chemin non validé\n";
const EMPTY_REPORT = "";

type ReportRead = Error | { report: { kind: "text"; raw: string }; dismissed?: boolean };

// Réponses successives de read_review_report ; la dernière se répète.
function reportReplies(reviewId: string, replies: ReportRead[]) {
  const base = vi.mocked(invoke).getMockImplementation();
  const queue = [...replies];
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "read_review_report") {
      const next = queue.length > 1 ? queue.shift() : queue[0];
      if (next instanceof Error) throw next;
      return { review: { reviewId, state: "running", dismissed: next?.dismissed ?? false }, report: next?.report };
    }
    return base?.(command, args);
  });
}

// Tous les reviewers passent idle avec leurs findings : le tour suivant envoie la demande de rapport.
async function finishReviewers(store: ReturnType<typeof setup>["store"], reviewId: string, names: string[]) {
  await poll();
  launchReviewers(store, reviewId);
  for (const name of names) setHook(store, cardOf(store, reviewId, name), "idle");
  await poll();
}

describe("startReviewDispatch : revue de contrôle (T029)", () => {
  const target = { workspaceId: WS, worktree: "C:\\wt\\correction", branch: "swarmify/correction-c1", headSha: "abc1234def", retryDelayMs: RETRY_DELAY_MS };

  it("le brief de contrôle nomme le commit à relire et le worktree, pas la branche principale", async () => {
    const { reviewId } = setup();

    await startReviewDispatch(reviewId, ORCH_CARD, { ...target, reviewId: `${reviewId}-control-1` });

    const line = sent().find((s) => s.includes("Revue de contrôle"));
    expect(line).toContain("abc1234def");
    expect(line).toContain(target.worktree);
    expect(line).toContain("Ne lis jamais la branche principale");
  });

  it.each([
    [0, "green"],
    [2, "red"],
  ])("une revue de contrôle avec %i commentaire(s) bloquant(s) rapporte %s à la correction", async (blocking, verdict) => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    const controlId = `${reviewId}-control-1`;
    findingsPresent(["findings/securite.md"]);
    reportReplies(controlId, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    const base = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (command, args) =>
      command === "read_review_blocking_count" ? blocking : base?.(command, args),
    );

    await startReviewDispatch(reviewId, ORCH_CARD, { ...target, reviewId: controlId });
    await finishReviewers(store, controlId, ["securite"]);
    await poll();

    expect(calls("create_review")[0][1]).toEqual(expect.objectContaining({ reviewId: controlId }));
    expect(calls("prepare_review_worktree")).toHaveLength(0);
    expect(calls("record_control_review_outcome")).toEqual([
      [
        "record_control_review_outcome",
        {
          workspaceId: WS,
          reviewId,
          outcome: { verdict, blockingFindings: blocking, reviewFolder: reviewFolder(controlId) },
        },
      ],
    ]);
    expect(calls("record_review_outcome").slice(-1)[0][1]).toEqual({
      workspaceId: WS,
      reviewId: controlId,
      outcome: { state: "done", failedReviewers: [] },
    });
  });

  it("la carte orchestrateur garde l'id de la revue source et porte la revue de contrôle (R5)", async () => {
    const orchestrator = (reviewId: string) =>
      [
        { id: ORCH_CARD, type: "agent", position: { x: 0, y: 0 }, data: { orchestrator: { reviewId, reviewFolder: reviewFolder(reviewId), assignedAt: 0 } } },
      ] as unknown as BoardNode[];
    const { reviewId, store } = setup([planOf(reviewer("securite"))], orchestrator);
    const controlId = `${reviewId}-control-1`;
    findingsPresent(["findings/securite.md"]);
    reportReplies(controlId, [{ report: { kind: "text", raw: EMPTY_REPORT } }]);

    const started = startReviewDispatch(reviewId, ORCH_CARD, { ...target, reviewId: controlId });
    started.catch(() => {});
    await vi.waitFor(() =>
      expect(store.getState().nodes.find((n) => n.id === ORCH_CARD)?.data.orchestrator?.controlReviewId).toBe(controlId),
    );
    store.getState().updateCard(ORCH_CARD, { spawnedAt: Date.now() });
    await poll();

    const card = store.getState().nodes.find((n) => n.id === ORCH_CARD)?.data.orchestrator;
    expect(card).toEqual(expect.objectContaining({ reviewId, controlReviewId: controlId }));
  });

  it("un échec de lecture du décompte signale le blocage sur la revue source (R3)", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    const controlId = `${reviewId}-control-1`;
    findingsPresent(["findings/securite.md"]);
    reportReplies(controlId, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    const base = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (command, args) =>
      command === "read_review_blocking_count" ? Promise.reject(new Error("décompte illisible")) : base?.(command, args),
    );

    await startReviewDispatch(reviewId, ORCH_CARD, { ...target, reviewId: controlId });
    await finishReviewers(store, controlId, ["securite"]);
    await vi.waitFor(() => expect(calls("report_control_review_failure")).toHaveLength(1), { timeout: 15000 });

    expect(calls("report_control_review_failure")[0][1]).toEqual({
      workspaceId: WS,
      reviewId,
      motif: expect.stringContaining("décompte illisible"),
    });
  }, 20000);

  it("un blocage écrit par le reviewer de contrôle passe la revue en bloquée, sans issue d'aucun verdict", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    const controlId = `${reviewId}-control-1`;
    findingsPresent(["findings/securite.md"]);
    reportReplies(controlId, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    const base = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (command, args) =>
      command === "read_control_block_motif"
        ? { motif: "worktree illisible", occurrence: "2026-12-11T10:42:00Z" }
        : base?.(command, args),
    );

    await startReviewDispatch(reviewId, ORCH_CARD, { ...target, reviewId: controlId });
    await finishReviewers(store, controlId, ["securite"]);
    await vi.waitFor(() => expect(calls("report_control_review_failure")).toHaveLength(1), { timeout: 15000 });

    expect(calls("report_control_review_failure")[0][1]).toEqual(
      expect.objectContaining({
        motif: expect.stringContaining("worktree illisible"),
        occurrence: "2026-12-11T10:42:00Z",
      }),
    );
    expect(calls("record_control_review_outcome")).toHaveLength(0);
  }, 20000);

  it("un résultat déjà enregistré avec le même verdict n'est pas un échec (R7)", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    const controlId = `${reviewId}-control-1`;
    findingsPresent(["findings/securite.md"]);
    reportReplies(controlId, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    const base = vi.mocked(invoke).getMockImplementation();
    const recorded = {
      controlReview: { status: "done", outcome: { verdict: "green", blockingFindings: 0, reviewFolder: reviewFolder(controlId) } },
    };
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "read_review_blocking_count") return 0;
      if (command === "record_control_review_outcome") throw new Error("Aucune revue de contrôle en attente");
      if (command === "read_correction") return recorded;
      return base?.(command, args);
    });

    await startReviewDispatch(reviewId, ORCH_CARD, { ...target, reviewId: controlId });
    await finishReviewers(store, controlId, ["securite"]);
    await vi.waitFor(() => expect(outcomes().slice(-1)).toEqual([{ state: "done", failedReviewers: [] }]), { timeout: 15000 });

    expect(calls("report_control_review_failure")).toHaveLength(0);
  }, 20000);

  it("le cycle de contrôle suivant lance sa propre revue au lieu d'être écarté (fix1)", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite")), planOf(reviewer("securite"))]);
    findingsPresent(["findings/securite.md"]);
    const first = `${reviewId}-control-1`;
    const second = `${reviewId}-control-2`;
    reportReplies(first, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    reportReplies(second, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    const base = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (command, args) =>
      command === "read_review_blocking_count" ? 2 : base?.(command, args),
    );

    await startReviewDispatch(reviewId, ORCH_CARD, { ...target, reviewId: first });
    await finishReviewers(store, first, ["securite"]);
    await poll();
    await startReviewDispatch(reviewId, ORCH_CARD, { ...target, reviewId: second });
    await finishReviewers(store, second, ["securite"]);
    await poll();

    const created = calls("create_review").map(([, args]) => (args as { reviewId: string }).reviewId);
    expect(created).toEqual([first, second]);
    expect(calls("record_control_review_outcome")).toHaveLength(2);
  });

  it("une revue de contrôle publie ses commentaires, attendus, avant d'enregistrer l'issue (FR-013)", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    const controlId = `${reviewId}-control-1`;
    findingsPresent(["findings/securite.md"]);
    reportReplies(controlId, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    const base = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (command, args) =>
      command === "read_review_blocking_count" ? 0 : base?.(command, args),
    );

    await startReviewDispatch(reviewId, ORCH_CARD, { ...target, reviewId: controlId });
    await finishReviewers(store, controlId, ["securite"]);
    await poll();

    expect(calls("publish_review_comments_now")).toEqual([
      ["publish_review_comments_now", { workspaceId: WS, reviewId: controlId, knownReviewers: ["securite"] }],
    ]);
    const order = vi.mocked(invoke).mock.calls.map(([name]) => name);
    expect(order.indexOf("publish_review_comments_now")).toBeGreaterThan(-1);
    expect(order.indexOf("publish_review_comments_now")).toBeLessThan(order.indexOf("record_control_review_outcome"));
  });

  it("un reviewer en échec pendant une revue de contrôle n'empêche pas la fin : la revue passe en done avec l'échec", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"), reviewer("perf"))]);
    const controlId = `${reviewId}-control-1`;
    findingsPresent(["findings/perf.md"]);
    reportReplies(controlId, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    const base = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (command, args) =>
      command === "read_review_blocking_count" ? 0 : base?.(command, args),
    );

    await startReviewDispatch(reviewId, ORCH_CARD, { ...target, reviewId: controlId });
    await finishReviewers(store, controlId, ["securite", "perf"]);
    await poll(POLL_MS * 3);

    expect(outcomes().slice(-1)).toEqual([
      expect.objectContaining({ state: "done", failedReviewers: [expect.objectContaining({ name: "securite" })] }),
    ]);
  });
});

describe("startReviewDispatch : rapport et fin de review (US4)", () => {
  it("un rapport vide laisse la review en running et continue de le sonder", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: EMPTY_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll(POLL_MS * 3);

    expect(calls("read_review_report")).toHaveLength(3);
    expect(outcomes()).toEqual([expect.objectContaining({ state: "running" })]);
  });

  it("un rapport valide passe la review en done, sans renvoyer les fichiers modifiés", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll();

    expect(outcomes()).toEqual([expect.objectContaining({ state: "running" }), { state: "done", failedReviewers: [] }]);
    const [, doneArgs] = calls("record_review_outcome").slice(-1)[0];
    expect(doneArgs).toEqual({ workspaceId: WS, reviewId, outcome: { state: "done", failedReviewers: [] } });
  });

  it("un rapport valide sans commentaires.json reste running tant que le fichier est absent", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    commentsFileMissing(true);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll(POLL_MS * 3);

    expect(outcomes()).toEqual([expect.objectContaining({ state: "running" })]);

    commentsFileMissing(false);
    await poll(POLL_MS * 2);

    expect(outcomes().slice(-1)).toEqual([{ state: "done", failedReviewers: [] }]);
  });

  it("un commentaires.json toujours absent passe la review en error avec la raison (pas de blocage)", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    commentsFileMissing(true);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll(POLL_MS * 40);

    expect(outcomes().slice(-1)).toEqual([
      expect.objectContaining({ state: "error", errorReason: expect.stringContaining("commentaires.json") }),
    ]);
    expect(outcomes().some((o) => o.state === "done")).toBe(false);
  });

  it("une review fermée (dismissed) reste enregistrée en done", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT }, dismissed: true }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll();

    expect(outcomes().slice(-1)).toEqual([{ state: "done", failedReviewers: [] }]);
  });

  it("un reviewer en échec n'arrête pas la revue : le rapport est demandé et la review passe en done avec l'échec", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"), reviewer("perf"))]);
    findingsPresent(["findings/perf.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite", "perf"]);
    await poll(POLL_MS * 3);

    expect(outcomes().slice(-1)).toEqual([
      expect.objectContaining({ state: "done", failedReviewers: [expect.objectContaining({ name: "securite" })] }),
    ]);
    expect(calls("check_review_worktree")).toHaveLength(1);
    expect(sent().filter((line) => line.includes("rapport.md"))).toHaveLength(1);
  });

  it("l'orchestrateur passe en running dès que son prompt est confirmé par la session", async () => {
    const orchestrator = (reviewId: string) =>
      [
        { id: ORCH_CARD, type: "agent", position: { x: 0, y: 0 }, data: { title: "Orchestrateur", status: "idle", orchestrator: { reviewId, reviewFolder: reviewFolder(reviewId), assignedAt: 0 } } },
      ] as unknown as BoardNode[];
    const { reviewId, store } = setup([], orchestrator);

    await startReviewDispatch(reviewId, ORCH_CARD);

    expect(sent().some((line) => line.includes("plan.json"))).toBe(true);
    expect(store.getState().nodes.find((n) => n.id === ORCH_CARD)?.data.status).toBe("running");
  });

  it("quatre reviewers finis n'envoient qu'une seule demande de rapport (SC-006)", async () => {
    const names = ["securite", "perf", "qualite", "tests"];
    const { reviewId, store } = setup([planOf(...names.map((n) => reviewer(n)))]);
    findingsPresent(names.map((n) => `findings/${n}.md`));
    reportReplies(reviewId, [{ report: { kind: "text", raw: EMPTY_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, names);
    await poll(POLL_MS * 5);

    expect(calls("check_review_worktree")).toHaveLength(1);
    expect(sent().filter((line) => line.includes("rapport.md"))).toHaveLength(1);
    expect(outcomes().filter((o) => o.state === "running")).toHaveLength(1);
  });

  it("les cartes reviewers restent sur le plateau après done", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"), reviewer("perf"))]);
    findingsPresent(["findings/securite.md", "findings/perf.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite", "perf"]);
    await poll();

    expect(outcomes().slice(-1)).toEqual([{ state: "done", failedReviewers: [] }]);
    expect(agentCards(store, reviewId).map((c) => c.data.reviewer).sort()).toEqual(["perf", "securite"]);
  });

  it("les cartes reviewers restent sur le plateau après error", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"), reviewer("perf"))]);
    findingsPresent([]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite", "perf"]);

    expect(outcomes().slice(-1)).toEqual([expect.objectContaining({ state: "error" })]);
    expect(agentCards(store, reviewId).map((c) => c.data.reviewer).sort()).toEqual(["perf", "securite"]);
  });

  it("réorganise le board une fois les reviewers créés", async () => {
    const { reviewId, store, ctx } = setup([planOf(reviewer("securite"), reviewer("perf"))]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite", "perf"]);

    expect(ctx.reorganize).toHaveBeenCalledOnce();
  });
});

describe("startReviewDispatch : libération des cartes", () => {
  const libreLogs = () =>
    calls("append_agent_log")
      .map(([, args]) => (args as { text: string }).text)
      .filter((text) => text.includes("→ libre"));

  const orchestratorNode = (owner: string): BoardNode =>
    ({
      id: ORCH_CARD,
      type: "agent",
      position: { x: 0, y: 0 },
      data: {
        title: "Orchestrateur",
        personId: "orchestrateur",
        assignment: "en mission",
        orchestrator: { reviewId: owner, reviewFolder: reviewFolder(owner), assignedAt: 0 },
      },
    }) as unknown as BoardNode;

  it("un reviewer est libéré à la remise de son avis, une seule fois", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: EMPTY_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll(POLL_MS * 3);

    expect(agentCards(store, reviewId)[0].data.assignment).toBe("libre");
    expect(libreLogs()).toEqual([expect.stringContaining("(finding remis)")]);
  });

  it("un reviewer en erreur est libéré une seule fois, sans nouvelle libération aux sondages suivants", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await poll();
    launchReviewers(store, reviewId);
    store.getState().updateCard(cardOf(store, reviewId, "securite"), { status: "error" });
    await poll(POLL_MS * 3);

    expect(agentCards(store, reviewId)[0].data.assignment).toBe("libre");
    expect(libreLogs()).toEqual([expect.stringContaining("(erreur)")]);
  });

  it("l'orchestrateur de la revue est libéré à son verdict final", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))], (id) => [orchestratorNode(id)]);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll();

    expect(outcomes().slice(-1)).toEqual([{ state: "done", failedReviewers: [] }]);
    expect(store.getState().nodes.find((n) => n.id === ORCH_CARD)?.data.assignment).toBe("libre");
  });

  it("fin de revue sans verdict-final.json : l'orchestrateur reste en mission", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))], (id) => [orchestratorNode(id)]);
    verdictFileMissing(true);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll();

    expect(outcomes().slice(-1)).toEqual([{ state: "done", failedReviewers: [] }]);
    expect(store.getState().nodes.find((n) => n.id === ORCH_CARD)?.data.assignment).toBe("en mission");
  });

  it("fin de revue avec verdict-final.json présent : l'orchestrateur passe libre après vérification du fichier", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))], (id) => [orchestratorNode(id)]);
    verdictFileMissing(false);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll();

    expect(calls("review_files_exist").map(([, args]) => (args as { paths: string[] }).paths)).toContainEqual(["verdict-final.json"]);
    expect(store.getState().nodes.find((n) => n.id === ORCH_CARD)?.data.assignment).toBe("libre");
  });

  it("un test en échec bloque le verdict : l'orchestrateur reste en mission même avec verdict-final.json", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))], (id) => [orchestratorNode(id)]);
    verdictFileMissing(false);
    testFailuresBlock(true);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll();

    expect(calls("test_failures_block_verdict")).toHaveLength(1);
    expect(store.getState().nodes.find((n) => n.id === ORCH_CARD)?.data.assignment).toBe("en mission");
  });

  it("une erreur IPC de test_failures_block_verdict garde l'orchestrateur en mission", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))], (id) => [orchestratorNode(id)]);
    verdictFileMissing(false);
    testFailuresBlock(new Error("ipc"));
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll();

    expect(store.getState().nodes.find((n) => n.id === ORCH_CARD)?.data.assignment).toBe("en mission");
  });

  it("un orchestrateur réaffecté à une autre revue n'est pas libéré par la fin de celle-ci", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))], () => [orchestratorNode("autre-revue")]);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll();

    expect(outcomes().slice(-1)).toEqual([{ state: "done", failedReviewers: [] }]);
    expect(store.getState().nodes.find((n) => n.id === ORCH_CARD)?.data.assignment).toBe("en mission");
  });
});

describe("startReviewDispatch : panne de l'orchestrateur en plein cycle (T045)", () => {
  // Signaux d'erreur reçus par une revue donnée : le signal part sur la revue en cours.
  const outages = (reviewId: string) =>
    calls("record_review_outcome")
      .map(([, args]) => args as { reviewId: string; outcome: { state: string } })
      .filter((call) => call.reviewId === reviewId && call.outcome.state === "error")
      .map((call) => call.outcome);
  const controlTarget = { workspaceId: WS, worktree: "C:\\wt\\correction", branch: "swarmify/correction-c1", headSha: "abc1234def", retryDelayMs: RETRY_DELAY_MS };

  const launchedOrchestrator = (owner: string, extra: Partial<CardData> = {}): BoardNode =>
    ({
      id: ORCH_CARD,
      type: "agent",
      position: { x: 0, y: 0 },
      data: {
        title: "Orchestrateur",
        personId: "orchestrateur",
        assignment: "en mission",
        spawnedAt: Date.now(),
        orchestrator: { reviewId: owner, reviewFolder: reviewFolder(owner), assignedAt: 0 },
        ...extra,
      },
    }) as unknown as BoardNode;

  it("panne confirmée sur deux relevés sans session ni verdict : un seul signal d'erreur", async () => {
    const { reviewId } = setup([planOf(reviewer("securite"))], (id) => [launchedOrchestrator(id)]);
    verdictFileMissing(true);

    await startReviewDispatch(reviewId, ORCH_CARD);
    vi.mocked(sessionForCard).mockImplementation(() => undefined);
    await poll();
    expect(outages(reviewId)).toHaveLength(0);
    await poll(POLL_MS * 4);

    expect(outages(reviewId)).toEqual([expect.objectContaining({ state: "error" })]);
  });

  it("pas de panne tant que la carte est en pendingLaunch ; signal une fois la carte relancée sans session", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))], (id) => [launchedOrchestrator(id, { pendingLaunch: true })]);
    verdictFileMissing(true);

    await startReviewDispatch(reviewId, ORCH_CARD);
    vi.mocked(sessionForCard).mockImplementation(() => undefined);
    await poll(POLL_MS * 3);
    expect(outages(reviewId)).toHaveLength(0);

    store.getState().updateCard(ORCH_CARD, { pendingLaunch: false });
    await poll(POLL_MS * 2);

    expect(outages(reviewId)).toEqual([expect.objectContaining({ state: "error" })]);
  });

  it("pas de panne si verdict-final.json existe, même sans session", async () => {
    const { reviewId } = setup([planOf(reviewer("securite"))], (id) => [launchedOrchestrator(id)]);
    verdictFileMissing(false);

    await startReviewDispatch(reviewId, ORCH_CARD);
    vi.mocked(sessionForCard).mockImplementation(() => undefined);
    await poll(POLL_MS * 3);

    expect(outages(reviewId)).toHaveLength(0);
  });

  it("verdict-final.json tardif : le sondage s'arrête et ne relit plus le verdict", async () => {
    const { reviewId } = setup([planOf(reviewer("securite"))], (id) => [launchedOrchestrator(id)]);
    verdictFileMissing(true);

    await startReviewDispatch(reviewId, ORCH_CARD);
    vi.mocked(sessionForCard).mockImplementation(() => undefined);
    await poll();
    expect(verdictReads()).toHaveLength(1);
    verdictFileMissing(false);
    await poll();
    const reads = verdictReads().length;
    await poll(POLL_MS * 5);

    expect(verdictReads()).toHaveLength(reads);
    expect(outages(reviewId)).toHaveLength(0);
  });

  it("une erreur IPC de verdict-final.json ne remet pas le décompte de panne à zéro", async () => {
    const { reviewId } = setup([planOf(reviewer("securite"))], (id) => [launchedOrchestrator(id)]);
    verdictFileMissing(true);

    await startReviewDispatch(reviewId, ORCH_CARD);
    vi.mocked(sessionForCard).mockImplementation(() => undefined);
    await poll();
    verdictFileMissing(new Error("IPC indisponible"));
    await poll();
    expect(outages(reviewId)).toHaveLength(0);
    verdictFileMissing(true);
    await poll();

    expect(outages(reviewId)).toEqual([expect.objectContaining({ state: "error" })]);
  });

  it("deux surveillances sur la même carte ne signalent qu'une seule panne", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))], (id) => [launchedOrchestrator(id)]);
    verdictFileMissing(true);
    const control = { ...controlTarget, reviewId: `${reviewId}-control-1` };

    await startReviewDispatch(reviewId, ORCH_CARD);
    await startReviewDispatch(reviewId, ORCH_CARD, control);
    store.getState().updateCard(ORCH_CARD, { pendingLaunch: false });
    vi.mocked(sessionForCard).mockImplementation(() => undefined);
    await poll(POLL_MS * 4);

    expect(outcomes().filter((outcome) => outcome.state === "error")).toHaveLength(1);
  });

  it("une revue terminée arrête la surveillance de l'orchestrateur", async () => {
    const { reviewId, store } = setup([planOf(reviewer("securite"))], (id) => [launchedOrchestrator(id)]);
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    verdictFileMissing(true);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll();
    expect(outcomes().slice(-1)).toEqual([{ state: "done", failedReviewers: [] }]);

    vi.mocked(sessionForCard).mockImplementation(() => undefined);
    await poll(POLL_MS * 4);

    expect(outages(reviewId)).toHaveLength(0);
  });

  // Revue source terminée, puis revue de contrôle en cours : l'orchestrateur est seul, sans session ni verdict.
  async function controlCycleAfterOutage() {
    const { reviewId, store } = setup([planOf(reviewer("securite")), planOf(reviewer("securite"))], (id) => [launchedOrchestrator(id)]);
    const controlId = `${reviewId}-control-1`;
    findingsPresent(["findings/securite.md"]);
    reportReplies(reviewId, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    verdictFileMissing(true);

    await startReviewDispatch(reviewId, ORCH_CARD);
    await finishReviewers(store, reviewId, ["securite"]);
    await poll();
    expect(outcomes().slice(-1)).toEqual([{ state: "done", failedReviewers: [] }]);

    const started = startReviewDispatch(reviewId, ORCH_CARD, { ...controlTarget, reviewId: controlId });
    started.catch(() => {});
    await vi.waitFor(() =>
      expect(store.getState().nodes.find((n) => n.id === ORCH_CARD)?.data.orchestrator?.controlReviewId).toBe(controlId),
    );
    // Relance de l'orchestrateur pour la revue de contrôle : session et terminal prêts.
    store.getState().updateCard(ORCH_CARD, { spawnedAt: Date.now(), pendingLaunch: false });
    await poll();
    vi.mocked(sessionForCard).mockImplementation(() => undefined);
    await poll(POLL_MS * 4);
    return { reviewId, controlId, store };
  }

  it("en cycle de contrôle, le signal part sur la revue en cours, pas sur la revue source terminée", async () => {
    const { reviewId, controlId } = await controlCycleAfterOutage();

    expect(outages(controlId)).toEqual([expect.objectContaining({ state: "error" })]);
    expect(outages(reviewId)).toHaveLength(0);
  });

  it("après le signal, la revue de contrôle est en erreur : elle ne se termine plus et ne re-signale pas", async () => {
    const { controlId, store } = await controlCycleAfterOutage();
    expect(outages(controlId)).toHaveLength(1);

    vi.mocked(sessionForCard).mockImplementation((cardId) => (cardId === ORCH_CARD ? ORCH_SESSION : undefined));
    reportReplies(controlId, [{ report: { kind: "text", raw: VALID_REPORT } }]);
    const base = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (command, args) => (command === "read_review_blocking_count" ? 0 : base?.(command, args)));
    await finishReviewers(store, controlId, ["securite"]);
    await poll(POLL_MS * 3);

    expect(outages(controlId)).toHaveLength(1);
    expect(calls("record_control_review_outcome")).toHaveLength(0);
  });
});

describe("deriveEquipePR", () => {
  const carte = (id: string, data: Partial<CardData> = {}) => ({
    id,
    data: { title: id, status: "idle", collapsed: false, ...data } as CardData,
  });
  const orchestrateur = (reviewId: string) => ({ orchestrator: { reviewId, reviewFolder: "dossier", assignedAt: 0 } });

  it("sépare un orchestrateur et ses recrues, et ignore les cartes d'une autre PR", () => {
    const cartes = [
      carte("orch", orchestrateur("pr-1")),
      carte("reviewer", { reviewId: "pr-1", reviewer: "securite" }),
      carte("testeur", { reviewId: "pr-1" }),
      carte("autre-pr", { reviewId: "pr-2", reviewer: "perf" }),
      carte("orch-autre", orchestrateur("pr-2")),
    ];

    const equipe = deriveEquipePR(cartes, "pr-1");

    expect(equipe.orchestrateur?.id).toBe("orch");
    expect(equipe.orchestrateurs.map((c) => c.id)).toEqual(["orch"]);
    expect(equipe.recrues.map((c) => c.id)).toEqual(["reviewer", "testeur"]);
  });

  it("une carte de dev (correction.reviewId) est une recrue", () => {
    const cartes = [carte("orch", orchestrateur("pr-1")), carte("dev", { correction: { reviewId: "pr-1", role: "dev" } })];

    expect(deriveEquipePR(cartes, "pr-1").recrues.map((c) => c.id)).toEqual(["dev"]);
  });

  it("un reviewer réaffecté à la revue de contrôle reste une recrue de la PR source (FR-007)", () => {
    const cartes = [
      carte("orch", orchestrateur("pr-1")),
      carte("reviewer", { reviewId: "pr-1-control-1", reviewer: "securite" }),
      carte("autre-pr", { reviewId: "pr-10-control-1", reviewer: "perf" }),
    ];

    expect(deriveEquipePR(cartes, "pr-1").recrues.map((c) => c.id)).toEqual(["reviewer"]);
  });

  it("deux orchestrateurs pour une même PR sont tous deux retournés, le premier étant l'orchestrateur", () => {
    const cartes = [carte("orch-1", orchestrateur("pr-1")), carte("reviewer", { reviewId: "pr-1" }), carte("orch-2", orchestrateur("pr-1"))];

    const equipe = deriveEquipePR(cartes, "pr-1");

    expect(equipe.orchestrateur?.id).toBe("orch-1");
    expect(equipe.orchestrateurs.map((c) => c.id)).toEqual(["orch-1", "orch-2"]);
    expect(equipe.recrues.map((c) => c.id)).toEqual(["reviewer"]);
  });
});

