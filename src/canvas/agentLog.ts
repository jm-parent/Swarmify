import { invoke } from "@tauri-apps/api/core";

// Une résolution de agent_log_path par personne ; un échec retire l'entrée, il sera réessayé.
const logPaths = new Map<string, Promise<string>>();

export function agentLogPath(workspaceId: string, personId: string): Promise<string> {
  const key = `${workspaceId}/${personId}`;
  let path = logPaths.get(key);
  if (!path) {
    path = invoke<string>("agent_log_path", { workspaceId, personId }).catch((err: unknown) => {
      logPaths.delete(key);
      throw err;
    });
    logPaths.set(key, path);
  }
  return path;
}

// Fire-and-forget : un échec d'écriture reste dans la console et ne remonte jamais au dispatch.
export function logAgentLine(workspaceId: string, personId: string, line: string): void {
  const text = `[${new Date().toISOString()}] ${line}\n`;
  agentLogPath(workspaceId, personId)
    .then((path) => invoke("append_agent_log", { path, text }))
    .catch((err: unknown) => console.warn(`Journal de ${personId} : écriture impossible.`, err));
}
