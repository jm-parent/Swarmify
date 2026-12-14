// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { NodeProps } from "@xyflow/react";
import { ReactFlowProvider } from "@xyflow/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardContext, createBoardStore } from "../boardStore";
import type { BoardNode } from "../types";
import { GroupCard } from "./GroupCard";

describe("GroupCard — menu portail", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  beforeEach(() => {
    window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  // Le parent joue le rôle du tableau (onPaneContextMenu / onPaneClick de React Flow).
  it("ne fait pas remonter au tableau ni le clic droit ni le clic dans le menu du groupe", () => {
    const group = { id: "g1", type: "group", position: { x: 0, y: 0 }, data: { title: "Backend" } } as unknown as BoardNode;
    const store = createBoardStore("ws-group-card", "C:\\projet", [group]);
    const onPaneContextMenu = vi.fn();
    const onPaneClick = vi.fn();
    const props = { id: "g1", data: group.data, selected: false } as unknown as NodeProps<BoardNode>;
    act(() => {
      root.render(
        createElement(
          BoardContext.Provider,
          { value: store },
          createElement(
            ReactFlowProvider,
            null,
            createElement(
              "div",
              { onContextMenu: onPaneContextMenu, onClick: onPaneClick },
              createElement(GroupCard, props),
            ),
          ),
        ),
      );
    });
    const openMenu = () =>
      act(() => {
        container
          .querySelector(".group-frame")!
          .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
      });

    openMenu();
    expect(document.querySelector(".radial-backdrop")).not.toBeNull();
    act(() => {
      document
        .querySelector(".radial-backdrop")!
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }));
    });
    expect(onPaneContextMenu).not.toHaveBeenCalled();
    expect(document.querySelector(".radial-backdrop")).toBeNull();

    openMenu();
    act(() => {
      document.querySelector('[aria-label="Réarranger"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onPaneClick).not.toHaveBeenCalled();
  });
});
