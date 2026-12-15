import type { CardSignal } from "../boardStore";
import type { BoardNode } from "../types";

export type ReviewerStatus = "running" | "finished" | "error";

// Fin sans erreur du processus lancé pour ce reviewer (non antérieure à son lancement courant).
export function exitedCleanly(card: Pick<BoardNode, "data">): boolean {
  const { spawnedAt, exitedAt } = card.data;
  return spawnedAt !== undefined && exitedAt !== undefined && exitedAt >= spawnedAt;
}

// Un signal `idle` antérieur à spawnedAt appartient au lancement précédent : il est ignoré.
// Un processus terminé sans erreur ne répondra plus : son résultat ne dépend que des findings.
export function reviewerStatus(
  card: Pick<BoardNode, "id" | "data">,
  signals: Record<string, CardSignal>,
  findingsExist: boolean,
): ReviewerStatus {
  if (exitedCleanly(card)) return findingsExist ? "finished" : "error";
  const { spawnedAt } = card.data;
  const signal = signals[card.id];
  if (spawnedAt === undefined || !signal || signal.state !== "idle" || signal.at < spawnedAt) {
    return "running";
  }
  return findingsExist ? "finished" : "error";
}
