// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardContext, createBoardStore, type BoardStore } from "../boardStore";
import { useHooksEnabled } from "../supervision/useHooksEnabled";
import type { BoardNode, CardStatus } from "../types";
import { AgentsPanelCard } from "./AgentsPanelCard";

vi.mock("../supervision/useHooksEnabled", () => ({ useHooksEnabled: vi.fn(() => true) }));

function agent(id: string, title: string, status: CardStatus, preset: "copilot" | "claude" = "copilot"): BoardNode {
  return {
    id,
    type: "agent",
    position: { x: 0, y: 0 },
    data: {
      title,
      status,
      collapsed: false,
      terminal: { shell: "powershell", preset, cwd: "", sessionId: `session-${id}` },
    },
  };
}

function group(id: string, title: string): BoardNode {
  return { id, type: "group", position: { x: 0, y: 0 }, data: { title, status: "idle", collapsed: false } };
}

const panel: BoardNode = {
  id: "panel",
  type: "agents-panel",
  position: { x: 0, y: 0 },
  data: { title: "Gestion des Agents", status: "idle", collapsed: false },
};

let unmounts: Array<() => void> = [];

function render(store: BoardStore): { container: HTMLDivElement; root: Root } {
  const container = document.createElement("div");
  const root: Root = createRoot(container);
  const props = { id: "panel", data: panel.data, selected: false, type: "agents-panel", dragging: false } as never;
  act(() => {
    root.render(
      createElement(BoardContext.Provider, { value: store }, createElement(AgentsPanelCard, props)),
    );
  });
  unmounts.push(() => act(() => root.unmount()));
  return { container, root };
}

function rowNames(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll(".agents-panel-name"), (el) => el.textContent ?? "");
}

describe("AgentsPanelCard", () => {
  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
  });

  beforeEach(() => {
    vi.mocked(useHooksEnabled).mockReturnValue(true);
  });

  afterEach(() => {
    unmounts.forEach((unmount) => unmount());
    unmounts = [];
  });

  it("affiche les sections par groupe, « Sans groupe » en dernier, et les lignes avec preset et pastille", () => {
    const inGroup: BoardNode = { ...agent("w1", "Relecture", "running"), parentId: "g1" };
    const loose = agent("a1", "Sans rien", "idle", "claude");
    const store = createBoardStore("ws-1", "C:\\projet", [loose, group("g1", "Front"), inGroup, panel]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const { container } = render(store);

    const headings = Array.from(container.querySelectorAll(".agents-panel-heading__title"), (el) => el.textContent);
    expect(headings).toEqual(["Front", "Sans groupe"]);
    expect(rowNames(container)).toEqual(["Relecture", "Sans rien"]);
    expect(Array.from(container.querySelectorAll(".agents-panel-avatar"), (el) => el.textContent)).toEqual(["RE", "SR"]);
    expect(Array.from(container.querySelectorAll(".agents-panel-preset"), (el) => el.textContent)).toEqual([
      "Copilot CLI",
      "Claude Code",
    ]);
    expect(Array.from(container.querySelectorAll(".card-state-label"), (el) => el.textContent)).toEqual([
      "En attente",
      "Inactif",
    ]);
    expect(Array.from(container.querySelectorAll(".agents-panel-heading__counts"), (el) => el.textContent)).toEqual([
      "1 · 0 actifs · 1 en attente",
      "1 · 0 actifs · 0 en attente",
    ]);
  });

  it("affiche le message d'état vide sans agent, sans section", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [panel]);
    const { container } = render(store);

    expect(container.querySelector(".agents-panel-empty")?.textContent).toBe("Aucun agent sur ce canevas");
    expect(container.querySelector(".agents-panel-section")).toBeNull();
  });

  it("porte nodrag et nowheel sur la liste et sur chaque ligne", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("a1", "Relecture", "running"), panel]);
    const { container } = render(store);

    const list = container.querySelector(".agents-panel-list");
    expect(list?.classList.contains("nodrag")).toBe(true);
    expect(list?.classList.contains("nowheel")).toBe(true);
    const rows = container.querySelectorAll(".agents-panel-row");
    expect(rows).toHaveLength(1);
    expect(rows[0].classList.contains("nodrag")).toBe(true);
    expect(rows[0].classList.contains("nowheel")).toBe(true);
  });

  it("hooks désactivés : un agent qui attend n'est pas classé « En attente »", () => {
    vi.mocked(useHooksEnabled).mockReturnValue(false);
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running"), panel]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const { container } = render(store);

    expect(container.querySelector(".card-state-label")?.textContent).toBe("Actif");
    expect(container.querySelector(".agents-panel-heading__counts")?.textContent).toBe("1 · 1 actifs · 0 en attente");
  });

  it("suit le store sans relecture : un nouveau signal met la pastille à jour", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running"), panel]);
    const { container } = render(store);
    expect(container.querySelector(".card-state-label")?.textContent).toBe("Actif");

    act(() => {
      store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    });

    expect(container.querySelector(".card-state-label")?.textContent).toBe("En attente");
  });
});
