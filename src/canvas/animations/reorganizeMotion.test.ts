// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import type { BoardNode } from "../types";
import { cancelReorganizeMotion, planMoves, playMoves, snapshotRects } from "./reorganizeMotion";

const rect = (x: number, y: number) => ({ x, y, width: 100, height: 50 });

function node(id: string, position: { x: number; y: number }, parentId?: string): BoardNode {
  return { id, type: "agent", position, width: 100, height: 50, ...(parentId ? { parentId } : {}) } as BoardNode;
}

describe("planMoves", () => {
  it("ne retient que les cartes déplacées, avec le décalage ancienne − nouvelle position", () => {
    const before = new Map([
      ["a", rect(0, 0)],
      ["b", rect(200, 0)],
    ]);
    const after = new Map([
      ["a", rect(0, 0)],
      ["b", rect(0, 300)],
    ]);

    const moves = planMoves(before, after);

    expect(moves.map((m) => m.id)).toEqual(["b"]);
    expect(moves[0]).toMatchObject({ dx: 200, dy: -300 });
  });

  it("joue les cartes dans l'ordre de lecture de la nouvelle disposition, avec des délais croissants", () => {
    const before = new Map([
      ["a", rect(1000, 1000)],
      ["b", rect(1000, 1100)],
      ["c", rect(1000, 1200)],
    ]);
    const after = new Map([
      ["a", rect(200, 0)],
      ["b", rect(0, 0)],
      ["c", rect(0, 300)],
    ]);

    const moves = planMoves(before, after);

    expect(moves.map((m) => m.id)).toEqual(["b", "a", "c"]);
    expect(moves[0].delay).toBe(0);
    expect(moves[1].delay).toBeGreaterThan(moves[0].delay);
    expect(moves[2].delay).toBeGreaterThan(moves[1].delay);
  });

  it("garde la dernière carte qui part avant 2 s, quel que soit le nombre de cartes", () => {
    const before = new Map<string, ReturnType<typeof rect>>();
    const after = new Map<string, ReturnType<typeof rect>>();
    for (let i = 0; i < 100; i++) {
      before.set(`c${i}`, rect(5000, 5000));
      after.set(`c${i}`, rect(i * 10, 0));
    }

    const moves = planMoves(before, after);

    expect(moves).toHaveLength(100);
    expect(moves[moves.length - 1].delay).toBeLessThan(2000);
  });

  it("ignore les cartes absentes de l'ancien état (création)", () => {
    const before = new Map([["a", rect(200, 0)]]);
    const after = new Map([
      ["a", rect(0, 0)],
      ["new", rect(0, 300)],
    ]);

    expect(planMoves(before, after).map((m) => m.id)).toEqual(["a"]);
  });

  it("utilise la position absolue d'une carte enfant de groupe", () => {
    const before = snapshotRects([node("g", { x: 0, y: 0 }), node("child", { x: 10, y: 10 }, "g")]);
    const after = snapshotRects([node("g", { x: 500, y: 0 }), node("child", { x: 10, y: 10 }, "g")]);

    const moves = planMoves(before, after);

    expect(moves.map((m) => m.id)).toEqual(["g", "child"]);
    expect(moves.find((m) => m.id === "child")).toMatchObject({ dx: -500, dy: 0 });
  });
});

describe("playMoves", () => {
  afterEach(() => {
    cancelReorganizeMotion();
    document.body.innerHTML = "";
  });

  it("place la carte sur son ancienne position avant de la faire glisser", () => {
    document.body.innerHTML = '<div class="react-flow__node" data-id="a"></div>';
    const el = document.querySelector<HTMLElement>('[data-id="a"]')!;
    const moves = planMoves(new Map([["a", rect(200, 0)]]), new Map([["a", rect(0, 300)]]));

    playMoves(moves, () => {});

    expect(el.style.translate).toBe("200px -300px");
  });

  it("annule le mouvement en cours et rend la carte à sa place", () => {
    document.body.innerHTML = '<div class="react-flow__node" data-id="a"></div>';
    const el = document.querySelector<HTMLElement>('[data-id="a"]')!;
    playMoves(planMoves(new Map([["a", rect(200, 0)]]), new Map([["a", rect(0, 300)]])), () => {});

    cancelReorganizeMotion();

    expect(el.style.translate).toBe("");
  });
});
