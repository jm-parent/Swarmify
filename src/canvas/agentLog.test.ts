import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { agentLogPath, logAgentLine } from "./agentLog";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => "C:\\data\\workspaces\\ws\\logs\\leo.log"),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("agentLogPath", () => {
  it("résout le chemin une seule fois par workspace et personne", async () => {
    vi.mocked(invoke).mockResolvedValueOnce("C:\\data\\workspaces\\ws-cache\\logs\\leo.log");
    const first = await agentLogPath("ws-cache", "leo");
    const second = await agentLogPath("ws-cache", "leo");

    expect(first).toBe("C:\\data\\workspaces\\ws-cache\\logs\\leo.log");
    expect(second).toBe(first);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("agent_log_path", { workspaceId: "ws-cache", personId: "leo" });
  });

  it("oublie l'échec pour réessayer à la résolution suivante", async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error("workspace inconnu"));
    await expect(agentLogPath("ws-fail", "leo")).rejects.toThrow("workspace inconnu");

    await agentLogPath("ws-fail", "leo");
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});

describe("logAgentLine", () => {
  it("écrit une ligne horodatée dans le journal de la personne", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) =>
      command === "agent_log_path" ? "C:\\data\\workspaces\\ws-line\\logs\\leo.log" : undefined,
    );
    logAgentLine("ws-line", "leo", "→ en mission (test)");

    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("append_agent_log", {
        path: "C:\\data\\workspaces\\ws-line\\logs\\leo.log",
        text: expect.stringMatching(/^\[\d{4}-\d{2}-\d{2}T[^\]]+\] → en mission \(test\)\n$/),
      }),
    );
  });

  it("avale l'échec d'écriture et le signale dans la console", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "agent_log_path") return "C:\\data\\workspaces\\ws-warn\\logs\\leo.log";
      throw new Error("disque plein");
    });
    expect(() => logAgentLine("ws-warn", "leo", "→ libre (commit)")).not.toThrow();

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    warn.mockRestore();
  });
});
