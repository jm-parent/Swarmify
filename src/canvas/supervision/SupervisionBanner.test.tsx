// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardContext, createBoardStore, type BoardStore } from "../boardStore";
import type { BoardNode, CardStatus } from "../types";
import { hooksStatus } from "./hookConfig";
import { SupervisionBanner } from "./SupervisionBanner";

vi.mock("./hookConfig", () => ({ hooksStatus: vi.fn() }));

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

  it("affiche le compteur en attente quand une carte attend une réponse", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);

    const waitingCount = container.querySelector(".supervision-banner__count");
    expect(waitingCount?.textContent).toBe("En attente 1");
    expect(waitingCount?.getAttribute("aria-label")).toBe("En attente : 1");
    expect(container.querySelector(".supervision-banner__entries")).toBeNull();
  });

  it("hooks désactivés : lien vers les réglages, sans entrée en attente", async () => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: false });
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);
    await act(async () => {});

    expect(container.querySelector(".supervision-banner__count")?.textContent).toBe("En attente 0");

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

  it("expose une région nommée", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);

    expect(container.querySelector('[role="region"]')?.getAttribute("aria-label")).toBe("Supervision des agents");
  });
});
