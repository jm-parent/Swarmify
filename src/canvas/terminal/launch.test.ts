import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";
import { buildLaunch } from "./launch";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

const base = { cwd: "C:\\projet", sessionId: "abc" };

describe("buildLaunch", () => {
  it("lance Claude Code avec un identifiant de session à la première exécution", async () => {
    const spec = await buildLaunch({ ...base, shell: "powershell", preset: "claude" }, false);
    expect(spec).toEqual({
      file: "powershell.exe",
      args: ["-NoLogo", "-NoExit", "-Command", "claude --session-id abc --model claude-haiku-5.5"],
    });
  });

  it("reprend la session Claude Code existante", async () => {
    const spec = await buildLaunch({ ...base, shell: "cmd", preset: "claude" }, true);
    expect(spec.args).toEqual(["/k", "claude --resume abc"]);
  });

  it("utilise l'option de reprise de Copilot CLI", async () => {
    const spec = await buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, true);
    expect(spec.args[spec.args.length - 1]).toBe("copilot --resume=abc");
  });

  it("lance Copilot CLI en Haiku 5.5 à la première exécution, sans le forcer à la reprise", async () => {
    const created = await buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, false);
    expect(created.args[created.args.length - 1]).toBe("copilot --session-id=abc --model claude-haiku-5.5");
    const resumed = await buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, true);
    expect(resumed.args[resumed.args.length - 1]).toBe("copilot --resume=abc");
  });

  it("lance l'orchestrateur sur le modèle enregistré dans les réglages", async () => {
    vi.mocked(invoke).mockResolvedValueOnce("claude-opus-5.5");
    const scope = { reviewFolder: "C:\\rev\\r1", repoFolder: "C:\\repo", orchestrator: true };
    const spec = await buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, false, scope);
    expect(spec.args[spec.args.length - 1]).toContain("copilot --session-id=abc --model claude-opus-5.5 --autopilot");
  });

  it("lance l'orchestrateur sur Sonnet 5.5 si le réglage ne se lit pas", async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error("indisponible"));
    const scope = { reviewFolder: "C:\\rev\\r1", repoFolder: "C:\\repo", orchestrator: true };
    const spec = await buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, false, scope);
    expect(spec.args[spec.args.length - 1]).toContain("copilot --session-id=abc --model claude-sonnet-5.5 --autopilot");
  });

  it("garde Haiku 5.5 pour une recrue, même quand un modèle d'orchestrateur est enregistré", async () => {
    const scope = { reviewFolder: "C:\\rev\\r1", repoFolder: "C:\\repo" };
    const spec = await buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, false, scope);
    expect(spec.args[spec.args.length - 1]).toContain("copilot --session-id=abc --model claude-haiku-5.5 --autopilot");
  });

  it("lance Claude Code de l'orchestrateur sur le modèle enregistré, et une recrue sur Haiku 5.5", async () => {
    vi.mocked(invoke).mockResolvedValueOnce("claude-opus-5.5");
    const orchestratorScope = { reviewFolder: "C:\\rev\\r1", repoFolder: "C:\\repo", orchestrator: true };
    const orchestrator = await buildLaunch({ ...base, shell: "powershell", preset: "claude" }, false, orchestratorScope);
    expect(orchestrator.args[orchestrator.args.length - 1]).toBe("claude --session-id abc --model claude-opus-5.5");
    const recruitScope = { reviewFolder: "C:\\rev\\r1", repoFolder: "C:\\repo" };
    const recruit = await buildLaunch({ ...base, shell: "powershell", preset: "claude" }, false, recruitScope);
    expect(recruit.args[recruit.args.length - 1]).toBe("claude --session-id abc --model claude-haiku-5.5");
  });

  it("ouvre WSL sans commande quand le preset est shell", async () => {
    const spec = await buildLaunch({ ...base, shell: "wsl", preset: "shell" }, false);
    expect(spec).toEqual({ file: "wsl.exe", args: [] });
  });

  it("borne un reviewer Copilot à son dossier de revue, en autopilot, avec git diff, log, show et rev-parse en lecture seule", async () => {
    const scope = { reviewFolder: "C:\\rev\\r1", repoFolder: "C:\\repo" };
    const spec = await buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, false, scope);
    const command = spec.args[spec.args.length - 1];
    expect(command).toBe(
      'copilot --session-id=abc --model claude-haiku-5.5 --autopilot --no-ask-user --allow-all-paths ' +
        '--add-dir "C:\\rev\\r1" --allow-tool=read --allow-tool="write(C:\\rev\\r1\\**)" ' +
        '--deny-tool="write(C:\\repo\\**)" --deny-tool="write(C:\\rev\\r1\\worktree\\**)" ' +
        '--allow-tool="shell(git diff:*)" --allow-tool="shell(git log:*)" ' +
        '--allow-tool="shell(git show:*)" --allow-tool="shell(git rev-parse:*)"',
    );
  });

  it("donne le shell au dev, sauf git push", async () => {
    const scope = { reviewFolder: "C:\\rev\\r1", repoFolder: "C:\\repo", shell: true };
    const spec = await buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, false, scope);
    const command = spec.args[spec.args.length - 1];
    expect(command).toContain("--allow-tool=shell");
    expect(command).toContain('--deny-tool="shell(git push)"');
    expect(command).not.toContain("--deny-tool=shell ");
  });
});
