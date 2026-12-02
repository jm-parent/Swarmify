// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hooksStatus } from "./hookConfig";
import { useHooksEnabled } from "./useHooksEnabled";

vi.mock("./hookConfig", () => ({ hooksStatus: vi.fn() }));

let seen: Array<boolean | undefined> = [];

function Probe(): null {
  seen.push(useHooksEnabled());
  return null;
}

describe("useHooksEnabled", () => {
  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  beforeEach(() => {
    vi.useFakeTimers();
    seen = [];
    vi.mocked(hooksStatus).mockReset();
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: false });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("lit l'état au montage, le relit toutes les 2 s et s'arrête au démontage", async () => {
    const root = createRoot(document.createElement("div"));
    await act(async () => {
      root.render(createElement(Probe));
    });
    expect(hooksStatus).toHaveBeenCalledTimes(1);
    expect(seen[seen.length - 1]).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(hooksStatus).toHaveBeenCalledTimes(2);

    act(() => root.unmount());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(hooksStatus).toHaveBeenCalledTimes(2);
  });

  it("sans poll, ne lit jamais l'état", async () => {
    function Idle(): null {
      useHooksEnabled(false);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => {
      root.render(createElement(Idle));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(hooksStatus).not.toHaveBeenCalled();
    act(() => root.unmount());
  });
});
