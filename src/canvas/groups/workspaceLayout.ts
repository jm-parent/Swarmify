import type { XYPosition } from "@xyflow/react";
import type { BoardNode } from "../types";
import { liensOrchestrateurs } from "../reviews/orchestratorLinks";
import {
  absolutePosition,
  columnsFor,
  DEFAULT_GROUP_SIZE,
  GROUP_MARGIN,
  listGroups,
  membersOf,
  squareColumns,
} from "./groupOps";

const BLOCK_GAP = 48;

interface Block {
  width: number;
  height: number;
  topLeft: XYPosition;
  // Position de chaque carte dans le bloc, relative à son coin haut-gauche.
  slots: Map<string, XYPosition>;
  group?: BoardNode;
  // Blocs imbriqués, décalés par rapport au coin haut-gauche de celui-ci.
  children?: { block: Block; offset: XYPosition }[];
}

function readingOrder(a: XYPosition, b: XYPosition): number {
  return a.y - b.y || a.x - b.x;
}

function gridOf(
  cards: BoardNode[],
  columnsOf: (count: number, cell: { width: number; height: number }) => number,
): { width: number; height: number; slots: Map<string, XYPosition> } {
  const cell = {
    width: Math.max(...cards.map((c) => c.width ?? 0)),
    height: Math.max(...cards.map((c) => c.height ?? 0)),
  };
  const cols = columnsOf(cards.length, cell);
  const rows = Math.ceil(cards.length / cols);
  const slots = new Map(
    cards.map((c, i) => [
      c.id,
      { x: (i % cols) * (cell.width + GROUP_MARGIN), y: Math.floor(i / cols) * (cell.height + GROUP_MARGIN) },
    ]),
  );
  return {
    width: cols * cell.width + (cols - 1) * GROUP_MARGIN,
    height: rows * cell.height + (rows - 1) * GROUP_MARGIN,
    slots,
  };
}

function groupBlock(nodes: BoardNode[], group: BoardNode): Block {
  const minSize = group.data.group?.minSize ?? DEFAULT_GROUP_SIZE;
  const members = membersOf(nodes, group.id).sort((a, b) =>
    readingOrder(absolutePosition(nodes, a), absolutePosition(nodes, b)),
  );
  const grid =
    members.length > 0
      ? gridOf(members, (count) => squareColumns(count))
      : { width: 0, height: 0, slots: new Map<string, XYPosition>() };
  const slots = new Map([...grid.slots].map(([id, p]) => [id, { x: p.x + GROUP_MARGIN, y: p.y + GROUP_MARGIN }]));
  return {
    width: Math.max(grid.width + 2 * GROUP_MARGIN, minSize.width),
    height: Math.max(grid.height + 2 * GROUP_MARGIN, minSize.height),
    topLeft: group.position,
    slots,
    group,
  };
}

function looseBlock(nodes: BoardNode[], cards: BoardNode[]): Block | undefined {
  if (cards.length === 0) return undefined;
  const sorted = [...cards].sort((a, b) => readingOrder(absolutePosition(nodes, a), absolutePosition(nodes, b)));
  const grid = gridOf(sorted, columnsFor);
  const topLeft = {
    x: Math.min(...sorted.map((c) => absolutePosition(nodes, c).x)),
    y: Math.min(...sorted.map((c) => absolutePosition(nodes, c).y)),
  };
  return { width: grid.width, height: grid.height, topLeft, slots: grid.slots };
}

interface Placement {
  block: Block;
  at: XYPosition;
}

// Orchestrateur à gauche, groupes de ses équipes empilés à droite : les liens restent visibles.
function clusterBlock(orchestrator: Block, teams: Block[]): Block {
  const columnWidth = Math.max(...teams.map((t) => t.width));
  const columnHeight = teams.reduce((sum, t) => sum + t.height, 0) + BLOCK_GAP * (teams.length - 1);
  const height = Math.max(orchestrator.height, columnHeight);
  const left = orchestrator.width + BLOCK_GAP;
  const children: NonNullable<Block["children"]> = [
    { block: orchestrator, offset: { x: 0, y: Math.round((height - orchestrator.height) / 2) } },
  ];
  let y = Math.round((height - columnHeight) / 2);
  for (const team of teams) {
    children.push({ block: team, offset: { x: left, y } });
    y += team.height + BLOCK_GAP;
  }
  return { width: left + columnWidth, height, topLeft: orchestrator.topLeft, slots: new Map(), children };
}

// Étagères : chaque bloc part à droite du précédent tant qu'il tient dans rowWidth.
function pack(sorted: Block[], rowWidth: number): { placements: Placement[]; width: number; height: number } {
  const placements: Placement[] = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let width = 0;
  for (const block of sorted) {
    if (x > 0 && x + block.width > rowWidth) {
      x = 0;
      y += rowHeight + BLOCK_GAP;
      rowHeight = 0;
    }
    placements.push({ block, at: { x, y } });
    width = Math.max(width, x + block.width);
    x += block.width + BLOCK_GAP;
    rowHeight = Math.max(rowHeight, block.height);
  }
  return { placements, width, height: y + rowHeight };
}

// Largeur de rangée dont la bounding box est la plus proche d'un écran 16/9 (spec 006, research R3).
function rowWidthFor16x9(sorted: Block[]): number {
  const widest = Math.max(...sorted.map((b) => b.width));
  const single = sorted.reduce((sum, b) => sum + b.width + BLOCK_GAP, 0);
  let best = widest;
  let bestScore = Infinity;
  for (let rowWidth = widest; rowWidth <= single; rowWidth += GROUP_MARGIN) {
    const { width, height } = pack(sorted, rowWidth);
    const score = Math.abs(Math.log(width / height / (16 / 9)));
    if (score < bestScore) {
      bestScore = score;
      best = rowWidth;
    }
  }
  return best;
}

// Réorganise le workspace : un bloc par groupe (grille de ses agents), un bloc pour les cartes hors groupe, rangés en étagères sans chevauchement vers un cadre 16/9 (spec 006, research R3).
export function layoutWorkspace(nodes: BoardNode[]): BoardNode[] {
  const groupBlocks = new Map(listGroups(nodes).map((group) => [group.id, groupBlock(nodes, group)]));
  const memberIds = new Set([...groupBlocks.values()].flatMap((b) => [...b.slots.keys()]));

  // Un orchestrateur relié garde ses équipes à sa droite : ses équipes et lui ne sont pas rangés en étagères.
  const liens = liensOrchestrateurs(nodes);
  const clusters: Block[] = [];
  const claimedGroups = new Set<string>();
  const linkedOrchestrators = new Set<string>();
  for (const orchestratorId of new Set(liens.map((l) => l.source))) {
    const orchestrator = nodes.find((n) => n.id === orchestratorId);
    const teams = liens
      .filter((l) => l.source === orchestratorId && !claimedGroups.has(l.target))
      .map((l) => groupBlocks.get(l.target))
      .filter((b): b is Block => b !== undefined)
      .sort((a, b) => readingOrder(a.topLeft, b.topLeft));
    if (!orchestrator || memberIds.has(orchestrator.id) || teams.length === 0) continue;
    clusters.push(clusterBlock(looseBlock(nodes, [orchestrator])!, teams));
    linkedOrchestrators.add(orchestrator.id);
    for (const team of teams) claimedGroups.add(team.group!.id);
  }

  const blocks = [...groupBlocks].filter(([id]) => !claimedGroups.has(id)).map(([, b]) => b);
  const loose = looseBlock(
    nodes,
    nodes.filter((n) => n.type !== "group" && !memberIds.has(n.id) && !linkedOrchestrators.has(n.id)),
  );
  if (loose) blocks.push(loose);
  blocks.push(...clusters);
  if (blocks.length === 0) return nodes;

  const sorted = [...blocks].sort((a, b) => readingOrder(a.topLeft, b.topLeft));
  const origin = {
    x: Math.min(...sorted.map((b) => b.topLeft.x)),
    y: Math.min(...sorted.map((b) => b.topLeft.y)),
  };

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const placed = new Map<string, BoardNode>();
  const emit = (block: Block, at: XYPosition) => {
    if (block.group) {
      placed.set(block.group.id, { ...block.group, position: at, width: block.width, height: block.height });
    }
    for (const [id, slot] of block.slots) {
      const node = byId.get(id)!;
      if (block.group) {
        placed.set(id, { ...node, position: slot });
      } else {
        const loose = { ...node, position: { x: at.x + slot.x, y: at.y + slot.y } };
        delete loose.parentId;
        placed.set(id, loose);
      }
    }
    for (const child of block.children ?? []) {
      emit(child.block, { x: at.x + child.offset.x, y: at.y + child.offset.y });
    }
  };
  for (const { block, at: local } of pack(sorted, rowWidthFor16x9(sorted)).placements) {
    emit(block, { x: origin.x + local.x, y: origin.y + local.y });
  }

  return nodes.map((n) => placed.get(n.id) ?? n);
}
