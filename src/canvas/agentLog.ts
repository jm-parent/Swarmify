import { invoke } from "@tauri-apps/api/core";
import type { BoardStore } from "./boardStore";
import type { BoardNode } from "./types";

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

// Fire-and-forget comme logAgentLine : un journal qui ne s'efface pas ne bloque jamais le retrait de la carte.
export function forgetPersonLog(workspaceId: string, personId: string): void {
  agentLogPath(workspaceId, personId)
    .then((path) => invoke("delete_agent_log", { path }))
    .catch((err: unknown) => console.warn(`Journal de ${personId} : suppression impossible.`, err));
}

// Passe une carte « en mission » à « libre » et journalise la transition. Sans effet sinon : une mission ne se libère qu'une fois.
export function freeCard(store: BoardStore, cardId: string, reason: string): void {
  const node = store.getState().nodes.find((n) => n.id === cardId);
  if (!node || node.data.assignment !== "en mission") return;
  store.getState().updateCard(cardId, { assignment: "libre" });
  if (node.data.personId) logAgentLine(store.getState().workspaceId, node.data.personId, `→ libre (${reason})`);
}

// Passe une carte « libre » à « en mission » et journalise la transition.
export function takeCard(store: BoardStore, cardId: string, reason: string): void {
  const node = store.getState().nodes.find((n) => n.id === cardId);
  if (!node || node.data.assignment === "en mission") return;
  store.getState().updateCard(cardId, { assignment: "en mission" });
  if (node.data.personId) logAgentLine(store.getState().workspaceId, node.data.personId, `→ en mission (${reason})`);
}

type CardData = BoardNode["data"];

// Données des cartes libres avant un lot : un lot réaffecte ces cartes sans les créer.
export function snapshotFreeCards(store: BoardStore): Map<string, CardData> {
  const free = new Map<string, CardData>();
  for (const node of store.getState().nodes) if (node.type === "agent" && node.data.assignment === "libre") free.set(node.id, node.data);
  return free;
}

// Après l'échec d'un lot : chaque carte libre réaffectée par ce lot revient à son état d'avant (libre, sans lancement en attente).
// Les clés ajoutées par la réaffectation sont effacées, pour qu'un doublon de reviewer ne reste pas attaché à la revue.
export function restoreFreeCards(store: BoardStore, snapshot: ReadonlyMap<string, CardData>, reason: string): void {
  for (const node of store.getState().nodes) {
    const before = snapshot.get(node.id);
    if (!before || node.data.assignment !== "en mission") continue;
    const cleared = Object.fromEntries(Object.keys(node.data).map((key) => [key, undefined])) as Partial<CardData>;
    store.getState().updateCard(node.id, { ...cleared, ...before });
    if (node.data.personId) logAgentLine(store.getState().workspaceId, node.data.personId, `→ libre (${reason})`);
  }
}
