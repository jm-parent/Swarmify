// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardNode, CardData } from "../types";
import { CardFrame } from "./CardFrame";

vi.mock("@xyflow/react", () => ({ NodeResizer: () => null }));
vi.mock("../supervision/useHooksEnabled", () => ({ useHooksEnabled: () => true }));

const { state } = vi.hoisted(() => ({
  state: { nodes: [] as unknown[], updateCard: () => {}, checkpoint: () => {}, refitGroupOf: () => {} },
}));
vi.mock("../boardStore", () => ({
  useBoardStore: (selector: (s: typeof state) => unknown) => selector(state),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const agentData = { title: "Dev", status: "idle", terminal: { sessionId: "s1" } } as unknown as CardData;

describe("CardFrame : fond selon le groupe parent", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("porte le rôle du groupe parent sur la carte", () => {
    state.nodes = [
      { id: "g1", type: "group", position: { x: 0, y: 0 }, data: { title: "G", status: "idle", group: { role: "frontend" } } },
      { id: "a1", type: "agent", parentId: "g1", position: { x: 0, y: 0 }, data: agentData },
    ] as unknown as BoardNode[];

    act(() => root.render(createElement(CardFrame, { id: "a1", data: agentData, selected: false, children: null })));

    expect(container.querySelector(".card")?.getAttribute("data-group-role")).toBe("frontend");
  });

  it("n'a pas de rôle hors groupe", () => {
    state.nodes = [{ id: "a1", type: "agent", position: { x: 0, y: 0 }, data: agentData }] as unknown as BoardNode[];

    act(() => root.render(createElement(CardFrame, { id: "a1", data: agentData, selected: false, children: null })));

    expect(container.querySelector(".card")?.hasAttribute("data-group-role")).toBe(false);
  });
});
