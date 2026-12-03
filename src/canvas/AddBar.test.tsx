// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reorganize = vi.fn();
const onGroup = vi.fn();
const onImage = vi.fn();

vi.mock("@xyflow/react", () => ({
  Panel: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
  useReactFlow: () => ({ screenToFlowPosition: (p: { x: number; y: number }) => p }),
}));
vi.mock("./useReorganizeWorkspace", () => ({ useReorganizeWorkspace: () => reorganize }));
const boardState = { addCard: vi.fn(), addGithubCard: vi.fn(), folder: null, nodes: [] };
vi.mock("./boardStore", () => ({
  useBoardApi: () => ({}),
  useBoardStore: (selector: (state: unknown) => unknown) => selector(boardState),
}));
vi.mock("./persistence", () => ({ exportBoard: vi.fn(), importBoard: vi.fn() }));

import { AddBar } from "./AddBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("AddBar", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    reorganize.mockClear();
    onGroup.mockClear();
    onImage.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("ouvre le sélecteur d'images au clic sur « Ajouter une image »", () => {
    act(() => root.render(<AddBar onGroup={onGroup} onImage={onImage} />));

    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Ajouter une image"]');
    expect(button).not.toBeNull();

    act(() => button!.click());
    expect(onImage).toHaveBeenCalledTimes(1);
  });

  it("déclenche la réorganisation du workspace au clic", () => {
    act(() => root.render(<AddBar onGroup={onGroup} onImage={onImage} />));

    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Réorganiser le workspace"]');
    expect(button).not.toBeNull();

    act(() => button!.click());
    expect(reorganize).toHaveBeenCalledTimes(1);
  });

  it("ouvre le composeur de groupe centré sur la vue", () => {
    act(() => root.render(<AddBar onGroup={onGroup} onImage={onImage} />));

    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Ajouter un groupe"]');
    act(() => button!.click());

    expect(onGroup).toHaveBeenCalledTimes(1);
    const [position] = onGroup.mock.calls[0];
    expect(position.x).toBeCloseTo(window.innerWidth / 2 - 300);
    expect(position.y).toBeCloseTo(window.innerHeight / 2 - 220);
  });
});
