import type { CardSignal } from "../boardStore";
import { cleAlerte, type AlerteKind, type CorrectionRecord } from "../reviews/correction/types";
import type { BoardNode } from "../types";

export type SupervisionGroup = "waiting" | "active" | "error";

export interface SupervisionEntry {
  // `null` pour une alerte de correction, qui n'est pas une carte.
  cardId: string | null;
  title: string;
  group: SupervisionGroup;
  // Groupe de canevas dont l'agent est membre ; `null` s'il n'appartient à aucun groupe.
  groupId: string | null;
  groupTitle: string | null;
  // Présent seulement pour une alerte de correction (FR-025, FR-026).
  alerte?: { reviewId: string; kind: AlerteKind; agent?: string };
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
// Les alertes de correction ouvertes sont en attente quel que soit l'état des hooks : elles ne viennent pas des hooks.
export function deriveSupervision(
  cards: BoardNode[],
  signals: Record<string, CardSignal>,
  launchedAt?: Record<string, number>,
  hooksEnabled = true,
  corrections: CorrectionRecord[] = [],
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

  for (const correction of corrections) {
    const acquittees = new Set(correction.alertesAcquittees ?? []);
    for (const alerte of correction.alertes ?? []) {
      // Une décision répondue reste persistée jusqu'à la relance : elle n'attend plus rien.
      if (alerte.kind === "decision" && alerte.reponse !== undefined) continue;
      // Une alerte acquittée depuis le bandeau sort du décompte sans être supprimée de la correction.
      if (acquittees.has(cleAlerte(alerte, correction.reviewId))) continue;
      counts.waiting += 1;
      entries.push({
        cardId: null,
        title: alerte.message,
        group: "waiting",
        groupId: null,
        groupTitle: null,
        alerte: { reviewId: correction.reviewId, kind: alerte.kind, agent: alerte.agent },
      });
    }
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
