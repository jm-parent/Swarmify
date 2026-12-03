// @vitest-environment jsdom
import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { NodeProps } from "@xyflow/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardContext, createBoardStore } from "../boardStore";
import { imageSrc } from "../images";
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

  describe("image introuvable", () => {
    const missingButton = (label: string) =>
      [...container.querySelectorAll("button")].find((b) => b.textContent === label);

    async function renderMissing() {
      vi.mocked(imageSrc).mockRejectedValueOnce(new Error("introuvable"));
      const node = imageNode();
      const store = createBoardStore("ws-image-card-delete", "C:\\projet", [node]);
      const props = { id: node.id, data: node.data, selected: false } as unknown as NodeProps<BoardNode>;
      await act(async () => {
        root.render(createElement(BoardContext.Provider, { value: store }, createElement(ImageCard, props)));
      });
      return store;
    }

    it("garde la carte si la suppression est annulée", async () => {
      const store = await renderMissing();

      await act(async () => missingButton("Supprimer")?.click());
      expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();

      await act(async () => document.querySelector<HTMLButtonElement>(".confirm-cancel")?.click());
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(store.getState().nodes.map((n) => n.id)).toEqual(["img1"]);
    });

    it("retire la carte après confirmation, annulable avec Ctrl+Z", async () => {
      const store = await renderMissing();

      await act(async () => missingButton("Supprimer")?.click());
      await act(async () => document.querySelector<HTMLButtonElement>(".confirm-danger")?.click());
      expect(store.getState().nodes).toEqual([]);

      act(() => store.getState().undo());
      expect(store.getState().nodes.map((n) => n.id)).toEqual(["img1"]);
    });
  });
});
