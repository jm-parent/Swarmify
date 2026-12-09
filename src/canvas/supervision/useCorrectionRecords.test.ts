// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardContext, createBoardStore, type BoardStore } from "../boardStore";
import type { CorrectionRecord } from "../reviews/correction/types";
import { type CorrectionRecords, useCorrectionRecords } from "./useCorrectionRecords";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

let latest: CorrectionRecords | undefined;
let unmounts: Array<() => void> = [];

function Probe(): null {
  latest = useCorrectionRecords();
  return null;
}

function render(store: BoardStore): void {
  const root: Root = createRoot(document.createElement("div"));
  act(() => {
    root.render(createElement(BoardContext.Provider, { value: store }, createElement(Probe)));
  });
  unmounts.push(() => act(() => root.unmount()));
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

describe("useCorrectionRecords", () => {
  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  beforeEach(() => {
    latest = undefined;
    vi.mocked(invoke).mockReset();
  });

  afterEach(() => {
    unmounts.forEach((unmount) => unmount());
    unmounts = [];
  });

  it("suit une review listée par le workspace même sans carte sur le canevas", async () => {
    const correction = { version: 1, reviewId: "rev-hors-canevas", alertes: [] } as unknown as CorrectionRecord;
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "list_review_reports") return [{ reviewId: "rev-hors-canevas" }];
      if (command === "read_correction") return correction;
      return null;
    });
    render(createBoardStore("ws-1", "C:\\projet", []));
    await settle();

    expect(invoke).toHaveBeenCalledWith("list_review_reports", { workspaceId: "ws-1" });
    expect(invoke).toHaveBeenCalledWith("read_correction", { workspaceId: "ws-1", reviewId: "rev-hors-canevas" });
    expect(latest?.records).toEqual({ "rev-hors-canevas": correction });
    expect(latest?.readError).toBe(false);
  });

  it("signale une erreur de lecture quand la liste des reviews échoue", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "list_review_reports") throw new Error("liste indisponible");
      return null;
    });
    render(createBoardStore("ws-1", "C:\\projet", []));
    await settle();

    expect(latest?.readError).toBe(true);
    consoleError.mockRestore();
  });
});
