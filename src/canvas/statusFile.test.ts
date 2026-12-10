import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lastStatusLine, statusFilePath, watchStatusLine } from "./statusFile";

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
    expect(onLine).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(onLine).toHaveBeenCalledWith("lit le diff");
    await vi.advanceTimersByTimeAsync(1000);
    expect(onLine).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onLine).toHaveBeenCalledTimes(2);
    expect(onLine).toHaveBeenLastCalledWith("écrit le findings");

    stop();
    const reads = invoke.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(invoke.mock.calls.length).toBe(reads);
    expect(invoke).toHaveBeenCalledWith("read_agent_log", { path: "C:\\r\\status\\theo.md" });
  });
});
