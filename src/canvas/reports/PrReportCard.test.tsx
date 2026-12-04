// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { NodeProps } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardNode } from "../types";
import { PrReportCard } from "./PrReportCard";
import { closeReview } from "./reportOps";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../cards/CardFrame", () => ({ CardFrame: ({ children }: { children: unknown }) => children }));
vi.mock("./reportOps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./reportOps")>()),
  closeReview: vi.fn(),
}));

const { updateCard, store } = vi.hoisted(() => {
  const updateCard = vi.fn();
  return { updateCard, store: { getState: () => ({ workspaceId: "ws-1", updateCard, nodes: [] }) } };
});
vi.mock("../boardStore", () => ({ useBoardApi: () => store }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("PrReportCard : clore une review", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.mocked(closeReview).mockReset();
    updateCard.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const props = {
      id: "card-1",
      selected: false,
      data: {
        title: "Rapport de revue",
        status: "idle",
        collapsed: false,
        review: {
          reviewId: "rev-1",
          groupId: "group-1",
          prRef: { owner: "o", repo: "r", number: 1 },
          state: "running",
          failedReviewers: [],
          dismissed: false,
          report: { kind: "missing", expectedPath: "x" },
        },
      },
    } as unknown as NodeProps<BoardNode>;
    act(() => root.render(createElement(PrReportCard, props)));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("n'appelle closeReview qu'après confirmation dans le dialogue", async () => {
    vi.mocked(closeReview).mockResolvedValue({ state: "error" } as Awaited<ReturnType<typeof closeReview>>);

    act(() => container.querySelector<HTMLButtonElement>(".report-close")!.click());
    expect(closeReview).not.toHaveBeenCalled();
    const dialog = document.querySelector<HTMLElement>(".confirm-card");
    expect(dialog?.getAttribute("role")).toBe("alertdialog");
    expect(document.activeElement).toBe(dialog?.querySelector(".confirm-cancel"));

    await act(async () => document.querySelector<HTMLButtonElement>(".confirm-danger")!.click());
    expect(closeReview).toHaveBeenCalledWith("ws-1", "rev-1");
    expect(updateCard).toHaveBeenCalledWith("card-1", { review: expect.objectContaining({ state: "error" }) });
  });
});
