import { describe, expect, it } from "vitest";
import { buildLaunch } from "./launch";

const base = { cwd: "C:\\projet", sessionId: "abc" };

describe("buildLaunch", () => {
  it("lance Claude Code avec un identifiant de session à la première exécution", () => {
    const spec = buildLaunch({ ...base, shell: "powershell", preset: "claude" }, false);
    expect(spec).toEqual({
      file: "powershell.exe",
      args: ["-NoLogo", "-NoExit", "-Command", "claude --session-id abc --model claude-haiku-5.5"],
    });
  });

  it("reprend la session Claude Code existante", () => {
    const spec = buildLaunch({ ...base, shell: "cmd", preset: "claude" }, true);
    expect(spec.args).toEqual(["/k", "claude --resume abc"]);
  });

  it("utilise l'option de reprise de Copilot CLI", () => {
    const spec = buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, true);
    expect(spec.args[spec.args.length - 1]).toBe("copilot --resume=abc");
  });

  it("lance Copilot CLI en Haiku 5.5 à la première exécution, sans le forcer à la reprise", () => {
    const created = buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, false);
    expect(created.args[created.args.length - 1]).toBe("copilot --session-id=abc --model claude-haiku-5.5");
    const resumed = buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, true);
    expect(resumed.args[resumed.args.length - 1]).toBe("copilot --resume=abc");
  });

  it("ouvre WSL sans commande quand le preset est shell", () => {
    const spec = buildLaunch({ ...base, shell: "wsl", preset: "shell" }, false);
    expect(spec).toEqual({ file: "wsl.exe", args: [] });
  });

  it("borne l'orchestrateur Copilot à son dossier de revue, en autopilot, avec git diff, log, show et rev-parse en lecture seule", () => {
    const scope = { reviewFolder: "C:\\rev\\r1", repoFolder: "C:\\repo" };
    const spec = buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, false, scope);
    const command = spec.args[spec.args.length - 1];
    expect(command).toBe(
      'copilot --session-id=abc --model claude-haiku-5.5 --autopilot --no-ask-user --allow-all-paths ' +
        '--add-dir "C:\\rev\\r1" --allow-tool=read --allow-tool="write(C:\\rev\\r1\\**)" ' +
        '--deny-tool="write(C:\\repo\\**)" --deny-tool="write(C:\\rev\\r1\\worktree\\**)" ' +
        '--allow-tool="shell(git diff:*)" --allow-tool="shell(git log:*)" ' +
        '--allow-tool="shell(git show:*)" --allow-tool="shell(git rev-parse:*)"',
    );
  });

  it("donne le shell au dev, sauf git push", () => {
    const scope = { reviewFolder: "C:\\rev\\r1", repoFolder: "C:\\repo", shell: true };
    const spec = buildLaunch({ ...base, shell: "powershell", preset: "copilot" }, false, scope);
    const command = spec.args[spec.args.length - 1];
    expect(command).toContain("--allow-tool=shell");
    expect(command).toContain('--deny-tool="shell(git push)"');
    expect(command).not.toContain("--deny-tool=shell ");
  });
});
