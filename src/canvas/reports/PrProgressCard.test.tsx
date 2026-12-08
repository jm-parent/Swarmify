// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { NodeProps } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { BoardNode } from "../types";
import { PrProgressCard } from "./PrProgressCard";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../cards/CardFrame", () => ({ CardFrame: ({ children }: { children: unknown }) => children }));

const { store } = vi.hoisted(() => ({
  store: { getState: () => ({ workspaceId: "ws-1", nodes: [] }) },
}));
vi.mock("../boardStore", () => ({ useBoardApi: () => store }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function cardProps() {
  return {
    id: "progress-1",
    selected: false,
    data: {
      title: "Avancement PR",
      status: "idle",
      collapsed: false,
      progress: {
        reviewId: "rev-1",
        groupId: "group-1",
        prRef: { owner: "o", repo: "r", number: 22 },
      },
    },
  } as unknown as NodeProps<BoardNode>;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("PrProgressCard", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("affiche les compteurs lus sur GitHub pour la review", async () => {
    vi.mocked(invoke).mockResolvedValue({ comments: 6, replies: 4, resolved: 3 });

    act(() => root.render(createElement(PrProgressCard, cardProps())));
    await flush();

    expect(invoke).toHaveBeenCalledWith("read_review_thread_counts", { workspaceId: "ws-1", reviewId: "rev-1" });
    const values = Array.from(container.querySelectorAll("dd")).map((dd) => dd.textContent);
    expect(values).toEqual(["6", "4", "3"]);
    expect(container.textContent).toContain("o/r#22");
  });

  it("affiche un tiret tant que la lecture n'a pas abouti", () => {
    vi.mocked(invoke).mockReturnValue(new Promise(() => {}));

    act(() => root.render(createElement(PrProgressCard, cardProps())));

    const values = Array.from(container.querySelectorAll("dd")).map((dd) => dd.textContent);
    expect(values).toEqual(["–", "–", "–"]);
  });

  it("signale une lecture GitHub en échec", async () => {
    vi.mocked(invoke).mockRejectedValue(new Error("rate limited"));

    act(() => root.render(createElement(PrProgressCard, cardProps())));
    await flush();

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Lecture GitHub impossible");
    expect(alert?.textContent).toContain("rate limited");
  });
});
