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
// Rend le logo de rôle et le titre dans le DOM ; garde les props pour tester le câblage vers CardFrame.
const frame = vi.hoisted(() => ({
  props: null as null | { titleValue?: string; onTitleChange?: (value: string) => void },
}));
vi.mock("./CardFrame", () => ({
  CardFrame: (props: { children: ReactNode; leading?: ReactNode; titleValue?: string; onTitleChange?: (value: string) => void }) => {
    frame.props = props;
    return createElement(Fragment, null, props.leading, createElement("span", { className: "card-title" }, props.titleValue), props.children);
  },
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

describe("AgentCard", () => {
  let container: HTMLDivElement;
  let root: Root;
  let cardCount = 0;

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

  // Rend une carte agent sans attendre son lancement : seules ses props visuelles comptent ici.
  async function renderAgent(data: Record<string, unknown>) {
    const node = {
      id: "agent2",
      type: "agent",
      position: { x: 0, y: 0 },
      data: { title: "Dev", status: "idle", collapsed: false, terminal: { shell: "powershell", preset: "shell", cwd: "C:\\projet" }, ...data },
    } as unknown as BoardNode;
    const store = createBoardStore(`ws-agent-view-${++cardCount}`, "C:\\projet", [node]);
    const props = { id: node.id, data: node.data, selected: false } as unknown as NodeProps<BoardNode>;
    await act(async () => {
      root.render(createElement(BoardContext.Provider, { value: store }, createElement(AgentCard, props)));
    });
    return store;
  }

  it("affiche le prénom recruté (displayName) plutôt que le titre", async () => {
    await renderAgent({ title: "Ancien", displayName: "Léa", personId: "lea-1" });

    expect(container.querySelector(".card-title")?.textContent).toBe("Léa");
  });

  it("affiche le titre d'une carte héritée sans displayName", async () => {
    await renderAgent({ title: "Reviewer" });

    expect(container.querySelector(".card-title")?.textContent).toBe("Reviewer");
  });

  it("écrit le prénom dans displayName et title, sans changer personId", async () => {
    const store = await renderAgent({ title: "Léa", displayName: "Léa", personId: "lea-1" });

    act(() => frame.props?.onTitleChange?.("Marc"));

    const data = store.getState().nodes[0].data;
    expect(data.displayName).toBe("Marc");
    expect(data.title).toBe("Marc");
    expect(data.personId).toBe("lea-1");
  });

  it.each([
    ["orchestrateur (orchestrator)", { orchestrator: { reviewId: "r1" } }, "Orchestrateur"],
    ["orchestrateur de correction", { correction: { reviewId: "r1", role: "orchestrateur" } }, "Orchestrateur"],
    ["architecte", { correction: { reviewId: "r1", role: "architecte" } }, "Architecte"],
  ])("affiche un logo de rôle pour %s", async (_label, extra, title) => {
    await renderAgent({ displayName: "Léa", ...extra });

    expect(container.querySelector(`[title="${title}"]`)).not.toBeNull();
    expect(container.textContent).not.toContain("Orchestrateur");
  });

  it.each([
    ["relecteur", { reviewId: "rev-1", reviewer: "securite" }],
    ["dev", { correction: { reviewId: "r1", role: "dev" } }],
  ])("n'affiche aucun logo de rôle pour un %s", async (_label, extra) => {
    await renderAgent({ displayName: "Léa", ...extra });

    expect(container.querySelector(".card-role")).toBeNull();
  });
});
