import type { CardSignal } from "../boardStore";
import type { BoardNode } from "../types";

export type ReviewerStatus = "running" | "finished" | "error";

// Un signal `idle` antérieur à spawnedAt appartient au lancement précédent : il est ignoré.
export function reviewerStatus(
  card: Pick<BoardNode, "id" | "data">,
  signals: Record<string, CardSignal>,
  findingsExist: boolean,
): ReviewerStatus {
  const { spawnedAt } = card.data;
  const signal = signals[card.id];
  if (spawnedAt === undefined || !signal || signal.state !== "idle" || signal.at < spawnedAt) {
    return "running";
  }
  return findingsExist ? "finished" : "error";
}
