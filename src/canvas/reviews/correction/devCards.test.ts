import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";
import { observeTurn, recordDevResults, resultsFolder, turnTimedOut } from "./devCards";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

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

    expect(invoke).toHaveBeenCalledWith("record_task_result", {
      workspaceId: "ws",
      reviewId: "rev-1",
      result: { taskId: "tache-c1", agent: "Dev 1", state: "échec", commitSha: null },
    });
  });
});
