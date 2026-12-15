import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardStore } from "./boardStore";
import { lastStatusLine, statusFilePath, stopCardStatus, testResultLabel, watchCardStatus, watchStatusLine } from "./statusFile";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

describe("lastStatusLine", () => {
  it("renvoie undefined pour un fichier vide ou blanc", () => {
    expect(lastStatusLine("")).toBeUndefined();
    expect(lastStatusLine("\n  \r\n")).toBeUndefined();
  });

  it("ignore les lignes vides finales et rogne la dernière ligne utile", () => {
    expect(lastStatusLine("premier\r\n  dernier point  \n\n")).toBe("dernier point");
  });
});

describe("statusFilePath", () => {
  it("suit le séparateur du dossier", () => {
    expect(statusFilePath("C:\\ws\\reviews\\r1", "theo")).toBe("C:\\ws\\reviews\\r1\\status\\theo.md");
    expect(statusFilePath("/ws/reviews/r1", "theo")).toBe("/ws/reviews/r1/status/theo.md");
  });
});

describe("watchStatusLine", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invoke.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("n'appelle onLine qu'au changement de ligne, puis plus après l'arrêt", async () => {
    invoke
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("lit le diff")
      .mockResolvedValueOnce("lit le diff\n")
      .mockResolvedValueOnce("écrit le findings");
    const onLine = vi.fn();
    const stop = watchStatusLine({ folder: "C:\\r", personId: "theo", onLine }, 1000);

    await vi.advanceTimersByTimeAsync(0);
    expect(onLine).toHaveBeenCalledTimes(1);
    expect(onLine).toHaveBeenLastCalledWith(undefined);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onLine).toHaveBeenLastCalledWith("lit le diff");
    await vi.advanceTimersByTimeAsync(1000);
    expect(onLine).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onLine).toHaveBeenCalledTimes(3);
    expect(onLine).toHaveBeenLastCalledWith("écrit le findings");

    stop();
    const reads = invoke.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(invoke.mock.calls.length).toBe(reads);
    expect(invoke).toHaveBeenCalledWith("read_agent_log", { path: "C:\\r\\status\\theo.md" });
  });

  it.each([
    ["vide", ""],
    ["absent", null],
  ])("appelle onLine avec undefined au premier poll si le fichier est %s", async (_, text) => {
    invoke.mockResolvedValueOnce(text);
    const onLine = vi.fn();
    const stop = watchStatusLine({ folder: "C:\\r", personId: "theo", onLine }, 1000);

    await vi.advanceTimersByTimeAsync(0);
    expect(onLine).toHaveBeenCalledTimes(1);
    expect(onLine).toHaveBeenCalledWith(undefined);
    stop();
  });

  it("ne signale rien quand la lecture IPC échoue, et garde la ligne précédente", async () => {
    invoke.mockResolvedValueOnce("ligne valide").mockRejectedValueOnce(new Error("ipc"));
    const onLine = vi.fn();
    const stop = watchStatusLine({ folder: "C:\\r", personId: "theo", onLine }, 1000);

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onLine.mock.calls).toEqual([["ligne valide"]]);
    stop();
  });

  it("ne relance pas une lecture tant que la précédente n'a pas répondu", async () => {
    let answer: (text: string) => void = () => {};
    invoke.mockReturnValueOnce(new Promise<string>((resolve) => (answer = resolve)));
    const onLine = vi.fn();
    const stop = watchStatusLine({ folder: "C:\\r", personId: "theo", onLine }, 1000);

    await vi.advanceTimersByTimeAsync(3000);
    expect(invoke).toHaveBeenCalledTimes(1);
    answer("ligne");
    await vi.advanceTimersByTimeAsync(0);
    expect(onLine).toHaveBeenLastCalledWith("ligne");
    stop();
  });
});

describe("stopCardStatus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invoke.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("arrête la relecture de la carte : plus aucune lecture ni signalement après l'arrêt", async () => {
    const updateCard = vi.fn();
    const store = {
      getState: () => ({
        nodes: [{ id: "card", data: { personId: "theo", reviewFolder: "C:\\r" } }],
        updateCard,
      }),
    } as unknown as BoardStore;
    invoke.mockResolvedValue("ligne");
    watchCardStatus(store, "card");
    await vi.advanceTimersByTimeAsync(0);
    expect(updateCard).toHaveBeenCalledWith("card", { statusLine: "ligne" });

    stopCardStatus("card");
    invoke.mockResolvedValue("autre ligne");
    invoke.mockClear();
    updateCard.mockClear();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(invoke).not.toHaveBeenCalled();
    expect(updateCard).not.toHaveBeenCalled();
  });
});

describe("watchCardStatus pour un orchestrateur", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invoke.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("lit le dossier de revue de l'orchestrateur et déduit son personId du titre", async () => {
    const updateCard = vi.fn();
    const store = {
      getState: () => ({
        nodes: [{ id: "orch", data: { title: "Théo", orchestrator: { reviewId: "r1", reviewFolder: "C:\\r", assignedAt: 1 } } }],
        updateCard,
      }),
    } as unknown as BoardStore;
    invoke.mockResolvedValue("écrit plan.json");
    watchCardStatus(store, "orch");
    await vi.advanceTimersByTimeAsync(0);
    expect(invoke).toHaveBeenCalledWith("read_agent_log", { path: "C:\\r\\status\\theo.md" });
    expect(updateCard).toHaveBeenCalledWith("orch", { statusLine: "écrit plan.json" });
    stopCardStatus("orch");
  });
});

describe("testResultLabel", () => {
  it("libelle les cinq états, sans afficher « réussi » pour un test non exécuté ou sans résultat", () => {
    expect(testResultLabel(undefined)).toBeNull();
    expect(testResultLabel({ etat: "reussi" })).toBe("Test réussi");
    expect(testResultLabel({ etat: "echec", motif: "3 tests rouges" })).toBe("Test en échec : 3 tests rouges");
    expect(testResultLabel({ etat: "non_execute", motif: "commande absente" })).toBe("Test non exécuté : commande absente");
    expect(testResultLabel({ etat: "absent" })).toBe("Aucun résultat de test déposé");
    expect(testResultLabel({ etat: "non_execute" })).toBe("Test non exécuté");
    expect(testResultLabel({ etat: "non_execute" })).not.toContain("réussi");
  });
});
