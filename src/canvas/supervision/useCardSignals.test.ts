// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardContext, createBoardStore, type BoardStore } from "../boardStore";
import { useCardSignals } from "./useCardSignals";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => path,
  invoke: vi.fn(async () => ({})),
}));

function Probe(): null {
  useCardSignals();
  return null;
}

let unmounts: Array<() => void> = [];

function mount(store: BoardStore): void {
  const root: Root = createRoot(document.createElement("div"));
  act(() => {
    root.render(createElement(BoardContext.Provider, { value: store }, createElement(Probe)));
  });
  unmounts.push(() => act(() => root.unmount()));
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("useCardSignals", () => {
  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue({});
  });

  afterEach(() => {
    unmounts.forEach((unmount) => unmount());
    unmounts = [];
    vi.useRealTimers();
  });

  it("interroge read_card_signals immédiatement puis toutes les 1 s", async () => {
    mount(createBoardStore("ws-1", "C:\\projet", []));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("read_card_signals");

    await advance(999);
    expect(invoke).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("écrit dans signals en gardant les entrées valides et en écartant les autres", async () => {
    vi.mocked(invoke).mockResolvedValue({
      ok: { state: "running", at: 10 },
      idle: { state: "idle", at: 5 },
      badState: { state: "bogus", at: 1 },
      nanAt: { state: "waiting", at: NaN },
      infAt: { state: "waiting", at: Infinity },
      strAt: { state: "waiting", at: "12" },
      nullEntry: null,
    });
    const store = createBoardStore("ws-1", "C:\\projet", []);
    mount(store);
    await advance(0);

    expect(store.getState().signals).toEqual({
      ok: { state: "running", at: 10, tool: null },
      idle: { state: "idle", at: 5, tool: null },
    });
  });

  it("garde les signaux précédents quand l'appel échoue", async () => {
    const store = createBoardStore("ws-1", "C:\\projet", []);
    vi.mocked(invoke).mockResolvedValueOnce({ ok: { state: "waiting", at: 3 } });
    mount(store);
    await advance(0);
    expect(store.getState().signals).toEqual({ ok: { state: "waiting", at: 3, tool: null } });

    vi.mocked(invoke).mockRejectedValue(new Error("commande indisponible"));
    await advance(1000);

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(store.getState().signals).toEqual({ ok: { state: "waiting", at: 3, tool: null } });
  });

  it("arrête le polling au démontage", async () => {
    const store = createBoardStore("ws-1", "C:\\projet", []);
    const root: Root = createRoot(document.createElement("div"));
    act(() => {
      root.render(createElement(BoardContext.Provider, { value: store }, createElement(Probe)));
    });
    expect(invoke).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    await advance(3000);

    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
