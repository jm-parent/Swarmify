// @vitest-environment jsdom
import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { NodeProps } from "@xyflow/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardContext, createBoardStore } from "../boardStore";
import type { BoardNode } from "../types";
import { ImageCard } from "./ImageCard";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("../images", () => ({
  IMAGE_DIALOG_FILTERS: [],
  errorMessage: (err: unknown) => String(err),
  imageSrc: vi.fn(async () => "asset://capture.png"),
  importImageAsset: vi.fn(),
}));
vi.mock("./CardFrame", () => ({
  CardFrame: ({ children }: { children: ReactNode }) => createElement(Fragment, null, children),
}));

function imageNode(): BoardNode {
  return {
    id: "img1",
    type: "image",
    position: { x: 0, y: 0 },
    data: {
      title: "Capture",
      status: "idle",
      collapsed: false,
      image: {
        file: "a1b2c3.png",
        format: "png",
        originalName: "capture-ecran.png",
        bytes: 10,
        width: 1,
        height: 1,
        addedAt: "2026-01-01T00:00:00Z",
      },
    },
  };
}

describe("ImageCard", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("donne à l'image son nom d'origine en infobulle", async () => {
    const node = imageNode();
    const store = createBoardStore("ws-image-card", "C:\\projet", [node]);
    const props = { id: node.id, data: node.data, selected: false } as unknown as NodeProps<BoardNode>;

    await act(async () => {
      root.render(createElement(BoardContext.Provider, { value: store }, createElement(ImageCard, props)));
    });

    expect(container.querySelector("img")?.getAttribute("title")).toBe("capture-ecran.png");
  });
});
