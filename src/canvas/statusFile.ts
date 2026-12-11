import { invoke } from "@tauri-apps/api/core";
import { makePersonId } from "./agentNames";
import type { BoardStore } from "./boardStore";
import type { TestResultView } from "./types";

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
  let busy = false;
  let initialised = false;
  let last: string | undefined;
  const poll = async () => {
    if (busy) return;
    busy = true;
    try {
      let text: string | null;
      try {
        text = await invoke<string | null>("read_agent_log", { path });
      } catch {
        return;
      }
      if (stopped) return;
      const line = lastStatusLine(text ?? "");
      // Le premier poll signale toujours, même une ligne absente : une carte réutilisée garderait sinon l'ancienne.
      if (initialised && line === last) return;
      initialised = true;
      last = line;
      args.onLine(line);
    } finally {
      busy = false;
    }
  };
  void poll();
  const timer = setInterval(() => void poll(), intervalMs);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

const cardWatches = new Map<string, () => void>();

// Suit le statut d'une carte en mission (orchestrateur, dev de correction ou reviewer) et le reporte sur la carte.
// Sans dossier de revue ni personne identifiée, rien n'est suivi.
export function watchCardStatus(store: BoardStore, cardId: string): void {
  stopCardStatus(cardId);
  const node = store.getState().nodes.find((n) => n.id === cardId);
  // L'orchestrateur porte son dossier dans `orchestrator` et, sans personId, s'identifie par son titre (cf. startReviewDispatch).
  const folder = node?.data.orchestrator?.reviewFolder ?? node?.data.reviewFolder;
  const personId =
    node?.data.personId ?? node?.data.reviewer ?? (node?.data.orchestrator ? makePersonId(node.data.title) : undefined);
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

// Libellé de l'état structuré d'un test : jamais « réussi » pour un test non exécuté ou sans résultat lisible.
export function testResultLabel(result: TestResultView | undefined): string | null {
  if (!result) return null;
  const motif = result.motif?.trim() ? ` : ${result.motif}` : "";
  switch (result.etat) {
    case "reussi":
      return "Test réussi";
    case "echec":
      return `Test en échec${motif}`;
    case "non_execute":
      return `Test non exécuté${motif}`;
    case "absent":
      return "Aucun résultat de test déposé";
  }
}
