import { DEFAULT_ORCHESTRATOR_MODEL, loadOrchestratorModel } from "../../settings/orchestratorModelConfig";

export type ShellKind = "powershell" | "cmd" | "wsl" | "gitbash";
export type AgentPreset = "shell" | "claude" | "codex" | "copilot";

export interface TerminalConfig {
  shell: ShellKind;
  preset: AgentPreset;
  cwd: string;
  sessionId: string;
}

export interface LaunchSpec {
  file: string;
  args: string[];
}

const GIT_BASH = "C:\\Program Files\\Git\\bin\\bash.exe";

const DEFAULT_AGENT_MODEL = "claude-haiku-5.5";

// Périmètre d'un orchestrateur ou d'un reviewer : lecture partout, écriture seulement dans le dossier de revue.
export interface OrchestratorScope {
  reviewFolder: string;
  repoFolder: string;
  // Dev de correction : il committe et lance les tests, donc le shell est ouvert sauf le push.
  shell?: boolean;
  // Orchestrateur : son modèle vient du réglage (FR-018), les autres périmètres restent sur le modèle des recrues.
  orchestrator?: boolean;
}

// Lu à chaque lancement : un changement de réglage vaut pour le prochain lancement. Un échec de lecture donne le défaut.
async function orchestratorModel(): Promise<string> {
  return loadOrchestratorModel().catch(() => DEFAULT_ORCHESTRATOR_MODEL);
}

// Les règles --deny-tool l'emportent sur les --allow-tool : le dépôt et le worktree restent en lecture seule.
// --autopilot et --allow-all-paths évitent toute question à l'utilisateur ; les deny ferment l'écriture hors dossier de revue.
// Les règles write(chemin) ne couvrent pas les commandes shell : un git commit du dev n'est pas bloqué par le deny du dépôt.
// Hors dev, aucun refus shell global : il annulerait les autorisations git diff/log/show/rev-parse. En autopilote, le reste du shell est refusé faute d'autorisation.
function copilotScopeFlags(scope: OrchestratorScope): string {
  const { reviewFolder, repoFolder, shell } = scope;
  return [
    "--autopilot",
    "--no-ask-user",
    "--allow-all-paths",
    `--add-dir "${reviewFolder}"`,
    "--allow-tool=read",
    `--allow-tool="write(${reviewFolder}\\**)"`,
    `--deny-tool="write(${repoFolder}\\**)"`,
    `--deny-tool="write(${reviewFolder}\\worktree\\**)"`,
    ...(shell
      ? ["--allow-tool=shell", `--deny-tool="shell(git push)"`]
      : [
          `--allow-tool="shell(git diff:*)"`,
          `--allow-tool="shell(git log:*)"`,
          `--allow-tool="shell(git show:*)"`,
          `--allow-tool="shell(git rev-parse:*)"`,
        ]),
  ].join(" ");
}

// Commande de l'agent. Codex n'expose pas d'identifiant de session à la création :
// la reprise passe par « codex resume --last ». Le modèle n'est imposé qu'à la création, pas à la reprise.
async function agentCommand(config: TerminalConfig, resume: boolean, scope?: OrchestratorScope): Promise<string | undefined> {
  const { preset, sessionId } = config;
  switch (preset) {
    case "shell":
      return undefined;
    case "claude": {
      if (resume) return `claude --resume ${sessionId}`;
      const model = scope?.orchestrator ? await orchestratorModel() : DEFAULT_AGENT_MODEL;
      return `claude --session-id ${sessionId} --model ${model}`;
    }
    case "copilot": {
      const model = scope?.orchestrator ? await orchestratorModel() : DEFAULT_AGENT_MODEL;
      const base = resume ? `copilot --resume=${sessionId}` : `copilot --session-id=${sessionId} --model ${model}`;
      return scope ? `${base} ${copilotScopeFlags(scope)}` : base;
    }
    case "codex":
      return resume ? "codex resume --last" : "codex";
  }
}

// Enveloppe la commande dans le shell choisi. Sans commande, le shell reste ouvert.
export async function buildLaunch(config: TerminalConfig, resume: boolean, scope?: OrchestratorScope): Promise<LaunchSpec> {
  const command = await agentCommand(config, resume, scope);
  switch (config.shell) {
    case "powershell":
      return command
        ? { file: "powershell.exe", args: ["-NoLogo", "-NoExit", "-Command", command] }
        : { file: "powershell.exe", args: [] };
    case "cmd":
      return command ? { file: "cmd.exe", args: ["/k", command] } : { file: "cmd.exe", args: [] };
    case "wsl":
      return command
        ? { file: "wsl.exe", args: ["--", "bash", "-lc", `${command}; exec bash`] }
        : { file: "wsl.exe", args: [] };
    case "gitbash":
      return command
        ? { file: GIT_BASH, args: ["-lc", `${command}; exec bash`] }
        : { file: GIT_BASH, args: ["--login", "-i"] };
  }
}
