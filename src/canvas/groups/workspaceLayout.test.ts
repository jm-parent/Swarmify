import { describe, expect, it } from "vitest";
import type { BoardNode } from "../types";
import { layoutWorkspace } from "./workspaceLayout";

const terminal = { shell: "powershell", preset: "copilot", cwd: "", sessionId: "s" } as const;

function agent(
  id: string,
  position: { x: number; y: number },
  size = { width: 560, height: 380 },
  parentId?: string,
): BoardNode {
  return {
    id,
    type: "agent",
    position,
    width: size.width,
    height: size.height,
    ...(parentId ? { parentId } : {}),
    data: { title: id, status: "idle", terminal: { ...terminal } },
  } as BoardNode;
}

function group(id: string, position: { x: number; y: number }): BoardNode {
  return {
    id,
    type: "group",
    position,
    width: 600,
    height: 440,
    data: { title: id, status: "idle", group: { role: "general", minSize: { width: 600, height: 440 } } },
  } as BoardNode;
}

// Blocs de premier niveau : cadres de groupe et cartes hors groupe.
function blocks(nodes: BoardNode[]) {
  return nodes
    .filter((n) => n.type === "group" || !n.parentId)
    .map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, w: n.width ?? 0, h: n.height ?? 0 }));
}

function overlaps(a: ReturnType<typeof blocks>[number], b: ReturnType<typeof blocks>[number]) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function withData(node: BoardNode, extra: Record<string, unknown>): BoardNode {
  return { ...node, data: { ...node.data, ...extra } } as BoardNode;
}

describe("layoutWorkspace", () => {
  it("ne fait se chevaucher aucun bloc", () => {
    const nodes = [
      group("gA", { x: 0, y: 0 }),
      agent("a1", { x: 10, y: 10 }, undefined, "gA"),
      agent("a2", { x: 300, y: 10 }, undefined, "gA"),
      agent("a3", { x: 10, y: 300 }, undefined, "gA"),
      group("gB", { x: 100, y: 100 }),
      agent("b1", { x: 20, y: 20 }, undefined, "gB"),
      agent("u1", { x: 150, y: 150 }),
      agent("u2", { x: 160, y: 160 }),
    ];

    const blockList = blocks(layoutWorkspace(nodes));

    expect(blockList).toHaveLength(4);
    for (let i = 0; i < blockList.length; i++) {
      for (let j = i + 1; j < blockList.length; j++) {
        expect(overlaps(blockList[i], blockList[j])).toBe(false);
      }
    }
  });

  it("range le workspace dans un cadre proche du 16:9", () => {
    const nodes = Array.from({ length: 9 }, (_, i) => group(`g${i}`, { x: (i % 3) * 700, y: Math.floor(i / 3) * 500 }));

    const list = blocks(layoutWorkspace(nodes));
    const width = Math.max(...list.map((b) => b.x + b.w)) - Math.min(...list.map((b) => b.x));
    const height = Math.max(...list.map((b) => b.y + b.h)) - Math.min(...list.map((b) => b.y));

    expect(Math.abs(width / height - 16 / 9)).toBeLessThan(0.2);
  });

  it("range les 3 agents d'un groupe en carré 2 × 2", () => {
    const nodes = [
      group("gA", { x: 0, y: 0 }),
      agent("a1", { x: 0, y: 0 }, undefined, "gA"),
      agent("a2", { x: 0, y: 0 }, undefined, "gA"),
      agent("a3", { x: 0, y: 0 }, undefined, "gA"),
    ];

    const members = layoutWorkspace(nodes).filter((n) => n.parentId === "gA");

    expect(new Set(members.map((m) => m.position.x)).size).toBe(2);
    expect(new Set(members.map((m) => m.position.y)).size).toBe(2);
  });

  it("range trois cartes hautes en deux colonnes plutôt qu'en une rangée", () => {
    const tall = { width: 200, height: 400 };
    const nodes = [
      group("gA", { x: 0, y: 0 }),
      agent("a1", { x: 0, y: 0 }, tall, "gA"),
      agent("a2", { x: 0, y: 0 }, tall, "gA"),
      agent("a3", { x: 0, y: 0 }, tall, "gA"),
    ];

    const members = layoutWorkspace(nodes).filter((n) => n.parentId === "gA");

    expect(members).toHaveLength(3);
    expect(new Set(members.map((m) => m.position.x)).size).toBe(2);
  });

  it("garde une carte hors groupe sans parent", () => {
    const nodes = [group("gA", { x: 0, y: 0 }), agent("a1", { x: 0, y: 0 }, undefined, "gA"), agent("u1", { x: 50, y: 50 })];

    const loose = layoutWorkspace(nodes).find((n) => n.id === "u1")!;

    expect(loose.parentId).toBeUndefined();
    expect(blocks(layoutWorkspace(nodes)).some((b) => b.id === "u1")).toBe(true);
  });

  it("place l'orchestrateur relié à gauche et ses équipes empilées à sa droite", () => {
    const nodes = [
      withData(agent("orch", { x: 900, y: 0 }), { orchestrator: { reviewId: "r1" } }),
      group("gA", { x: 0, y: 0 }),
      withData(agent("a1", { x: 0, y: 0 }, undefined, "gA"), { reviewId: "r1" }),
      group("gB", { x: 0, y: 600 }),
      withData(agent("b1", { x: 0, y: 0 }, undefined, "gB"), { correction: { reviewId: "r1" } }),
      agent("u1", { x: 2000, y: 2000 }),
    ];

    const placed = layoutWorkspace(nodes);
    const at = (id: string) => placed.find((n) => n.id === id)!;
    const [orch, gA, gB] = [at("orch"), at("gA"), at("gB")];

    expect(orch.position.x + (orch.width ?? 0)).toBeLessThanOrEqual(Math.min(gA.position.x, gB.position.x));
    expect(gA.position.x).toBe(gB.position.x);
    expect(gB.position.y).toBeGreaterThanOrEqual(gA.position.y + (gA.height ?? 0));
    const list = blocks(placed);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        expect(overlaps(list[i], list[j])).toBe(false);
      }
    }
  });

  it("renvoie un board vide inchangé", () => {
    expect(layoutWorkspace([])).toEqual([]);
  });

  it("est idempotente", () => {
    const nodes = [
      group("gA", { x: 0, y: 0 }),
      agent("a1", { x: 10, y: 10 }, undefined, "gA"),
      agent("a2", { x: 300, y: 10 }, undefined, "gA"),
      agent("u1", { x: 150, y: 150 }),
    ];

    const once = layoutWorkspace(nodes);

    expect(layoutWorkspace(once)).toEqual(once);
  });
});
