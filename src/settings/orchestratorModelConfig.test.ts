import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadOrchestratorModel, saveOrchestratorModel } from "./orchestratorModelConfig";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

describe("orchestratorModelConfig", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it("renvoie Sonnet 5.5 quand rien n'est enregistré", async () => {
    vi.mocked(invoke).mockResolvedValue(null);

    await expect(loadOrchestratorModel()).resolves.toBe("claude-sonnet-5.5");
    expect(vi.mocked(invoke).mock.calls).toStrictEqual([["get_orchestrator_model"]]);
  });

  it("relit le modèle enregistré", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(undefined).mockResolvedValueOnce("claude-opus-5.5");

    await saveOrchestratorModel("claude-opus-5.5");

    expect(vi.mocked(invoke).mock.calls[0]).toStrictEqual(["set_orchestrator_model", { model: "claude-opus-5.5" }]);
    await expect(loadOrchestratorModel()).resolves.toBe("claude-opus-5.5");
  });

  it("retombe sur Sonnet 5.5 pour une valeur inconnue", async () => {
    vi.mocked(invoke).mockResolvedValue("gpt-inconnu");

    await expect(loadOrchestratorModel()).resolves.toBe("claude-sonnet-5.5");
  });
});
