import type { CardSignal } from "../boardStore";
import type { BoardNode } from "../types";

export type SupervisionGroup = "waiting" | "active" | "error";

export interface SupervisionEntry {
  cardId: string;
  title: string;
  group: SupervisionGroup;
  // Groupe de canevas dont l'agent est membre ; `null` s'il n'appartient à aucun groupe.
  groupId: string | null;
  groupTitle: string | null;
}

export interface SupervisionResult {
  counts: { active: number; waiting: number; error: number };
  entries: SupervisionEntry[];
}

const GROUP_ORDER: Record<SupervisionGroup, number> = {
  waiting: 0,
  active: 1,
  error: 2,
};

// `launchedAt` is optional: when a card has no entry, no launch filter applies.
// Sans hooks installés (`hooksEnabled` faux), aucune carte n'est en attente, même avec un état « waiting » résiduel.
export function deriveSupervision(
  cards: BoardNode[],
  signals: Record<string, CardSignal>,
  launchedAt?: Record<string, number>,
  hooksEnabled = true,
): SupervisionResult {
  const counts = { active: 0, waiting: 0, error: 0 };
  const entries: SupervisionEntry[] = [];
  const groupTitles = new Map(cards.filter((c) => c.type === "group").map((c) => [c.id, c.data.title]));

  for (const card of cards) {
    if (card.type !== "agent") continue;

    const signal = usableSignal(card.id, signals, launchedAt);
    const group = agentSupervisionState(card, signal, hooksEnabled);
    if (group === "idle") continue;

    counts[group] += 1;
    const groupId = card.parentId ?? null;
    entries.push({
      cardId: card.id,
      title: card.data.title,
      group,
      groupId,
      groupTitle: groupId === null ? null : (groupTitles.get(groupId) ?? null),
    });
  }

  entries.sort(
    (a, b) =>
      GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
      (a.title < b.title ? -1 : a.title > b.title ? 1 : 0),
  );

  return { counts, entries };
}

export function usableSignal(
  cardId: string,
  signals: Record<string, CardSignal>,
  launchedAt?: Record<string, number>,
): CardSignal | undefined {
  const signal = signals[cardId];
  if (!signal) return undefined;
  const launch = launchedAt?.[cardId];
  if (launch !== undefined && signal.at < launch) return undefined;
  return signal;
}

// `signal` doit être le signal utilisable (cf. `usableSignal`). `idle` désigne un agent qui n'appartient à aucun groupe.
export function agentSupervisionState(
  card: BoardNode,
  signal: CardSignal | undefined,
  hooksEnabled: boolean,
): SupervisionGroup | "idle" {
  const status = card.data.status;
  // Un signal résiduel ne compte que pour une carte en cours : une carte arrêtée n'attend plus rien.
  const awaiting = status === "waiting" || (status === "running" && signal?.state === "waiting");
  if (hooksEnabled && awaiting) return "waiting";
  if (status === "error") return "error";
  if (status === "running") return "active";
  return "idle";
}
