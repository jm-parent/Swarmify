import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { agentLogPath, forgetPersonLog, logAgentLine, reviveRetiredLog } from "./agentLog";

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

describe("journal d'une personne retirée", () => {
  const logPath = (workspaceId: string) => `C:\\data\\workspaces\\${workspaceId}\\logs\\leo.log`;

  it("ne recrée pas le journal pour une ligne journalisée après le retrait", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) =>
      command === "agent_log_path" ? logPath("ws-retire") : undefined,
    );
    forgetPersonLog("ws-retire", "leo");
    logAgentLine("ws-retire", "leo", "→ libre (commit)");

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(invoke).toHaveBeenCalledWith("delete_agent_log", { path: logPath("ws-retire") });
    expect(invoke).not.toHaveBeenCalledWith("append_agent_log", expect.anything());
  });

  it("journalise à nouveau après reviveRetiredLog", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) =>
      command === "agent_log_path" ? logPath("ws-revive") : undefined,
    );
    forgetPersonLog("ws-revive", "leo");
    reviveRetiredLog("ws-revive", "leo");
    logAgentLine("ws-revive", "leo", "→ en mission (dispatch)");

    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("append_agent_log", {
        path: logPath("ws-revive"),
        text: expect.stringContaining("→ en mission (dispatch)"),
      }),
    );
  });

  it("attend la suppression en vol avant d'écrire dans le nouveau journal", async () => {
    let finishDelete: () => void = () => {};
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "agent_log_path") return logPath("ws-order");
      if (command === "delete_agent_log") await new Promise<void>((resolve) => (finishDelete = () => resolve()));
      return undefined;
    });
    forgetPersonLog("ws-order", "leo");
    reviveRetiredLog("ws-order", "leo");
    logAgentLine("ws-order", "leo", "→ libre (commit)");

    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("delete_agent_log", { path: logPath("ws-order") }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(invoke).not.toHaveBeenCalledWith("append_agent_log", expect.anything());

    finishDelete();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("append_agent_log", expect.anything()));
    const commands = vi.mocked(invoke).mock.calls.map(([command]) => command);
    expect(commands.indexOf("delete_agent_log")).toBeLessThan(commands.indexOf("append_agent_log"));
  });
});
