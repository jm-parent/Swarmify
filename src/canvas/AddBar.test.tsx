// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reorganize = vi.fn();

vi.mock("@xyflow/react", () => ({
  Panel: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
  useReactFlow: () => ({ screenToFlowPosition: (p: { x: number; y: number }) => p }),
}));
vi.mock("./useReorganizeWorkspace", () => ({ useReorganizeWorkspace: () => reorganize }));
vi.mock("./boardStore", () => ({
  useBoardApi: () => ({}),
  useBoardStore: () => () => undefined,
}));
vi.mock("./persistence", () => ({ exportBoard: vi.fn(), importBoard: vi.fn() }));

import { AddBar } from "./AddBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("AddBar, bouton Réorganiser", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    reorganize.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("déclenche la réorganisation du workspace au clic", () => {
    act(() => root.render(<AddBar onGroup={() => undefined} />));

    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Réorganiser le workspace"]');
    expect(button).not.toBeNull();

    act(() => button!.click());
    expect(reorganize).toHaveBeenCalledTimes(1);
  });
});
