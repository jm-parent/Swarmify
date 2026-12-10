import { invoke } from "@tauri-apps/api/core";
import type { BoardStore } from "./boardStore";

// Fichier `status/<personId>.md` du dossier de revue ou de cycle (file-contracts §1).
export function statusFilePath(folder: string, personId: string): string {
  const sep = folder.includes("\\") ? "\\" : "/";
  return `${folder}${sep}status${sep}${personId}.md`;
}

// La dernière ligne non vide du fichier est la statusLine ; un fichier vide ou absent n'en donne aucune.
export function lastStatusLine(text: string): string | undefined {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return lines.length > 0 ? lines[lines.length - 1] : undefined;
}

// Relit le fichier de statut à intervalle régulier. onLine n'est appelé qu'au changement de ligne.
export function watchStatusLine(
  args: { folder: string; personId: string; onLine: (line: string | undefined) => void },
  intervalMs = 2000,
): () => void {
  const path = statusFilePath(args.folder, args.personId);
  let stopped = false;
  let last: string | undefined;
  const poll = async () => {
    const text = await invoke<string | null>("read_agent_log", { path }).catch(() => null);
    if (stopped) return;
    const line = lastStatusLine(text ?? "");
    if (line === last) return;
    last = line;
    args.onLine(line);
  };
  void poll();
  const timer = setInterval(() => void poll(), intervalMs);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

const cardWatches = new Map<string, () => void>();

// Suit le statut d'une carte en mission (dev de correction ou reviewer) et le reporte sur la carte.
// Sans dossier de revue ni personne identifiée, rien n'est suivi.
export function watchCardStatus(store: BoardStore, cardId: string): void {
  stopCardStatus(cardId);
  const node = store.getState().nodes.find((n) => n.id === cardId);
  const personId = node?.data.personId ?? node?.data.reviewer;
  const folder = node?.data.reviewFolder;
  if (!folder || !personId) return;
  cardWatches.set(
    cardId,
    watchStatusLine({
      folder,
      personId,
      onLine: (statusLine) => store.getState().updateCard(cardId, { statusLine }),
    }),
  );
}

export function stopCardStatus(cardId: string): void {
  cardWatches.get(cardId)?.();
  cardWatches.delete(cardId);
}
