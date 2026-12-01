import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hooksStatus, installHooks, uninstallHooks, type HooksReport } from "./hookConfig";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

const report: HooksReport = {
  claude: "ok",
  codex: "skipped",
  copilot: "skipped",
  messages: ["Claude Code : hooks installés"],
};

describe("hookConfig", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it("installHooks appelle install_hooks sans argument et renvoie le rapport", async () => {
    vi.mocked(invoke).mockResolvedValue(report);

    await expect(installHooks()).resolves.toEqual(report);
    expect(vi.mocked(invoke).mock.calls).toStrictEqual([["install_hooks"]]);
  });

  it("uninstallHooks appelle uninstall_hooks sans argument et renvoie le rapport", async () => {
    vi.mocked(invoke).mockResolvedValue({ ...report, claude: "error" });

    await expect(uninstallHooks()).resolves.toEqual({ ...report, claude: "error" });
    expect(vi.mocked(invoke).mock.calls).toStrictEqual([["uninstall_hooks"]]);
  });

  it("hooksStatus appelle hooks_status sans argument et renvoie l'état", async () => {
    vi.mocked(invoke).mockResolvedValue({ enabled: true });

    await expect(hooksStatus()).resolves.toEqual({ enabled: true });
    expect(vi.mocked(invoke).mock.calls).toStrictEqual([["hooks_status"]]);
  });
});
