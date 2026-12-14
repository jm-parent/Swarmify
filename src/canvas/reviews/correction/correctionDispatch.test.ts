import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../chat/commands";
import type { ChatContext } from "../../../chat/commands";
import { forgetChat, setChatContext } from "../../../chat/chatRegistry";
import { createBoardStore } from "../../boardStore";
import { reviveRetiredLog } from "../../agentLog";
import type { BoardNode } from "../../types";
import { startCorrectionDispatch } from "./correctionDispatch";
import { CORRECTION_DISPATCH_EVENT, type CorrectionRecord, type DispatchPlan } from "./types";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));

type Handler = (event: { payload: DispatchPlan }) => void;
let handler: Handler;

beforeAll(async () => {
  await startCorrectionDispatch();
  expect(listen).toHaveBeenCalledWith(CORRECTION_DISPATCH_EVENT, expect.any(Function));
  handler = vi.mocked(listen).mock.calls[0][1] as unknown as Handler;
});

const IMAGES_DIR = "C:\\Users\\dev\\AppData\\Roaming\\com.jm.swarmify\\workspaces\\ws-correction\\images";

// Répond à images_dir (dossier de la review, lu avant chaque dispatch) et aux commandes données ; les autres renvoient undefined.
function mockInvoke(answers: Record<string, unknown> = {}) {
  vi.mocked(invoke).mockImplementation(async (command) => (command === "images_dir" ? IMAGES_DIR : answers[command]));
}

beforeEach(() => {
  vi.mocked(invoke).mockClear();
  mockInvoke();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  forgetChat("ws-correction");
});

function reviewPlan(workspaceId: string, reviewId: string, ...agents: DispatchPlan["agents"]): DispatchPlan {
  return { kind: "review", workspaceId, reviewId, agents, worktree: null };
}

function plan(...agents: DispatchPlan["agents"]): DispatchPlan {
  return reviewPlan("ws-correction", "rev-1", ...agents);
}

function reports() {
  return vi.mocked(invoke).mock.calls.filter(([command]) => command === "report_correction_dispatch");
}

function context(nodes: BoardNode[] = []): ChatContext {
  // Les personnes seedées sont (re)créées : leur journal est à nouveau actif, comme après createCard.
  for (const node of nodes) {
    const personId = (node.data as { personId?: string }).personId;
    if (personId) reviveRetiredLog("ws-correction", personId);
  }
  const store = createBoardStore("ws-correction", "C:\\projet", nodes);
  return {
    store,
    screenCenter: () => ({ x: 0, y: 0 }),
    fitView: vi.fn(),
    resetZoom: vi.fn(),
    centerOn: vi.fn(),
    setZoom: vi.fn(),
    reorganize: vi.fn(() => true),
    openImagePicker: vi.fn(),
  };
}

const ORCH = { role: "orchestrateur" as const, name: "orchestrateur", brief: "C:\\rev\\briefs\\orchestrateur.md" };
const ARCHI = { role: "architecte" as const, name: "architecte", brief: "C:\\rev\\briefs\\architecte.md" };
const DEV = (n: number) => ({ role: "dev" as const, name: `dev-${n}`, brief: `C:\\rev\\briefs\\dev-${n}.md` });

function agentCards(ctx: ChatContext) {
  return ctx.store.getState().nodes.filter((node) => node.type === "agent");
}

// Cerveau d'une PR : carte copilot hors groupe, rattachée à sa revue source. Le nœud de revue porte le prRef qui relie la revue à la PR.
function cerveau(options: { reviewId?: string; personId?: string; assignment?: "libre" | "en mission"; prNumber?: number; reviewState?: "running" | "done" } = {}): BoardNode[] {
  const { reviewId = "rev-1", personId = "lea", assignment = "libre", prNumber = 7, reviewState = "done" } = options;
  return [
    {
      id: `rapport-${reviewId}`,
      type: "pr-report",
      position: { x: 0, y: 0 },
      data: { review: { reviewId, groupId: null, prRef: { owner: "acme", repo: "app", number: prNumber }, state: reviewState } },
    } as unknown as BoardNode,
    {
      id: `cerveau-${personId}`,
      type: "agent",
      position: { x: 0, y: 0 },
      data: {
        title: personId,
        displayName: personId,
        personId,
        status: "idle",
        collapsed: false,
        assignment,
        startCommand: "ancienne mission",
        orchestrator: { reviewId, reviewFolder: `C:\\projet\\reviews\\${reviewId}`, assignedAt: 1 },
        terminal: { shell: "powershell", preset: "copilot", cwd: "", sessionId: `session-${personId}` },
      },
    } as unknown as BoardNode,
  ];
}

// Seules les tâches et leur agent comptent pour le dispatch dev ; le reste du record n'est pas lu ici.
function devRecord(): CorrectionRecord {
  const task = (n: number) => ({ id: `tache-c${n}`, constatIds: [`c${n}`], agent: `dev-${n}`, state: "en attente" as const });
  return { tasks: [task(1), task(2), task(3)] } as unknown as CorrectionRecord;
}

// Dev libre de la PR, membre de l'équipe Dev (groupe g1) : une correction précédente l'a laissé libre.
function devLibre(personId: string): BoardNode[] {
  return [
    { id: "g1", type: "group", position: { x: 0, y: 0 }, data: { name: "Équipe Dev", role: "general", teamType: "standard" } } as unknown as BoardNode,
    {
      id: `libre-${personId}`,
      type: "agent",
      parentId: "g1",
      position: { x: 0, y: 0 },
      data: {
        title: personId,
        displayName: personId,
        personId,
        status: "idle",
        collapsed: false,
        assignment: "libre",
        correction: { reviewId: "rev-1", role: "dev" },
        terminal: { shell: "powershell", preset: "copilot", cwd: "", sessionId: `session-${personId}` },
      },
    } as unknown as BoardNode,
  ];
}

describe("dispatch de correction", () => {
  it("lance les tâches d'un plan dev, crée ses cartes dans le worktree, sans rapporter", async () => {
    mockInvoke({ read_correction: devRecord() });
    const ctx = context();
    setChatContext("ws-correction", ctx);

    handler({ payload: { ...plan(DEV(1), DEV(2), DEV(3)), kind: "dev", worktree: "C:\\projet\\correction", headRefName: "feat/x" } });

    await vi.waitFor(() => expect(agentCards(ctx)).toHaveLength(3));
    expect(agentCards(ctx).every((node) => node.data.workdir === "C:\\projet\\correction")).toBe(true);
    expect(invoke).toHaveBeenCalledWith("start_task", { workspaceId: "ws-correction", reviewId: "rev-1", taskId: "tache-c1" });
    expect(reports()).toEqual([]);
  });

  it("lance chaque dev avec le brief que le plan lui donne", async () => {
    mockInvoke({ read_correction: devRecord() });
    const ctx = context();
    setChatContext("ws-correction", ctx);

    handler({ payload: { ...plan(DEV(1), DEV(2)), kind: "dev", worktree: "C:\\projet\\correction", headRefName: "feat/x" } });

    await vi.waitFor(() => expect(agentCards(ctx)).toHaveLength(2));
    // La consigne de lancement lit le brief : elle doit porter celui de ce dev, pas celui d'un autre.
    for (const n of [1, 2]) {
      const card = agentCards(ctx).find((node) => node.data.personId === `dev-${n}`);
      expect(card?.data.startCommand).toContain(`"${DEV(n).brief}"`);
    }
  });

  it("réutilise un dev libre de la PR à la place d'un nouveau dev, sous son nom et avec le brief du slot", async () => {
    mockInvoke({ read_correction: devRecord() });
    const ctx = context(devLibre("dev-9"));
    setChatContext("ws-correction", ctx);

    handler({ payload: { ...plan(DEV(1)), kind: "dev", worktree: "C:\\projet\\correction", headRefName: "feat/x" } });

    await vi.waitFor(() => expect(agentCards(ctx).find((node) => node.id === "libre-dev-9")?.data.assignment).toBe("en mission"));
    expect(agentCards(ctx).map((node) => [node.id, node.data.personId])).toEqual([["libre-dev-9", "dev-9"]]);
    expect(agentCards(ctx)[0].data.startCommand).toContain(`"${DEV(1).brief}"`);
    expect(agentCards(ctx)[0].data.startCommand).toContain("agent (dev-1)");
    expect(agentCards(ctx)[0].data.startCommand).not.toContain("agent (dev-9)");
    expect(invoke).toHaveBeenCalledWith("start_task", { workspaceId: "ws-correction", reviewId: "rev-1", taskId: "tache-c1" });
  });

  it("ne donne un dev libre qu'à un seul slot : le second slot garde une carte neuve", async () => {
    mockInvoke({ read_correction: devRecord() });
    const ctx = context(devLibre("dev-9"));
    setChatContext("ws-correction", ctx);

    handler({ payload: { ...plan(DEV(1), DEV(2)), kind: "dev", worktree: "C:\\projet\\correction", headRefName: "feat/x" } });

    await vi.waitFor(() => expect(agentCards(ctx).map((node) => node.data.personId).sort()).toEqual(["dev-2", "dev-9"]));
    expect(agentCards(ctx).find((node) => node.id === "libre-dev-9")?.data.assignment).toBe("en mission");
  });

  it("réutilise telle quelle une carte libre de même nom que le slot, sans renommage", async () => {
    mockInvoke({ read_correction: devRecord() });
    const ctx = context(devLibre("dev-1"));
    setChatContext("ws-correction", ctx);

    handler({ payload: { ...plan(DEV(1)), kind: "dev", worktree: "C:\\projet\\correction", headRefName: "feat/x" } });

    await vi.waitFor(() => expect(agentCards(ctx).find((node) => node.id === "libre-dev-1")?.data.assignment).toBe("en mission"));
    expect(agentCards(ctx)).toHaveLength(1);
  });

  it("enregistre l'échec d'un dev renommé sous le nom de l'agent qui porte ses tâches", async () => {
    vi.useFakeTimers();
    try {
      mockInvoke({ read_correction: devRecord() });
      const ctx = context(devLibre("dev-9"));
      setChatContext("ws-correction", ctx);

      handler({ payload: { ...plan(DEV(1)), kind: "dev", worktree: "C:\\projet\\correction", headRefName: "feat/x" } });

      await vi.waitFor(() => expect(agentCards(ctx).find((node) => node.id === "libre-dev-9")?.data.assignment).toBe("en mission"));
      ctx.store.getState().updateCard("libre-dev-9", { status: "error" });
      await vi.advanceTimersByTimeAsync(10000);

      // Rust refuse un échec dont l'agent ne porte pas la tâche : le nom enregistré est celui du slot, pas celui du dev libre.
      expect(invoke).toHaveBeenCalledWith("record_dev_failures", expect.objectContaining({ agent: "dev-1", taskIds: ["tache-c1"] }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("lance un lot de testeurs seul, avec son start command, sans tâche ni suivi de dev", async () => {
    mockInvoke({ read_correction: devRecord() });
    const ctx = context();
    setChatContext("ws-correction", ctx);
    const TESTEUR = { role: "testeur" as const, name: "testeur1", brief: "C:\\rev\\briefs\\testeur1.md" };

    handler({ payload: { ...plan(TESTEUR), kind: "dev", worktree: "C:\\projet\\correction", headRefName: "feat/x" } });

    await vi.waitFor(() => expect(agentCards(ctx)).toHaveLength(1));
    const testeur = agentCards(ctx).find((node) => node.data.personId === "testeur1");
    expect(testeur?.data).toMatchObject({ correction: { reviewId: "rev-1", role: "testeur" }, workdir: "C:\\projet\\correction" });
    expect(testeur?.data.startCommand).toContain("test-result.json");
    expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "start_task")).toHaveLength(0);
    expect(reports()).toEqual([]);
  });

  it("démarre le testeur d'un lot mixte seulement quand le dev du lot est libéré", async () => {
    vi.useFakeTimers();
    try {
      const TESTEUR = { role: "testeur" as const, name: "testeur1", brief: "C:\\rev\\briefs\\testeur1.md" };
      mockInvoke({
        read_correction: devRecord(),
        read_task_result: { kind: "result", taskId: "tache-c1", agent: "dev-1", state: "terminée", commitSha: "abc" },
      });
      const ctx = context();
      setChatContext("ws-correction", ctx);

      handler({ payload: { ...plan(DEV(1), TESTEUR), kind: "dev", worktree: "C:\\projet\\correction", headRefName: "feat/x" } });

      await vi.waitFor(() => expect(agentCards(ctx)).toHaveLength(1));
      const dev = agentCards(ctx)[0];
      await vi.advanceTimersByTimeAsync(4000);
      expect(agentCards(ctx)).toHaveLength(1);

      ctx.store.getState().updateCard(dev.id, { status: "error" });
      await vi.advanceTimersByTimeAsync(2000);
      await vi.waitFor(() => expect(agentCards(ctx)).toHaveLength(2));
      expect(agentCards(ctx).find((node) => node.data.personId === "testeur1")?.data.assignment).toBe("en mission");
      expect(agentCards(ctx).find((node) => node.id === dev.id)?.data.assignment).toBe("libre");
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuse le lot dev avant tout départ quand le lot testeur est refusé, sans lancer de dev", async () => {
    mockInvoke({ read_correction: devRecord() });
    const holder = {
      id: "t1",
      type: "agent",
      position: { x: 0, y: 0 },
      data: {
        title: "testeur1",
        displayName: "testeur1",
        personId: "testeur1",
        status: "idle",
        collapsed: false,
        assignment: "libre",
        correction: { reviewId: "rev-1", role: "dev" },
        terminal: { shell: "powershell", preset: "copilot", cwd: "", sessionId: "session-t1" },
      },
    } as unknown as BoardNode;
    const ctx = context([holder]);
    setChatContext("ws-correction", ctx);
    const TESTEUR = { role: "testeur" as const, name: "testeur1", brief: "C:\\rev\\briefs\\testeur1.md" };

    handler({ payload: { ...plan(DEV(1), TESTEUR), kind: "dev", worktree: "C:\\projet\\correction", headRefName: "feat/x" } });

    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("report_dev_dispatch_refusal", {
        workspaceId: "ws-correction",
        reviewId: "rev-1",
        motif: expect.stringContaining("testeur1"),
      }),
    );
    expect(invoke).not.toHaveBeenCalledWith("start_task", expect.anything());
    expect(agentCards(ctx).map((node) => node.id)).toEqual(["t1"]);
  });

  it("refuse un plan dev dont un agent n'a plus de tâche en attente, sans créer de carte", async () => {
    mockInvoke({ read_correction: devRecord() });
    const ctx = context();
    setChatContext("ws-correction", ctx);

    handler({ payload: { ...plan(DEV(1), DEV(4)), kind: "dev", worktree: "C:\\projet\\correction" } });

    await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(agentCards(ctx)).toHaveLength(0);
    expect(invoke).not.toHaveBeenCalledWith("start_task", expect.anything());
    expect(invoke).toHaveBeenCalledWith("report_dev_dispatch_refusal", {
      workspaceId: "ws-correction",
      reviewId: "rev-1",
      motif: expect.stringContaining("dev-4"),
    });
    expect(reports()).toEqual([]);
  });

  it("refuse 4 agents dev sans créer de carte et signale le refus avec son motif", () => {
    const ctx = context();
    setChatContext("ws-correction", ctx);

    handler({ payload: plan(ORCH, DEV(1), DEV(2), DEV(3), DEV(4)) });

    expect(agentCards(ctx)).toHaveLength(0);
    expect(ctx.reorganize).not.toHaveBeenCalled();
    expect(reports()).toEqual([
      [
        "report_correction_dispatch",
        expect.objectContaining({ reviewId: "rev-1", outcome: "refused", message: expect.stringContaining("4 agents dev") }),
      ],
    ]);
  });

  it("refuse 2 architectes sans créer de carte", () => {
    const ctx = context();
    setChatContext("ws-correction", ctx);

    handler({ payload: plan(ORCH, ARCHI, { ...ARCHI, name: "architecte-2" }) });

    expect(agentCards(ctx)).toHaveLength(0);
    expect(reports()[0][1]).toMatchObject({ outcome: "refused" });
  });

  it("lance le cerveau de la PR, crée la carte de l'architecte puis réorganise", async () => {
    const ctx = context(cerveau());
    setChatContext("ws-correction", ctx);

    handler({ payload: plan(ORCH, ARCHI) });

    await vi.waitFor(() => expect(reports()).toHaveLength(1));
    const cards = agentCards(ctx);
    expect(cards.map((node) => node.data.personId)).toEqual(["lea", "architecte"]);
    expect(cards.map((node) => node.data.assignment)).toEqual(["en mission", "en mission"]);
    expect(ctx.reorganize).toHaveBeenCalledOnce();
    expect(reports()).toEqual([
      ["report_correction_dispatch", { workspaceId: "ws-correction", reviewId: "rev-1", outcome: "started" }],
    ]);
  });

  it("attend que la revue du cerveau soit terminée puis le prend", async () => {
    const ctx = context(cerveau({ reviewId: "rev-2", assignment: "en mission", reviewState: "running" }));
    setChatContext("ws-correction", ctx);

    handler({ payload: reviewPlan("ws-correction", "rev-2", ORCH, ARCHI) });

    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("images_dir", expect.anything()));
    expect(reports()).toEqual([]);
    expect(agentCards(ctx)).toHaveLength(1);

    ctx.store.getState().updateCard("rapport-rev-2", {
      review: { reviewId: "rev-2", groupId: null, prRef: { owner: "acme", repo: "app", number: 7 }, state: "done", failedReviewers: [], dismissed: false, report: { kind: "missing", expectedPath: "rapport.md" } },
    });

    await vi.waitFor(() => expect(reports()).toHaveLength(1));
    expect(ctx.store.getState().nodes.find((n) => n.id === "cerveau-lea")?.data).toMatchObject({ assignment: "en mission", pendingLaunch: true });
  });

  it("prend le cerveau dès que sa revue est terminée, sans attendre le verdict final", async () => {
    const ctx = context(cerveau({ reviewId: "rev-4", assignment: "en mission" }));
    setChatContext("ws-correction", ctx);

    handler({ payload: reviewPlan("ws-correction", "rev-4", ORCH, ARCHI) });

    await vi.waitFor(() => expect(reports()).toHaveLength(1));
    expect(ctx.store.getState().nodes.find((n) => n.id === "cerveau-lea")?.data).toMatchObject({ assignment: "en mission", pendingLaunch: true, orchestrator: { reviewId: "rev-4" } });
  });

  it("ne reprend pas le cerveau pendant un cycle de correction en cours sur sa revue", async () => {
    const ctx = context(cerveau({ reviewId: "rev-3" }));
    setChatContext("ws-correction", ctx);

    handler({ payload: reviewPlan("ws-correction", "rev-3", ORCH, ARCHI) });
    await vi.waitFor(() => expect(reports()).toHaveLength(1));

    handler({ payload: reviewPlan("ws-correction", "rev-3", ORCH, ARCHI) });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reports()).toHaveLength(1);
  });

  it("relance le cerveau libre sur le brief de correction, avec une affectation neuve", async () => {
    const ctx = context(cerveau());
    setChatContext("ws-correction", ctx);

    handler({ payload: plan(ORCH, ARCHI) });

    await vi.waitFor(() => expect(reports()).toHaveLength(1));
    const data = ctx.store.getState().nodes.find((n) => n.id === "cerveau-lea")?.data;
    expect(data).toMatchObject({ assignment: "en mission", pendingLaunch: true, orchestrator: { reviewId: "rev-1" } });
    expect(data?.startCommand).toContain(ORCH.brief);
    expect(data?.orchestrator?.assignedAt).toBeGreaterThan(1);
    expect(data?.correction).toBeUndefined();
  });

  it("diffère le plan tant que le board du workspace n'est pas ouvert, sans rien signaler", () => {
    const ctx = context();

    handler({ payload: reviewPlan("ws-closed", "rev-closed", ORCH, ARCHI) });

    expect(agentCards(ctx)).toHaveLength(0);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("dispatche deux reviews différées de deux PR sans que l'une écrase l'autre", async () => {
    const ctx = context([...cerveau(), ...cerveau({ reviewId: "rev-2", personId: "marc", prNumber: 8 })]);

    handler({ payload: reviewPlan("ws-correction", "rev-1", ORCH) });
    handler({ payload: reviewPlan("ws-correction", "rev-2", ORCH) });
    setChatContext("ws-correction", ctx);

    await vi.waitFor(() => expect(reports()).toHaveLength(2));
    const cards = agentCards(ctx);
    expect(cards.map((node) => node.data.personId)).toEqual(["lea", "marc"]);
    expect(cards.map((node) => node.data.assignment)).toEqual(["en mission", "en mission"]);
    expect(reports().map(([, input]) => (input as { reviewId: string }).reviewId)).toEqual(["rev-1", "rev-2"]);
  });

  it("refuse un brief au chemin dangereux pour PowerShell, sans carte, et le signale", async () => {
    const ctx = context();
    setChatContext("ws-correction", ctx);

    handler({ payload: plan({ ...ORCH, brief: 'C:\\rev\\"x".md' }, ARCHI) });

    await vi.waitFor(() => expect(reports()).toHaveLength(1));
    expect(agentCards(ctx)).toHaveLength(0);
    expect(reports()[0][1]).toMatchObject({ outcome: "refused" });
  });

  it("ne crée aucun groupe pour un plan dev sans agent : la correction est déjà terminée côté Rust", () => {
    const ctx = context();
    setChatContext("ws-correction", ctx);

    handler({ payload: { ...plan(), kind: "dev", worktree: "C:\\projet\\correction" } });

    expect(ctx.store.getState().nodes).toHaveLength(0);
    expect(invoke).not.toHaveBeenCalledWith("read_correction", expect.anything());
  });
});

describe("plan dev de l'orchestrateur", () => {
  const input = { workspaceId: "ws-correction", reviewId: "rev-1" };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("dispatche le plan dev dès que plan-dev.json est prêt", async () => {
    mockInvoke({ dev_plan_ready: true });
    const ctx = context(cerveau());
    setChatContext("ws-correction", ctx);

    handler({ payload: plan(ORCH, ARCHI) });
    await vi.waitFor(() => expect(reports()).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(2000);

    expect(invoke).toHaveBeenCalledWith("dispatch_dev_plan", input);
  });

  it("libère le cerveau et l'architecte du cycle une fois le plan dev dispatché", async () => {
    mockInvoke({ dev_plan_ready: true });
    const ctx = context(cerveau());
    setChatContext("ws-correction", ctx);

    handler({ payload: plan(ORCH, ARCHI) });
    await vi.waitFor(() => expect(reports()).toHaveLength(1));
    expect(agentCards(ctx).map((node) => node.data.assignment)).toEqual(["en mission", "en mission"]);
    await vi.advanceTimersByTimeAsync(2000);

    expect(agentCards(ctx).map((node) => node.data.assignment)).toEqual(["libre", "libre"]);
  });

  it("garde les devs de la PR en mission quand le cycle de l'orchestrateur se termine", async () => {
    mockInvoke({ dev_plan_ready: true, read_correction: devRecord() });
    const ctx = context(cerveau());
    setChatContext("ws-correction", ctx);

    handler({ payload: { ...plan(DEV(1), DEV(2)), kind: "dev", worktree: "C:\\projet\\correction", headRefName: "feat/x" } });
    await vi.waitFor(() => expect(agentCards(ctx)).toHaveLength(3));
    handler({ payload: plan(ORCH, ARCHI) });
    await vi.waitFor(() => expect(reports()).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(2000);

    // Le cycle a bien été libéré : seuls le cerveau et l'architecte le sont, les devs restent dans l'équipe de la PR.
    expect(agentCards(ctx).filter((node) => node.data.correction?.role !== "dev").map((node) => node.data.assignment)).toEqual(["libre", "libre"]);
    const devs = agentCards(ctx).filter((node) => node.data.correction?.role === "dev");
    expect(devs.map((node) => [node.data.correction?.reviewId, node.data.assignment])).toEqual([
      ["rev-1", "en mission"],
      ["rev-1", "en mission"],
    ]);
  });

  it("délègue à Rust quand l'orchestrateur termine sans plan dev, pour qu'il rapporte la vraie cause", async () => {
    mockInvoke({ dev_plan_ready: false });
    const ctx = context(cerveau());
    setChatContext("ws-correction", ctx);

    handler({ payload: plan(ORCH, ARCHI) });
    await vi.waitFor(() => expect(reports()).toHaveLength(1));
    ctx.store.getState().removeCard("cerveau-lea");
    await vi.advanceTimersByTimeAsync(2000);

    expect(invoke).toHaveBeenCalledWith("dispatch_dev_plan", input);
    expect(invoke).not.toHaveBeenCalledWith("report_dev_dispatch_refusal", expect.anything());
  });
});

describe("rollback d'un lot de correction : cartes réutilisées", () => {
  const groupNode = (id: string, title: string) => ({ id, type: "group", position: { x: 0, y: 0 }, data: { title, role: "general" } }) as unknown as BoardNode;

  // Carte libre d'une correction précédente, dans l'équipe de la review.
  function freeCard(id: string, personId: string, role: "dev", extra: Record<string, unknown> = {}): BoardNode {
    return {
      id,
      type: "agent",
      position: { x: 0, y: 0 },
      parentId: "g1",
      data: {
        title: personId,
        displayName: personId,
        personId,
        status: "idle",
        collapsed: false,
        assignment: "libre",
        startCommand: "ancienne mission",
        correction: { reviewId: "rev-1", role },
        terminal: { shell: "powershell", preset: "copilot", cwd: "", sessionId: `session-${id}` },
        ...extra,
      },
    } as unknown as BoardNode;
  }

  const appendedLines = () => vi.mocked(invoke).mock.calls.filter(([c]) => c === "append_agent_log").map(([, a]) => (a as { text: string }).text);

  it("un lot de revue qui échoue remet le cerveau pris libre, sans relance en attente", async () => {
    const ctx = context(cerveau());
    setChatContext("ws-correction", ctx);
    // Le cerveau est pris sans création ; l'architecte demande une nouvelle carte, qui échoue : le cerveau n'est pas relancé.
    ctx.store.setState({ addCard: () => { throw new Error("board plein"); } });

    handler({ payload: plan(ORCH, ARCHI) });

    await vi.waitFor(() => expect(reports()).toHaveLength(1));
    expect(reports()[0][1]).toMatchObject({ outcome: "refused" });
    const cerveauData = ctx.store.getState().nodes.find((n) => n.id === "cerveau-lea")?.data;
    expect(cerveauData).toMatchObject({ assignment: "libre", startCommand: "ancienne mission", orchestrator: { reviewId: "rev-1" } });
    expect(cerveauData?.pendingLaunch).toBeUndefined();
    await vi.waitFor(() => expect(appendedLines()).toContainEqual(expect.stringContaining("→ libre (correction refusée)")));
  });

  it("un lot de dev qui échoue remet le dev réaffecté libre, avec son worktree d'avant", async () => {
    mockInvoke({ read_correction: devRecord() });
    const ctx = context([groupNode("g1", "Équipe Dev"), freeCard("a1", "dev-1", "dev", { workdir: "C:\\projet\\ancien-worktree" })]);
    setChatContext("ws-correction", ctx);
    ctx.store.setState({ addCard: () => { throw new Error("board plein"); } });

    handler({ payload: { ...plan(DEV(1), DEV(2)), kind: "dev", worktree: "C:\\projet\\correction", headRefName: "feat/x" } });

    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("report_dev_dispatch_refusal", expect.anything()));
    const dev = ctx.store.getState().nodes.find((n) => n.id === "a1");
    expect(dev?.data).toMatchObject({ assignment: "libre", startCommand: "ancienne mission", workdir: "C:\\projet\\ancien-worktree" });
    expect(dev?.data.pendingLaunch).toBeUndefined();
    expect(agentCards(ctx)).toHaveLength(1);
    await vi.waitFor(() => expect(appendedLines()).toContainEqual(expect.stringContaining("→ libre (échec du lot)")));
  });
});
