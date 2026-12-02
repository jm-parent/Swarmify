import { animate } from "animejs";
import { absolutePosition } from "../groups/groupOps";
import type { BoardNode } from "../types";
import { nodeElement } from "./groupMotion";

export type Rect = { x: number; y: number; width: number; height: number };

export interface Move {
  id: string;
  dx: number;
  dy: number;
  delay: number;
  from: Rect;
  to: Rect;
}

const STEP_MS = 110;
const SEQUENCE_CAP_MS = 2000;
const DURATION_MS = 380;
const MIN_MOVE_PX = 1;

let running: { animation: ReturnType<typeof animate>; el: HTMLElement }[] = [];
let settleTimer: number | undefined;

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Position absolue (flux) de chaque nœud, enfants de groupe inclus.
export function snapshotRects(nodes: BoardNode[]): Map<string, Rect> {
  return new Map(
    nodes.map((n): [string, Rect] => {
      const p = absolutePosition(nodes, n);
      return [n.id, { x: p.x, y: p.y, width: n.width ?? 0, height: n.height ?? 0 }];
    }),
  );
}

// Cartes déplacées, dans l'ordre de lecture de la nouvelle disposition, avec leur délai de départ.
export function planMoves(before: Map<string, Rect>, after: Map<string, Rect>): Move[] {
  const moved: Omit<Move, "delay">[] = [];
  for (const [id, to] of after) {
    const from = before.get(id);
    if (!from) continue;
    const dx = from.x - to.x;
    const dy = from.y - to.y;
    if (Math.abs(dx) < MIN_MOVE_PX && Math.abs(dy) < MIN_MOVE_PX) continue;
    moved.push({ id, dx, dy, from, to });
  }
  moved.sort((a, b) => a.to.y - b.to.y || a.to.x - b.to.x);
  const step = Math.min(STEP_MS, SEQUENCE_CAP_MS / Math.max(moved.length, 1));
  return moved.map((m, i) => ({ ...m, delay: i * step }));
}

// Union des anciennes et nouvelles positions : le cadrage couvre tout le mouvement.
export function movedBounds(moves: Move[]): Rect | null {
  if (moves.length === 0) return null;
  const rects = moves.flatMap((m) => [m.from, m.to]);
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// Le translate du nœud s'exprime en unités de flux : le décalage reste juste quel que soit le zoom.
export function playMoves(moves: Move[], onSettled: () => void) {
  cancelReorganizeMotion();
  let end = 0;
  for (const m of moves) {
    const el = nodeElement(m.id);
    if (!el) continue;
    const offset = { x: m.dx, y: m.dy };
    el.style.translate = `${offset.x}px ${offset.y}px`;
    const animation = animate(offset, {
      x: 0,
      y: 0,
      duration: DURATION_MS,
      delay: m.delay,
      ease: "inOutCubic",
      onUpdate: () => {
        el.style.translate = `${offset.x}px ${offset.y}px`;
      },
      onComplete: () => {
        el.style.translate = "";
      },
    });
    running.push({ animation, el });
    end = Math.max(end, m.delay + DURATION_MS);
  }
  settleTimer = window.setTimeout(() => {
    settleTimer = undefined;
    onSettled();
  }, end);
}

export function cancelReorganizeMotion() {
  window.clearTimeout(settleTimer);
  settleTimer = undefined;
  for (const { animation, el } of running) {
    animation.cancel();
    el.style.translate = "";
  }
  running = [];
}
