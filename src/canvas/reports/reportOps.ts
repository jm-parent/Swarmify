import { invoke } from "@tauri-apps/api/core";
import { MarkerType, type Edge, type XYPosition } from "@xyflow/react";
import { errorMessage } from "../images";
import { toReportContent, toReview, type RawReport, type ReviewRecord } from "../persistence";
import type { BoardNode, PrRef, ReportContent, ReviewData, ReviewState } from "../types";

export const REPORT_CARD_GAP = 12;
export const REPORT_CARD_SIZE = { width: 440, height: 320 };
export const PROGRESS_CARD_SIZE = { width: 260, height: 170 };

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

// Coin haut de la pile, juste à droite de la sortie du groupe.
function anchorOf(group: BoardNode): XYPosition {
  const output = outputOf(group);
  return { x: output.x + REPORT_CARD_GAP, y: output.y };
}

// Hauteur mesurée par React Flow ; avant la mesure, l'estimation de départ.
function heightOf(card: BoardNode): number {
  return card.measured?.height ?? REPORT_CARD_SIZE.height;
}

function isReportOf(node: BoardNode, groupId: string): boolean {
  return node.type === "pr-report" && node.data.review?.groupId === groupId;
}

function isProgressOf(node: BoardNode, groupId: string): boolean {
  return node.type === "pr-progress" && node.data.progress?.groupId === groupId;
}

// Carte d'avancement posée à droite de la pile de rapports, à la hauteur de son ancre.
export function createProgressCard(group: BoardNode, reviewId: string, prRef: PrRef): BoardNode {
  const anchor = anchorOf(group);
  return {
    id: crypto.randomUUID(),
    type: "pr-progress",
    position: { x: anchor.x + REPORT_CARD_SIZE.width + REPORT_CARD_GAP, y: anchor.y },
    width: PROGRESS_CARD_SIZE.width,
    selected: false,
    data: {
      title: "Avancement PR",
      status: "idle",
      collapsed: false,
      progress: { reviewId, groupId: group.id, prRef },
    },
  };
}

export function createReportCard(group: BoardNode, review: ReviewWithoutReport, report: ReportContent): BoardNode {
  return {
    id: crypto.randomUUID(),
    type: "pr-report",
    position: anchorOf(group),
    width: REPORT_CARD_SIZE.width,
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
  const anchor = anchorOf(group);
  let y = anchor.y;
  return cards.map((card) => {
    const placed = { ...card, position: { x: anchor.x, y } };
    y += heightOf(card) + REPORT_CARD_GAP;
    return placed;
  });
}

// Recale les cartes d'un groupe : une carte qui a changé de taille ne doit pas recouvrir celle du dessous.
export function restackReports(nodes: BoardNode[], groupId: string): BoardNode[] {
  const group = nodes.find((n) => n.id === groupId && n.type === "group");
  if (!group) return nodes;
  const cards = nodes.filter((n) => isReportOf(n, groupId)).reverse();
  const restacked = new Map(stackReportCards(group, cards).map((card) => [card.id, card]));
  return nodes.map((n) => restacked.get(n.id) ?? n);
}

export function isRetiredReportNode(node: BoardNode): boolean {
  return node.type === "pr-report" || node.type === "pr-progress";
}

// Ne recale que les groupes dont une carte de rapport a été mesurée à une autre hauteur.
export function restackMeasuredReports(before: BoardNode[], after: BoardNode[]): BoardNode[] {
  const previousHeight = new Map(before.map((n) => [n.id, n.measured?.height]));
  const groupIds = new Set<string>();
  for (const n of after) {
    if (n.type === "pr-report" && n.data.review && n.measured?.height !== previousHeight.get(n.id)) {
      groupIds.add(n.data.review.groupId);
    }
  }
  return [...groupIds].reduce((nodes, groupId) => restackReports(nodes, groupId), after);
}

// `skip` : cartes dont la position est déjà gérée par React Flow (sélectionnées pendant un glissement).
export function followReportCards(
  nodes: BoardNode[],
  groupId: string,
  delta: XYPosition,
  skip: ReadonlySet<string> = new Set(),
): BoardNode[] {
  return nodes.map((n) =>
    (isReportOf(n, groupId) || isProgressOf(n, groupId)) && !skip.has(n.id)
      ? { ...n, position: { x: n.position.x + delta.x, y: n.position.y + delta.y } }
      : n,
  );
}

export function removeReportCards(nodes: BoardNode[], groupId: string): BoardNode[] {
  return nodes.filter((n) => !isReportOf(n, groupId) && !isProgressOf(n, groupId));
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
