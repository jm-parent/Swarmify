// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { viewHistory } from "../viewHistory";
import { useJumpToCard } from "./useJumpToCard";

const { VIEW, fitView, getViewport, savedAtFit } = vi.hoisted(() => ({
  VIEW: { x: 10, y: 20, zoom: 0.5 },
  fitView: vi.fn(),
  getViewport: vi.fn(),
  savedAtFit: { value: undefined as unknown },
}));

vi.mock("@xyflow/react", () => ({
  useReactFlow: () => ({ fitView, getViewport }),
}));

describe("useJumpToCard", () => {
  let root: Root;
  let container: HTMLDivElement;
  let jump: (cardId: string) => void;

  function Probe() {
    jump = useJumpToCard();
    return null;
  }

  beforeEach(() => {
    viewHistory.getState().clear();
    window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
    getViewport.mockReturnValue(VIEW);
    fitView.mockImplementation(() => {
      savedAtFit.value = viewHistory.getState().saved;
      return Promise.resolve(true);
    });
    container = document.createElement("div");
    root = createRoot(container);
    act(() => root.render(createElement(Probe)));
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.clearAllMocks();
  });

  it("mémorise la vue courante avant de cadrer la carte", () => {
    act(() => jump("a1"));

    expect(fitView).toHaveBeenCalledWith(expect.objectContaining({ nodes: [{ id: "a1" }] }));
    expect(savedAtFit.value).toEqual(VIEW);
  });
});
