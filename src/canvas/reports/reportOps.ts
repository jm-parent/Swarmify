import { invoke } from "@tauri-apps/api/core";
import { MarkerType, type Edge, type XYPosition } from "@xyflow/react";
import { errorMessage } from "../images";
import { toReportContent, toReview, type RawReport, type ReviewRecord } from "../persistence";
import type { BoardNode, ReportContent, ReviewData, ReviewState } from "../types";

export const REPORT_CARD_GAP = 12;
export const REPORT_CARD_SIZE = { width: 360, height: 320 };

type ReviewWithoutReport = Omit<ReviewData, "report">;

// La review est close côté Rust mais sa relecture a échoué : le message doit le dire.
export class ReviewReloadError extends Error {
  constructor(cause: unknown) {
    super(`Review close ; relecture impossible : ${errorMessage(cause)}`);
    this.name = "ReviewReloadError";
  }
}

// Clôt la review côté Rust, puis relit la review : l'appelant la reporte telle quelle sur la carte.
export async function closeReview(workspaceId: string, reviewId: string): Promise<ReviewData> {
  await invoke("close_review", { workspaceId, reviewId });
  let read: { review: ReviewRecord; report: RawReport };
  try {
    read = await invoke<{ review: ReviewRecord; report: RawReport }>("read_review_report", { workspaceId, reviewId });
  } catch (err) {
    throw new ReviewReloadError(err);
  }
  return { ...toReview(read.review), report: toReportContent(read.report) };
}

function outputOf(group: BoardNode): XYPosition {
  return { x: group.position.x + (group.width ?? 0), y: group.position.y + (group.height ?? 0) / 2 };
}

// Index 0 = la carte la plus récente, la plus proche de la sortie du groupe.
function slotPosition(group: BoardNode, index: number): XYPosition {
  const output = outputOf(group);
  return {
    x: output.x + REPORT_CARD_GAP,
    y: output.y + index * (REPORT_CARD_SIZE.height + REPORT_CARD_GAP),
  };
}

function isReportOf(node: BoardNode, groupId: string): boolean {
  return node.type === "pr-report" && node.data.review?.groupId === groupId;
}

export function createReportCard(group: BoardNode, review: ReviewWithoutReport, report: ReportContent): BoardNode {
  return {
    id: crypto.randomUUID(),
    type: "pr-report",
    position: slotPosition(group, 0),
    width: REPORT_CARD_SIZE.width,
    height: REPORT_CARD_SIZE.height,
    selected: false,
    data: {
      title: "Rapport de revue",
      status: "idle",
      collapsed: false,
      review: { ...review, report },
    },
  };
}

// `cards` est ordonné de la plus récente à la plus ancienne : la nouvelle carte va en premier.
export function stackReportCards(group: BoardNode, cards: BoardNode[]): BoardNode[] {
  return cards.map((card, index) => ({ ...card, position: slotPosition(group, index) }));
}

// `skip` : cartes dont la position est déjà gérée par React Flow (sélectionnées pendant un glissement).
export function followReportCards(
  nodes: BoardNode[],
  groupId: string,
  delta: XYPosition,
  skip: ReadonlySet<string> = new Set(),
): BoardNode[] {
  return nodes.map((n) =>
    isReportOf(n, groupId) && !skip.has(n.id)
      ? { ...n, position: { x: n.position.x + delta.x, y: n.position.y + delta.y } }
      : n,
  );
}

export function removeReportCards(nodes: BoardNode[], groupId: string): BoardNode[] {
  return nodes.filter((n) => !isReportOf(n, groupId));
}

// Une revue figée (done, error) ou un mouvement réduit gardent la flèche immobile (FR-002).
export function createReportEdge(groupId: string, cardId: string, state: ReviewState, reducedMotion: boolean): Edge {
  return {
    id: `report-edge-${cardId}`,
    source: groupId,
    target: cardId,
    animated: state === "running" && !reducedMotion,
    markerEnd: { type: MarkerType.ArrowClosed },
  };
}

// Flèches dérivées à chaque rendu, jamais stockées : une carte dont le groupe n'existe plus n'en reçoit pas.
export function reportEdgesOf(nodes: BoardNode[], reducedMotion: boolean): Edge[] {
  const groupIds = new Set(nodes.filter((n) => n.type === "group").map((n) => n.id));
  return nodes.flatMap((node) => {
    const review = node.type === "pr-report" ? node.data.review : undefined;
    return review && groupIds.has(review.groupId)
      ? [createReportEdge(review.groupId, node.id, review.state, reducedMotion)]
      : [];
  });
}
