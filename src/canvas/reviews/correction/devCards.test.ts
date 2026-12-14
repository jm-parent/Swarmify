import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardStore } from "../../boardStore";
import { ptySubmitConfirmed } from "../../terminal/submit";
import { sessionForCard } from "../../terminal/ptyBridge";
import { stopCardStatus } from "../../statusFile";
import {
  DEV_TURN_TIMEOUT_MS,
  failedTasks,
  observeTurn,
  recordDevResults,
  relaunchFailedTasks,
  resultsFolder,
  trackDevCard,
  turnTimedOut,
  watchDevCard,
  watchDevTurn,
  watchRecruitCard,
  type TaskOutcome,
} from "./devCards";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("../../terminal/submit", () => ({ ptySubmitConfirmed: vi.fn(async () => undefined) }));
vi.mock("../../terminal/ptyBridge", () => ({ sessionForCard: vi.fn(() => "session-1") }));
vi.mock("../../statusFile", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../statusFile")>();
  return { ...actual, stopCardStatus: vi.fn(actual.stopCardStatus) };
});

// Répond `outcome` à read_task_result, et null aux autres commandes.
function readsOutcome(outcome: TaskOutcome | null) {
  vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === "read_task_result" ? outcome : null));
}

function fakeCard() {
  const removeCard = vi.fn();
  return { removeCard, store: { getState: () => ({ removeCard }) } as unknown as BoardStore };
}

beforeEach(() => {
  vi.clearAllMocks();
  readsOutcome(null);
});

describe("observeTurn", () => {
  it("ignore les signaux antérieurs au dernier lancement de la carte", () => {
    const turn = observeTurn(100, undefined, { state: "idle", at: 50 });

    expect(turn).toEqual({ runningAt: undefined, ended: false });
  });

  it("termine le tour quand un idle suit un running", () => {
    const running = observeTurn(100, undefined, { state: "running", at: 120 });
    const ended = observeTurn(100, running.runningAt, { state: "idle", at: 150 });

    expect(running).toEqual({ runningAt: 120, ended: false });
    expect(ended.ended).toBe(true);
  });

  it("ne termine pas un tour sans running préalable", () => {
    expect(observeTurn(100, undefined, { state: "idle", at: 150 }).ended).toBe(false);
  });
});

describe("turnTimedOut", () => {
  it("expire exactement à la limite du tour, sans attendre au-delà", () => {
    const limit = 60 * 60 * 1000;

    expect(turnTimedOut(1000, 1000 + limit - 1)).toBe(false);
    expect(turnTimedOut(1000, 1000 + limit)).toBe(true);
  });
});

describe("resultsFolder", () => {
  it("place les résultats à côté du dossier briefs de la revue", () => {
    expect(resultsFolder("C:\\rev\\briefs\\dev-1.md")).toBe("C:\\rev/results");
  });
});

describe("recordDevResults", () => {
  it("enregistre un échec sans commit quand l'agent n'a pas écrit de résultat vérifiable", async () => {
    await recordDevResults("ws", "rev-1", "Dev 1", ["tache-c1"]);

    expect(invoke).toHaveBeenCalledWith("record_dev_failures", {
      workspaceId: "ws",
      reviewId: "rev-1",
      agent: "Dev 1",
      taskIds: ["tache-c1"],
    });
    expect(invoke).not.toHaveBeenCalledWith("record_task_result", expect.anything());
  });

  it("regroupe en un seul appel les échecs sans résultat, avant la décision d'une autre tâche", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd !== "read_task_result") return null;
      const { taskId } = args as { taskId: string };
      return taskId === "tache-c2"
        ? {
            kind: "decision",
            taskId,
            agent: "Dev 1",
            request: { question: "Quel correctif ?", explication: "Deux options.", options: [{ id: "a", libelle: "A" }] },
          }
        : null;
    });

    await recordDevResults("ws", "rev-1", "Dev 1", ["tache-c1", "tache-c2", "tache-c3"]);

    const calls = vi.mocked(invoke).mock.calls;
    const batch = calls.filter(([cmd]) => cmd === "record_dev_failures");
    expect(batch).toEqual([["record_dev_failures", { workspaceId: "ws", reviewId: "rev-1", agent: "Dev 1", taskIds: ["tache-c1"] }]]);
    const order = vi.mocked(invoke).mock.invocationCallOrder;
    const batchAt = calls.findIndex(([cmd]) => cmd === "record_dev_failures");
    const decisionAt = calls.findIndex(([cmd]) => cmd === "raise_task_decision");
    expect(order[batchAt]).toBeLessThan(order[decisionAt]);
  });

  it("enregistre le résultat déposé par l'agent, sans son tag kind", async () => {
    readsOutcome({ kind: "result", taskId: "tache-c1", agent: "Dev 1", state: "terminée", commitSha: "abc123" });

    await recordDevResults("ws", "rev-1", "Dev 1", ["tache-c1"]);

    expect(invoke).toHaveBeenCalledWith("record_task_result", {
      workspaceId: "ws",
      reviewId: "rev-1",
      result: { taskId: "tache-c1", agent: "Dev 1", state: "terminée", commitSha: "abc123", motif: null },
    });
  });

  it("transmet le motif déposé par un dev en échec", async () => {
    readsOutcome({
      kind: "result",
      taskId: "tache-c1",
      agent: "Dev 1",
      state: "échec",
      commitSha: null,
      motif: "écriture refusée sur src/percent.mjs",
    });

    await recordDevResults("ws", "rev-1", "Dev 1", ["tache-c1"]);

    expect(invoke).toHaveBeenCalledWith("record_task_result", {
      workspaceId: "ws",
      reviewId: "rev-1",
      result: expect.objectContaining({ state: "échec", motif: "écriture refusée sur src/percent.mjs" }),
    });
  });

  it("lève une décision, arrête les autres cartes de la revue et n'enregistre aucun résultat", async () => {
    const other = fakeCard();
    trackDevCard("ws", "rev-1", "carte-2", other.store);
    readsOutcome({
      kind: "decision",
      taskId: "tache-c1",
      agent: "Dev 1",
      request: {
        question: "Quel correctif ?",
        explication: "Deux options.",
        options: [
          { id: "a", libelle: "A" },
          { id: "b", libelle: "B" },
        ],
      },
    });

    await recordDevResults("ws", "rev-1", "Dev 1", ["tache-c1", "tache-c2"]);

    expect(invoke).toHaveBeenCalledWith("raise_task_decision", { workspaceId: "ws", reviewId: "rev-1", taskId: "tache-c1" });
    expect(other.removeCard).toHaveBeenCalledWith("carte-2");
    expect(invoke).not.toHaveBeenCalledWith("record_task_result", expect.anything());
  });

  it("décision non levée : les autres cartes restent suivies et la tâche passe en échec", async () => {
    const other = fakeCard();
    trackDevCard("ws", "rev-1", "carte-2", other.store);
    const decision = {
      kind: "decision",
      taskId: "tache-c1",
      agent: "Dev 1",
      request: { question: "Quel correctif ?", explication: "", options: [{ id: "a", libelle: "A" }] },
    };
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "read_task_result") return (args as { taskId: string }).taskId === "tache-c1" ? decision : null;
      if (cmd === "raise_task_decision") throw new Error("alerte refusée");
      return null;
    });

    const failed = await recordDevResults("ws", "rev-1", "Dev 1", ["tache-c1"]);

    expect(failed).toEqual(["tache-c1"]);
    expect(other.removeCard).not.toHaveBeenCalled();
    expect(stopCardStatus).not.toHaveBeenCalledWith("carte-2");
  });

  it("passe la tâche en échec quand la décision ne peut pas être levée", async () => {
    const decision = {
      kind: "decision",
      taskId: "tache-c1",
      agent: "Dev 1",
      request: { question: "Quel correctif ?", explication: "", options: [{ id: "a", libelle: "A" }] },
    };
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "read_task_result") return (args as { taskId: string }).taskId === "tache-c1" ? decision : null;
      if (cmd === "raise_task_decision") throw new Error("alerte refusée");
      return null;
    });

    const failed = await recordDevResults("ws", "rev-1", "Dev 1", ["tache-c1"]);

    expect(failed).toEqual(["tache-c1"]);
    expect(invoke).toHaveBeenCalledWith("record_dev_failures", {
      workspaceId: "ws",
      reviewId: "rev-1",
      agent: "Dev 1",
      taskIds: ["tache-c1"],
    });
  });

  it("renvoie les tâches enregistrées en échec", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd !== "read_task_result") return null;
      const { taskId } = args as { taskId: string };
      return taskId === "tache-c1"
        ? { kind: "result", taskId, agent: "Dev 1", state: "terminée", commitSha: "abc123" }
        : null;
    });

    const failed = await recordDevResults("ws", "rev-1", "Dev 1", ["tache-c1", "tache-c2"]);

    expect(failed).toEqual(["tache-c2"]);
  });
});

describe("failedTasks", () => {
  it("retient les tâches sans résultat vérifiable ou en échec, pas celles terminées", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd !== "read_task_result") return null;
      const { taskId } = args as { taskId: string };
      if (taskId === "tache-c1") return { kind: "result", taskId, agent: "Dev 1", state: "terminée", commitSha: "abc" };
      if (taskId === "tache-c2") return { kind: "result", taskId, agent: "Dev 1", state: "échec", commitSha: null };
      return null;
    });

    expect(await failedTasks("ws", "rev-1", ["tache-c1", "tache-c2", "tache-c3"])).toEqual(["tache-c2", "tache-c3"]);
  });

  it("ne relance rien quand une décision est en attente", async () => {
    readsOutcome({
      kind: "decision",
      taskId: "tache-c1",
      agent: "Dev 1",
      request: { question: "Quel correctif ?", explication: "", options: [{ id: "a", libelle: "A" }] },
    });

    expect(await failedTasks("ws", "rev-1", ["tache-c1"])).toEqual([]);
  });
});

describe("relaunchFailedTasks", () => {
  function liveCard(status: string = "running") {
    const store = {
      getState: () => ({
        nodes: [{ id: "carte-1", data: { status, spawnedAt: 0 } }],
        signals: {},
        removeCard: vi.fn(),
      }),
    } as unknown as BoardStore;
    trackDevCard("ws", "rev-1", "carte-1", store);
    return store;
  }

  it("ne relance rien quand toutes les tâches ont un résultat terminé", async () => {
    readsOutcome({ kind: "result", taskId: "tache-c1", agent: "Dev 1", state: "terminée", commitSha: "abc" });

    const sent = await relaunchFailedTasks(liveCard(), "ws", "rev-1", "carte-1", ["tache-c1"], 0);

    expect(sent).toBeUndefined();
    expect(ptySubmitConfirmed).not.toHaveBeenCalled();
  });

  it("n'envoie aucune relance quand une décision est en attente", async () => {
    readsOutcome({
      kind: "decision",
      taskId: "tache-c1",
      agent: "Dev 1",
      request: { question: "Quel correctif ?", explication: "", options: [{ id: "a", libelle: "A" }] },
    });

    const sent = await relaunchFailedTasks(liveCard(), "ws", "rev-1", "carte-1", ["tache-c1"], 0);

    expect(sent).toBeUndefined();
    expect(ptySubmitConfirmed).not.toHaveBeenCalled();
  });

  it("relance une seule fois les tâches sans résultat dans la session de la carte", async () => {
    const store = liveCard();

    const sent = await relaunchFailedTasks(store, "ws", "rev-1", "carte-1", ["tache-c1"], 0);

    expect(sessionForCard).toHaveBeenCalledWith("carte-1");
    expect(ptySubmitConfirmed).toHaveBeenCalledTimes(1);
    const [session, text] = vi.mocked(ptySubmitConfirmed).mock.calls[0];
    expect(session).toBe("session-1");
    expect(text).toContain("tache-c1");
    expect(typeof sent).toBe("number");
  });

  it("ne relance pas une carte qui n'est plus suivie", async () => {
    const sent = await relaunchFailedTasks(
      { getState: () => ({ nodes: [], signals: {}, removeCard: vi.fn() }) } as unknown as BoardStore,
      "ws",
      "rev-1",
      "carte-absente",
      ["tache-c1"],
      0,
    );

    expect(sent).toBeUndefined();
    expect(ptySubmitConfirmed).not.toHaveBeenCalled();
  });
});


// Carte dev « en mission » avec son état et un store minimal qui applique les mises à jour.
function devBoard(data: Record<string, unknown>) {
  const state = {
    workspaceId: "ws",
    nodes: [{ id: "dev-card", data: { assignment: "en mission", ...data } }],
    signals: {} as Record<string, unknown>,
    updateCard: vi.fn((id: string, patch: Record<string, unknown>) => {
      const node = state.nodes.find((n) => n.id === id);
      if (node) node.data = { ...node.data, ...patch };
    }),
    removeCard: vi.fn(),
  };
  return { state, store: { getState: () => state } as unknown as BoardStore };
}

const libre = { assignment: "libre" };

describe("watchRecruitCard", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    stopCardStatus("dev-card");
    vi.useRealTimers();
  });

  // Un testeur n'a ni relance ni résultat de dev : la fin de son tour le libère, une seule fois.
  it("libère la carte testeur à la fin de son tour et résout sa promesse", async () => {
    const board = devBoard({ status: "error", personId: "p-recruit" });

    const done = watchRecruitCard(board.store, "ws", "rev-1", "dev-card");
    await vi.advanceTimersByTimeAsync(2000);
    await done;

    expect(board.state.updateCard).toHaveBeenCalledWith("dev-card", libre);
    expect(board.state.updateCard).toHaveBeenCalledTimes(1);
  });

  // Le testeur affiche son résultat structuré (motif compris) avant d'être libéré.
  it("enregistre le résultat de test structuré du testeur puis le libère", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) =>
      cmd === "read_test_result" ? { etat: "non_execute", commande: null, motif: "commande absente" } : null,
    );
    const board = devBoard({ status: "error", personId: "p-recruit", correction: { reviewId: "rev-1", role: "testeur" } });

    const done = watchRecruitCard(board.store, "ws", "rev-1", "dev-card");
    await vi.advanceTimersByTimeAsync(2000);
    await done;

    expect(invoke).toHaveBeenCalledWith("read_test_result", { workspaceId: "ws", reviewId: "rev-1", personId: "p-recruit" });
    expect(board.state.updateCard).toHaveBeenCalledWith("dev-card", {
      testResult: { etat: "non_execute", motif: "commande absente" },
    });
    expect(board.state.nodes[0].data.assignment).toBe("libre");
  });

  // Une erreur de lecture ne doit ni bloquer la libération ni faire croire à un test réussi.
  it("affiche « absent » si la lecture du test échoue, et résout quand même la promesse", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "read_test_result") throw new Error("fichier illisible");
      return null;
    });
    const board = devBoard({ status: "error", personId: "p-recruit", correction: { reviewId: "rev-1", role: "testeur" } });

    const done = watchRecruitCard(board.store, "ws", "rev-1", "dev-card");
    await vi.advanceTimersByTimeAsync(2000);
    await done;

    expect(board.state.updateCard).toHaveBeenCalledWith("dev-card", { testResult: { etat: "absent" } });
    expect(board.state.nodes[0].data.assignment).toBe("libre");
  });

  it("ne lit aucun résultat de test pour une carte autre que testeur", async () => {
    const board = devBoard({ status: "error", personId: "p-other", correction: { reviewId: "rev-1", role: "autre" } });

    const done = watchRecruitCard(board.store, "ws", "rev-1", "dev-card");
    await vi.advanceTimersByTimeAsync(2000);
    await done;

    expect(invoke).not.toHaveBeenCalledWith("read_test_result", expect.anything());
    expect(board.state.updateCard).not.toHaveBeenCalledWith("dev-card", expect.objectContaining({ testResult: expect.anything() }));
  });

  it.each(["testeur", "autre"] as const)(
    "reporte la ligne de statut d'un %s pendant son tour, puis arrête son suivi avant de le libérer",
    async (role) => {
      const statusPath = "C:\\ws\\reviews\\rev-r\\status\\p-recruit.md";
      vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) =>
        cmd === "read_agent_log" && (args as { path: string }).path === statusPath ? "Lance les tests\n" : null,
      );
      const board = devBoard({ personId: "p-recruit", reviewFolder: "C:\\ws\\reviews\\rev-r", correction: { reviewId: "rev-1", role } });

      const done = watchRecruitCard(board.store, "ws", "rev-1", "dev-card");
      await vi.waitFor(() =>
        expect(board.state.updateCard).toHaveBeenCalledWith("dev-card", { statusLine: "Lance les tests" }),
      );
      board.state.updateCard("dev-card", { status: "error" });
      await vi.advanceTimersByTimeAsync(2000);
      await done;

      const released = board.state.updateCard.mock.calls.findIndex(([, patch]) => patch.assignment === "libre");
      expect(released).toBeGreaterThanOrEqual(0);
      expect(vi.mocked(stopCardStatus).mock.invocationCallOrder[0]).toBeLessThan(
        board.state.updateCard.mock.invocationCallOrder[released],
      );
    },
  );
});

describe("watchDevCard", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    stopCardStatus("dev-card");
    vi.useRealTimers();
  });

  // status « error » court-circuite le suivi du tour : la fin du tour est immédiate.
  it("libère la carte dev après un commit", async () => {
    const board = devBoard({ status: "error", personId: "p-commit" });
    readsOutcome({ kind: "result", taskId: "tache-c1", agent: "Dev 1", state: "terminée", commitSha: "abc123" });

    watchDevCard(board.store, "ws", "rev-w1", "Dev 1", "dev-card", ["tache-c1"], 0);
    await vi.advanceTimersByTimeAsync(2000);

    await vi.waitFor(() => expect(board.state.updateCard).toHaveBeenCalledWith("dev-card", libre));
    expect(board.state.updateCard).toHaveBeenCalledTimes(1);
  });

  // La promesse du suivi est tenue à la libération : la séquence testeurs attend exactement cet instant.
  it("résout la promesse du suivi une fois la carte dev libérée", async () => {
    const board = devBoard({ status: "error", personId: "p-promise" });
    readsOutcome({ kind: "result", taskId: "tache-c1", agent: "Dev 1", state: "terminée", commitSha: "abc123" });

    const done = watchDevCard(board.store, "ws", "rev-promesse", "Dev 1", "dev-card", ["tache-c1"], 0);
    await vi.advanceTimersByTimeAsync(2000);
    await done;

    expect(board.state.updateCard).toHaveBeenCalledWith("dev-card", libre);
  });

  it("libère la carte dev après un échec, une fois la relance épuisée", async () => {
    const board = devBoard({ status: "error", personId: "p-fail" });
    readsOutcome({ kind: "result", taskId: "tache-c1", agent: "Dev 1", state: "échec", commitSha: null });

    watchDevCard(board.store, "ws", "rev-w2", "Dev 1", "dev-card", ["tache-c1"], 0);
    await vi.advanceTimersByTimeAsync(2000);

    await vi.waitFor(() => expect(board.state.updateCard).toHaveBeenCalledWith("dev-card", libre));
    expect(board.state.updateCard).toHaveBeenCalledTimes(1);
  });

  // Au délai, la carte reste en mission : rien n'est libéré ni enregistré, la promesse reste en attente.
  // Seule la fin réelle du tour libère la carte, enregistre ses résultats et résout la promesse.
  it("garde la carte dev en mission au délai, sans libération ni résultat, jusqu'à la fin réelle du tour", async () => {
    const board = devBoard({ personId: "p-timeout" });
    readsOutcome({ kind: "result", taskId: "tache-c1", agent: "Dev 1", state: "terminée", commitSha: "abc123" });
    let settled = false;

    const done = watchDevCard(board.store, "ws", "rev-w3", "Dev 1", "dev-card", ["tache-c1"], 0).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(DEV_TURN_TIMEOUT_MS + 10000);

    expect(settled).toBe(false);
    expect(board.state.updateCard).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalledWith("record_task_result", expect.anything());
    expect(board.state.nodes[0].data.assignment).toBe("en mission");

    board.state.updateCard("dev-card", { status: "error" });
    await vi.advanceTimersByTimeAsync(2000);
    await done;

    expect(board.state.updateCard).toHaveBeenCalledWith("dev-card", libre);
    expect(invoke).toHaveBeenCalledWith(
      "record_task_result",
      expect.objectContaining({ result: expect.objectContaining({ taskId: "tache-c1", commitSha: "abc123" }) }),
    );
  });

  it("signale le délai quand le tour finit juste après lui", async () => {
    const board = devBoard({ spawnedAt: Date.now() });
    const onEnd = vi.fn(async () => {});
    board.state.signals["dev-card"] = { state: "running", at: Date.now() };
    watchDevTurn(board.store, "dev-card", onEnd);

    // Le signal de fin est posé juste avant le premier tick qui franchit le délai : ce tick doit voir les deux.
    await vi.advanceTimersByTimeAsync(DEV_TURN_TIMEOUT_MS - 1);
    board.state.signals["dev-card"] = { state: "idle", at: Date.now() };
    await vi.advanceTimersByTimeAsync(2000);

    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith(true, expect.objectContaining({ ended: true }));
  });

  // Une décision d'un autre dev retire la carte du board pendant que son tour tourne encore.
  // Les testeurs ne partent qu'à la vraie fin de ce tour, pas au retrait de la carte.
  describe("carte arrêtée par une décision", () => {
    // Board dont la carte disparaît réellement au retrait, comme le board réel.
    function removableDevBoard() {
      const board = devBoard({ spawnedAt: Date.now(), personId: "p-drain" });
      board.state.removeCard = vi.fn((id: string) => {
        board.state.nodes = board.state.nodes.filter((n) => n.id !== id);
      });
      return board;
    }

    // Une décision levée par un autre dev arrête toutes les cartes de la revue.
    async function stopByDecision() {
      readsOutcome({
        kind: "decision",
        taskId: "tache-x",
        agent: "Dev 2",
        request: { question: "Quel correctif ?", explication: "Deux options.", options: [{ id: "a", libelle: "A" }] },
      });
      await recordDevResults("ws", "rev-drain", "Dev 2", ["tache-x"]);
    }

    it("attend la fin réelle du tour avant de résoudre la promesse", async () => {
      const board = removableDevBoard();
      board.state.signals["dev-card"] = { state: "running", at: Date.now() };
      let settled = false;
      const done = watchDevCard(board.store, "ws", "rev-drain", "Dev 1", "dev-card", ["tache-c1"], 0).then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(2000);

      await stopByDecision();
      expect(board.state.nodes).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(10000);
      expect(settled).toBe(false);

      board.state.signals["dev-card"] = { state: "idle", at: Date.now() };
      await vi.advanceTimersByTimeAsync(2000);
      await done;
      expect(settled).toBe(true);
    });

    it("résout tout de suite si le tour s'était déjà terminé avant l'arrêt", async () => {
      const board = removableDevBoard();
      board.state.signals["dev-card"] = { state: "running", at: Date.now() };
      let settled = false;
      const done = watchDevCard(board.store, "ws", "rev-drain", "Dev 1", "dev-card", ["tache-c1"], 0).then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(2000);

      board.state.signals["dev-card"] = { state: "idle", at: Date.now() };
      await stopByDecision();
      await vi.advanceTimersByTimeAsync(2000);
      await done;
      expect(settled).toBe(true);
    });
  });

  it("libère la carte même si le journal ne peut pas être écrit", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const board = devBoard({ status: "error", personId: "p-log-fail" });
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "read_task_result") {
        return { kind: "result", taskId: "tache-c1", agent: "Dev 1", state: "terminée", commitSha: "abc123" };
      }
      if (cmd === "agent_log_path") return "C:\\logs\\p-log-fail.log";
      if (cmd === "append_agent_log") throw new Error("disque plein");
      return null;
    });

    watchDevCard(board.store, "ws", "rev-w4", "Dev 1", "dev-card", ["tache-c1"], 0);
    await vi.advanceTimersByTimeAsync(2000);

    await vi.waitFor(() => expect(board.state.updateCard).toHaveBeenCalledWith("dev-card", libre));
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    warn.mockRestore();
  });

  it("reporte la dernière ligne de status/<personId>.md sur la carte dev en mission", async () => {
    const statusPath = "C:\\ws\\reviews\\rev-s\\status\\p-status.md";
    const board = devBoard({ personId: "p-status", reviewFolder: "C:\\ws\\reviews\\rev-s" });
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) =>
      cmd === "read_agent_log" && (args as { path: string }).path === statusPath ? "début\nRelecture du correctif\n" : null,
    );

    watchDevCard(board.store, "ws", "rev-s", "Dev 1", "dev-card", ["tache-c1"], 0);

    await vi.waitFor(() =>
      expect(board.state.updateCard).toHaveBeenCalledWith("dev-card", { statusLine: "Relecture du correctif" }),
    );
  });
});
