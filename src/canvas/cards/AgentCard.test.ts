// @vitest-environment jsdom
import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { NodeProps } from "@xyflow/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardContext, createBoardStore } from "../boardStore";
import { ptySpawn } from "../terminal/ptyBridge";
import type { BoardNode } from "../types";
import { AgentCard, statusFromSignal } from "./AgentCard";

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    loadAddon() {}
    open() {}
    reset() {}
    write() {}
    attachCustomKeyEventHandler() {}
    attachCustomWheelEventHandler() {}
    onData() {
      return { dispose() {} };
    }
    dispose() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
  },
}));
vi.mock("../terminal/ptyBridge", () => ({
  onPtyOutput: vi.fn(async () => () => {}),
  onPtyExit: vi.fn(async () => () => {}),
  ptySpawn: vi.fn(async () => {}),
  ptyWrite: vi.fn(async () => {}),
  ptyKill: vi.fn(async () => {}),
  ptyResize: vi.fn(async () => {}),
  sessionForCard: vi.fn(),
}));
vi.mock("../providers", () => ({ PROVIDERS: [], useCliStatus: () => null }));
vi.mock("./CardFrame", () => ({
  CardFrame: ({ children }: { children: ReactNode }) => createElement(Fragment, null, children),
}));

describe("statusFromSignal", () => {
  it("reprend l'état du signal : waiting, running puis idle après un waiting (Stop)", () => {
    expect(statusFromSignal("waiting", 10, undefined)).toBe("waiting");
    expect(statusFromSignal("running", 20, undefined)).toBe("running");
    expect(statusFromSignal("waiting", 30, undefined)).toBe("waiting");
    expect(statusFromSignal("idle", 40, undefined)).toBe("idle");
  });

  it("ignore un signal antérieur au dernier lancement de la carte", () => {
    expect(statusFromSignal("waiting", 99, 100)).toBeNull();
    expect(statusFromSignal("running", 100, 100)).toBe("running");
  });

  it("ne produit rien sans signal", () => {
    expect(statusFromSignal(undefined, undefined, 100)).toBeNull();
  });
});

describe("AgentCard : statut d'un reviewer en erreur", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  // Rend la carte, attend son lancement (ptySpawn puis launchedAt) : seul un signal postérieur à launchedAt compte.
  async function renderRunningCard(reviewId?: string) {
    const node = {
      id: "agent1",
      type: "agent",
      position: { x: 0, y: 0 },
      data: {
        title: "Reviewer",
        status: "idle",
        collapsed: false,
        terminal: { shell: "powershell", preset: "shell", cwd: "C:\\projet", sessionId: "s1" },
        reviewId,
        reviewer: reviewId ? "securite" : undefined,
      },
    } as unknown as BoardNode;
    const store = createBoardStore(`ws-agent-card-${reviewId ?? "plain"}`, "C:\\projet", [node]);
    const props = { id: node.id, data: node.data, selected: false } as unknown as NodeProps<BoardNode>;
    await act(async () => {
      root.render(createElement(BoardContext.Provider, { value: store }, createElement(AgentCard, props)));
    });
    await act(async () => {
      await vi.waitFor(() => expect(store.getState().launchedAt.agent1).toBeDefined());
    });
    return store;
  }

  function signalRunning(store: ReturnType<typeof createBoardStore>) {
    act(() => store.setState({ signals: { agent1: { state: "running", at: Date.now() + 1 } } }));
  }

  it("garde l'erreur d'un reviewer quand un signal suivant arrive", async () => {
    const store = await renderRunningCard("rev-1");
    expect(vi.mocked(ptySpawn)).toHaveBeenCalled();
    act(() => store.getState().updateCard("agent1", { status: "error" }));

    signalRunning(store);

    expect(store.getState().nodes[0].data.status).toBe("error");
  });

  it("reprend le statut du signal pour une carte hors review, même après une erreur", async () => {
    const store = await renderRunningCard();
    act(() => store.getState().updateCard("agent1", { status: "error" }));

    signalRunning(store);

    expect(store.getState().nodes[0].data.status).toBe("running");
  });
});
