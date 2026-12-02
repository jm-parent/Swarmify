// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardNode } from "./types";

const fitView = vi.fn();
const fitBounds = vi.fn();
const state = {
  nodes: [] as BoardNode[],
  reorganizeWorkspace: vi.fn((): boolean => false),
};

vi.mock("@xyflow/react", () => ({
  useReactFlow: () => ({ getViewport: () => ({ x: 0, y: 0, zoom: 1 }), fitView, fitBounds }),
}));
vi.mock("./boardStore", () => ({ useBoardApi: () => ({ getState: () => state }) }));

import { useReorganizeWorkspace } from "./useReorganizeWorkspace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mountReorganize(): () => boolean {
  let run: () => boolean = () => false;
  function Probe() {
    run = useReorganizeWorkspace();
    return null;
  }
  act(() => createRoot(document.createElement("div")).render(<Probe />));
  return () => run();
}

const card = (x: number): BoardNode =>
  ({ id: "a", type: "card", position: { x, y: 0 }, width: 100, height: 50, data: {} }) as unknown as BoardNode;

describe("useReorganizeWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    state.nodes = [card(0)];
  });

  it("une réorganisation fait un seul cadrage de 200 ms, sans glissement des cartes", () => {
    state.reorganizeWorkspace.mockImplementation(() => {
      state.nodes = [card(300)];
      return true;
    });

    expect(mountReorganize()()).toBe(true);

    expect(fitView).toHaveBeenCalledTimes(1);
    expect(fitView).toHaveBeenCalledWith({ padding: 80, duration: 200 });
    expect(fitBounds).not.toHaveBeenCalled();
  });

  it("sans changement, ne cadre pas la vue", () => {
    state.reorganizeWorkspace.mockImplementation(() => false);

    expect(mountReorganize()()).toBe(false);

    expect(fitView).not.toHaveBeenCalled();
    expect(fitBounds).not.toHaveBeenCalled();
  });
});
