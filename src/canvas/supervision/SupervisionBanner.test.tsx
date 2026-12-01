// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardContext, createBoardStore, type BoardStore } from "../boardStore";
import type { BoardNode, CardStatus } from "../types";
import { hooksStatus } from "./hookConfig";
import { SupervisionBanner } from "./SupervisionBanner";

vi.mock("./hookConfig", () => ({ hooksStatus: vi.fn() }));

const flow = vi.hoisted(() => ({ fitView: vi.fn() }));
vi.mock("@xyflow/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xyflow/react")>()),
  useReactFlow: () => flow,
}));

function agent(id: string, title: string, status: CardStatus): BoardNode {
  return {
    id,
    type: "agent",
    position: { x: 0, y: 0 },
    data: {
      title,
      status,
      collapsed: false,
      terminal: { shell: "powershell", preset: "copilot", cwd: "", sessionId: `session-${id}` },
    },
  };
}

let unmounts: Array<() => void> = [];

function render(store: BoardStore): HTMLDivElement {
  const container = document.createElement("div");
  const root: Root = createRoot(container);
  act(() => {
    root.render(createElement(BoardContext.Provider, { value: store }, createElement(SupervisionBanner)));
  });
  unmounts.push(() => act(() => root.unmount()));
  return container;
}

describe("SupervisionBanner", () => {
  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
  });

  beforeEach(() => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: true });
    flow.fitView.mockClear();
  });

  afterEach(() => {
    unmounts.forEach((unmount) => unmount());
    unmounts = [];
  });

  it("affiche les trois compteurs à zéro quand aucun groupe n'a d'entrée", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("idle", "Repos", "idle")]);
    const container = render(store);

    const counts = Array.from(container.querySelectorAll(".supervision-banner__count"), (el) => el.textContent);
    expect(counts).toEqual(["En attente 0", "Actif 0", "Erreur 0"]);
    expect(
      Array.from(container.querySelectorAll(".supervision-banner__count"), (el) => el.getAttribute("title")),
    ).toEqual([
      "En attente : un agent attend votre réponse",
      "Actif : agents en cours d'exécution",
      "Erreur : agents en erreur",
    ]);
    expect(container.querySelector(".supervision-banner__entries")).toBeNull();
  });

  it("affiche le compteur en attente et l'entrée de la carte en attente", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);

    const waitingCount = container.querySelector(".supervision-banner__count");
    expect(waitingCount?.textContent).toBe("En attente 1");
    expect(waitingCount?.getAttribute("aria-label")).toBe("En attente : 1");
    expect(container.querySelector(".supervision-banner__entry")?.textContent).toBe("Relecture En attente");
  });

  it("hooks désactivés : lien vers les réglages, sans entrée en attente", async () => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: false });
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);
    await act(async () => {});

    expect(container.querySelector(".supervision-banner__count")?.textContent).toBe("En attente 0");
    expect(container.querySelector(".supervision-banner__entry .supervision-banner__group")?.textContent).toBe(
      "Actif",
    );

    const link = container.querySelector<HTMLButtonElement>(".supervision-banner__settings");
    expect(link?.textContent).toBe("Hooks désactivés — ouvrir les réglages");
    link?.click();
    expect(store.getState().settingsOpen).toBe(true);
  });

  it("hooks activés : aucun lien vers les réglages", async () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);
    await act(async () => {});

    expect(container.querySelector(".supervision-banner__count")?.textContent).toBe("En attente 1");
  });

  it("regroupe les entrées par groupe de canevas, « Sans groupe » en dernier", () => {
    const group: BoardNode = {
      id: "g1",
      type: "group",
      position: { x: 0, y: 0 },
      data: { title: "Backend", status: "idle", collapsed: false },
    };
    const inGroup: BoardNode = { ...agent("w1", "Relecture", "running"), parentId: "g1" };
    const loose = agent("a1", "Sans rien", "running");
    const store = createBoardStore("ws-1", "C:\\projet", [loose, group, inGroup]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);

    const headings = Array.from(container.querySelectorAll(".supervision-banner__heading"), (el) => el.textContent);
    expect(headings).toEqual(["Backend", "Sans groupe"]);
    const names = Array.from(container.querySelectorAll(".supervision-banner__section"), (section) =>
      Array.from(section.querySelectorAll(".supervision-banner__name"), (el) => el.textContent),
    );
    expect(names).toEqual([["Relecture"], ["Sans rien"]]);
  });

  it("expose une région nommée et un vrai bouton par entrée", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);

    expect(container.querySelector('[role="region"]')?.getAttribute("aria-label")).toBe("Supervision des agents");
    expect(container.querySelector("li > button.supervision-banner__entry")?.getAttribute("type")).toBe("button");
    expect(container.querySelector('[role="button"]')).toBeNull();
  });

  it("clic sur une entrée : ajuste la vue sur la carte puis donne le focus à son terminal", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);
    const card = document.createElement("div");
    card.className = "react-flow__node";
    card.dataset.id = "w1";
    const terminal = document.createElement("textarea");
    terminal.className = "xterm-helper-textarea";
    card.append(terminal);
    document.body.append(card);

    container.querySelector<HTMLElement>(".supervision-banner__entry")?.click();

    expect(flow.fitView).toHaveBeenCalledWith({ nodes: [{ id: "w1" }], padding: 200, duration: 300 });
    expect(document.activeElement).toBe(terminal);
    card.remove();
  });

  it("clic sur une entrée d'une carte repliée : la déplie, puis ajuste la vue et donne le focus", async () => {
    const node = agent("w1", "Relecture", "running");
    node.data.collapsed = true;
    const store = createBoardStore("ws-1", "C:\\projet", [node]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);
    const card = document.createElement("div");
    card.className = "react-flow__node";
    card.dataset.id = "w1";
    const terminal = document.createElement("textarea");
    terminal.className = "xterm-helper-textarea";
    card.append(terminal);
    document.body.append(card);

    container.querySelector<HTMLElement>(".supervision-banner__entry")?.click();

    expect(store.getState().nodes.find((n) => n.id === "w1")?.data.collapsed).toBe(false);
    expect(flow.fitView).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(flow.fitView).toHaveBeenCalledWith({ nodes: [{ id: "w1" }], padding: 200, duration: 300 });
    expect(document.activeElement).toBe(terminal);
    card.remove();
  });
});
