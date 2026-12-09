// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReportContent } from "../types";
import { useReviewReport } from "./useReviewReport";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  invokeMock.mockReset();
});

describe("useReviewReport", () => {
  it("lit le rapport complet de la review une fois et le renvoie", async () => {
    invokeMock.mockImplementation(async () => ({ report: { kind: "text", raw: "x" } }));
    const result: { current: ReportContent | undefined } = { current: undefined };
    function Probe() {
      result.current = useReviewReport("ws", "r1");
      return null;
    }
    const container = document.createElement("div");
    const root = createRoot(container);

    await act(async () => {
      root.render(createElement(Probe));
    });

    expect(result.current).toEqual({ kind: "text", raw: "x" });
    expect(invokeMock).toHaveBeenCalledWith("read_review_report", { workspaceId: "ws", reviewId: "r1" });
    expect(invokeMock).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });
});
