import type { CardSignal } from "../boardStore";
import type { BoardNode } from "../types";

export type SupervisionGroup = "waiting" | "active" | "background" | "error";

export interface SupervisionEntry {
  cardId: string;
  title: string;
  group: SupervisionGroup;
}

export interface SupervisionResult {
  counts: { active: number; background: number; waiting: number };
  entries: SupervisionEntry[];
}

const GROUP_ORDER: Record<SupervisionGroup, number> = {
  waiting: 0,
  active: 1,
  background: 2,
  error: 3,
};

// `launchedAt` is optional: when a card has no entry, no launch filter applies.
// Sans hooks installés (`hooksEnabled` faux), aucune carte n'est en attente, même avec un état « waiting » résiduel.
export function deriveSupervision(
  cards: BoardNode[],
  focusedCardId: string | null,
  signals: Record<string, CardSignal>,
  launchedAt?: Record<string, number>,
  hooksEnabled = true,
): SupervisionResult {
  const counts = { active: 0, background: 0, waiting: 0 };
  const entries: SupervisionEntry[] = [];

  for (const card of cards) {
    if (card.type !== "agent") continue;

    const signal = usableSignal(card.id, signals, launchedAt);
    const group = classify(card, focusedCardId, signal, hooksEnabled);
    if (group === null) continue;

    if (group !== "error") counts[group] += 1;
    entries.push({ cardId: card.id, title: card.data.title, group });
  }

  entries.sort(
    (a, b) =>
      GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
      (a.title < b.title ? -1 : a.title > b.title ? 1 : 0),
  );

  return { counts, entries };
}

function usableSignal(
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

function classify(
  card: BoardNode,
  focusedCardId: string | null,
  signal: CardSignal | undefined,
  hooksEnabled: boolean,
): SupervisionGroup | null {
  const status = card.data.status;
  if (hooksEnabled && (signal?.state === "waiting" || status === "waiting")) return "waiting";
  if (status === "error") return "error";
  if (status === "running" && card.id === focusedCardId) return "active";
  if (status === "running") return "background";
  return null;
}
