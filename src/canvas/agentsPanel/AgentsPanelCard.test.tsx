// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardContext, createBoardStore, type BoardStore } from "../boardStore";
import { useHooksEnabled } from "../supervision/useHooksEnabled";
import { useJumpToCard } from "../supervision/useJumpToCard";
import type { BoardNode, CardStatus } from "../types";
import { AgentsPanelCard } from "./AgentsPanelCard";

vi.mock("../supervision/useHooksEnabled", () => ({ useHooksEnabled: vi.fn(() => true) }));
vi.mock("../supervision/useJumpToCard", () => ({ useJumpToCard: vi.fn() }));

const jumpToCard = vi.fn<(cardId: string) => void>();

function agent(id: string, title: string, status: CardStatus, preset: "copilot" | "claude" | "shell" = "copilot"): BoardNode {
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

function render(store: BoardStore, id = "panel"): { container: HTMLDivElement; unmount: () => void } {
  const container = document.createElement("div");
  const root: Root = createRoot(container);
  const props = { id, data: panel.data, selected: false, type: "agents-panel", dragging: false } as never;
  act(() => {
    root.render(
      createElement(BoardContext.Provider, { value: store }, createElement(AgentsPanelCard, props)),
    );
  });
  let mounted = true;
  const unmount = () => {
    if (!mounted) return;
    mounted = false;
    act(() => root.unmount());
  };
  unmounts.push(unmount);
  return { container, unmount };
}

function rowNames(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll(".agents-panel-name"), (el) => el.textContent ?? "");
}

function filterButton(container: HTMLElement, label: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>(".agents-panel-filter")).find((el) =>
    el.textContent?.startsWith(`${label} (`),
  );
  if (!button) throw new Error(`filtre « ${label} » introuvable`);
  return button;
}

function clickFilter(container: HTMLElement, label: string): void {
  act(() => filterButton(container, label).click());
}

function filterLabels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll(".agents-panel-filter"), (el) => el.textContent ?? "");
}

function isPressed(container: HTMLElement, label: string): boolean {
  return filterButton(container, label).getAttribute("aria-pressed") === "true";
}

function headings(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll(".agents-panel-heading__title"), (el) => el.textContent ?? "");
}

function rowButton(container: HTMLElement, name: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (el) => el.getAttribute("aria-label")?.startsWith(`Aller à l'agent ${name},`) === true,
  );
  if (!button) throw new Error(`ligne « ${name} » introuvable`);
  return button;
}

describe("AgentsPanelCard", () => {
  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
  });

  beforeEach(() => {
    vi.mocked(useHooksEnabled).mockReturnValue(true);
    vi.mocked(useJumpToCard).mockReturnValue(jumpToCard);
    jumpToCard.mockClear();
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
    const presets = Array.from(container.querySelectorAll<HTMLElement>(".agents-panel-preset"));
    expect(presets.map((el) => el.getAttribute("title"))).toEqual(["Copilot CLI", "Claude Code"]);
    expect(presets.every((el) => el.querySelector("svg") !== null)).toBe(true);
    expect(Array.from(container.querySelectorAll(".agents-panel-row .card-state-label"), (el) => el.textContent)).toEqual([
      "En attente",
      "Inactif",
    ]);
    expect(Array.from(container.querySelectorAll(".agents-panel-heading__counts"), (el) => el.textContent)).toEqual([
      "1 agent · 0 actif · 1 en attente",
      "1 agent · 0 actif · 0 en attente",
    ]);
  });

  it("affiche le libellé du preset en texte visible à côté du logo, y compris « Shell seul »", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [
      agent("c1", "Relecture", "idle", "copilot"),
      agent("s1", "Terminal", "idle", "shell"),
      panel,
    ]);
    const { container } = render(store);

    const labels = Array.from(container.querySelectorAll(".agents-panel-preset__label"), (el) => el.textContent);
    expect(labels).toEqual(["Copilot CLI", "Shell seul"]);
  });

  it("affiche le rôle et l'affectation d'une ligne quand ils existent, et rien quand ils sont absents", () => {
    const staffed: BoardNode = {
      ...agent("p1", "Léo", "idle"),
      data: { ...agent("p1", "Léo", "idle").data, role: "reviewer", assignment: "en mission" },
    };
    const store = createBoardStore("ws-1", "C:\\projet", [staffed, agent("p2", "Zoé", "idle"), panel]);
    const { container } = render(store);

    const leo = rowButton(container, "Léo");
    expect(leo.querySelector(".card-role")?.textContent).toBe("Relecteur");
    expect(leo.querySelector(".agents-panel-assignment")?.textContent).toBe("en mission");
    const zoe = rowButton(container, "Zoé");
    expect(zoe.querySelector(".card-role")).toBeNull();
    expect(zoe.querySelector(".agents-panel-assignment")).toBeNull();
  });

  it("l'aria-label d'une ligne annonce le rôle et l'affectation, dans l'ordre visuel", () => {
    const orchestrator: BoardNode = {
      ...agent("o1", "Léo", "running"),
      data: { ...agent("o1", "Léo", "running").data, role: "orchestrateur", assignment: "en mission" },
    };
    const store = createBoardStore("ws-1", "C:\\projet", [orchestrator, panel]);
    const { container } = render(store);

    expect(rowButton(container, "Léo").getAttribute("aria-label")).toBe(
      "Aller à l'agent Léo, Orchestrateur, en mission, Actif, Copilot CLI",
    );
  });

  it("affiche la légende des quatre statuts, avec le même rendu que les lignes, même sans agent", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [panel]);
    const { container } = render(store);

    const legend = container.querySelector(".agents-panel-legend");
    expect(legend?.getAttribute("aria-label")).toBe("Légende des statuts");
    expect(Array.from(legend?.querySelectorAll(".card-state-label") ?? [], (el) => el.textContent)).toEqual([
      "En attente",
      "Actif",
      "Erreur",
      "Inactif",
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
    expect(container.querySelector(".agents-panel-heading__counts")?.textContent).toBe("1 agent · 1 actif · 0 en attente");
  });

  it("hooks désactivés : la légende n'affiche pas « En attente », état que le panneau ne peut pas produire", () => {
    vi.mocked(useHooksEnabled).mockReturnValue(false);
    const store = createBoardStore("ws-1", "C:\\projet", [panel]);
    const { container } = render(store);

    const legend = container.querySelector(".agents-panel-legend");
    expect(Array.from(legend?.querySelectorAll(".card-state-label") ?? [], (el) => el.textContent)).toEqual([
      "Actif",
      "Erreur",
      "Inactif",
    ]);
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

  it("filtres : chaque clic ne garde que ses lignes, les compteurs restent, le bouton pressé suit", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [
      agent("run", "Actif", "running"),
      agent("wait", "Attente", "running"),
      agent("idle", "Repos", "idle"),
      agent("err", "Panne", "error"),
      panel,
    ]);
    store.setState({ signals: { wait: { state: "waiting", at: 1 } } });
    const { container } = render(store);

    expect(filterLabels(container)).toEqual(["Tous (4)", "Actifs (1)", "En attente (1)"]);
    expect(container.querySelector(".agents-panel-filters")?.classList.contains("nodrag")).toBe(true);
    expect(isPressed(container, "Tous")).toBe(true);
    expect(rowNames(container)).toEqual(["Attente", "Actif", "Panne", "Repos"]);

    clickFilter(container, "Actifs");
    expect(rowNames(container)).toEqual(["Actif"]);
    expect(isPressed(container, "Actifs")).toBe(true);
    expect(isPressed(container, "Tous")).toBe(false);
    expect(filterLabels(container)).toEqual(["Tous (4)", "Actifs (1)", "En attente (1)"]);

    clickFilter(container, "En attente");
    expect(rowNames(container)).toEqual(["Attente"]);
    expect(isPressed(container, "En attente")).toBe(true);

    clickFilter(container, "Tous");
    expect(rowNames(container)).toEqual(["Attente", "Actif", "Panne", "Repos"]);
    expect(isPressed(container, "Tous")).toBe(true);
  });

  it("masque les sections sans ligne visible sous le filtre actif", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [
      group("g1", "Backend"),
      group("g2", "Frontend"),
      { ...agent("b-run", "Serveur", "running"), parentId: "g1" },
      { ...agent("f-idle", "Client", "idle"), parentId: "g2" },
      panel,
    ]);
    const { container } = render(store);
    expect(headings(container)).toEqual(["Backend", "Frontend"]);

    clickFilter(container, "Actifs");

    expect(headings(container)).toEqual(["Backend"]);
    expect(rowNames(container)).toEqual(["Serveur"]);
  });

  it("affiche « Aucun agent dans ce filtre » sans section, et garde les filtres visibles", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("idle", "Repos", "idle"), panel]);
    const { container } = render(store);

    clickFilter(container, "En attente");

    expect(container.querySelector(".agents-panel-empty")?.textContent).toBe("Aucun agent dans ce filtre");
    expect(container.querySelector(".agents-panel-section")).toBeNull();
    expect(filterLabels(container)).toEqual(["Tous (1)", "Actifs (0)", "En attente (0)"]);
  });

  it("hooks désactivés : « En attente (0) » reste cliquable et affiche le message de filtre vide", () => {
    vi.mocked(useHooksEnabled).mockReturnValue(false);
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running"), panel]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const { container } = render(store);

    expect(filterButton(container, "En attente").disabled).toBe(false);
    clickFilter(container, "En attente");

    expect(isPressed(container, "En attente")).toBe(true);
    expect(container.querySelector(".agents-panel-empty")?.textContent).toBe("Aucun agent dans ce filtre");
  });

  it("sans agent, les trois filtres restent visibles à zéro avec le message d'état vide", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [panel]);
    const { container } = render(store);

    expect(filterLabels(container)).toEqual(["Tous (0)", "Actifs (0)", "En attente (0)"]);
    expect(container.querySelector(".agents-panel-empty")?.textContent).toBe("Aucun agent sur ce canevas");
  });

  it("deux panneaux sur le même canevas gardent chacun leur filtre", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [
      agent("run", "Actif", "running"),
      agent("idle", "Repos", "idle"),
      panel,
      { ...panel, id: "panel-2" },
    ]);
    const first = render(store, "panel");
    const second = render(store, "panel-2");

    clickFilter(first.container, "Actifs");

    expect(rowNames(first.container)).toEqual(["Actif"]);
    expect(rowNames(second.container)).toEqual(["Actif", "Repos"]);
    expect(isPressed(second.container, "Tous")).toBe(true);
  });

  it("clic sur une ligne appelle useJumpToCard avec l'identifiant de la carte", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [
      agent("a1", "Relecture", "running"),
      agent("a2", "Repos", "idle"),
      panel,
    ]);
    const { container } = render(store);

    act(() => rowButton(container, "Repos").click());

    expect(jumpToCard).toHaveBeenCalledTimes(1);
    expect(jumpToCard).toHaveBeenCalledWith("a2");
  });

  it("le clic sur une ligne ne remonte pas au nœud : aucun clic n'atteint le conteneur parent", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("a1", "Relecture", "running"), panel]);
    const { container } = render(store);
    const nodeWrapper = document.createElement("div");
    const onNodeClick = vi.fn();
    nodeWrapper.addEventListener("click", onNodeClick);
    nodeWrapper.appendChild(container);

    act(() => rowButton(container, "Relecture").click());

    expect(jumpToCard).toHaveBeenCalledWith("a1");
    expect(onNodeClick).not.toHaveBeenCalled();
  });

  it("la croix d'une ligne retire l'agent inactif ; un agent actif demande confirmation avant d'être retiré", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [
      agent("a1", "Relecture", "running"),
      agent("a2", "Repos", "idle"),
      panel,
    ]);
    const { container } = render(store);
    const closeOf = (name: string) =>
      container.querySelector<HTMLButtonElement>(`button[aria-label="Retirer ${name} du canevas"]`);

    act(() => closeOf("Repos")?.click());
    expect(store.getState().nodes.map((n) => n.id)).not.toContain("a2");

    act(() => closeOf("Relecture")?.click());
    expect(store.getState().nodes.map((n) => n.id)).toContain("a1");
    const confirm = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === "Retirer l'agent",
    );
    expect(confirm).toBeDefined();
    act(() => confirm?.click());
    expect(store.getState().nodes.map((n) => n.id)).not.toContain("a1");
  });

  it("revient à « Tous » après un nouveau montage", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [
      agent("run", "Actif", "running"),
      agent("idle", "Repos", "idle"),
      panel,
    ]);
    const first = render(store);
    clickFilter(first.container, "Actifs");
    expect(rowNames(first.container)).toEqual(["Actif"]);

    first.unmount();
    const reloaded = render(store);

    expect(isPressed(reloaded.container, "Tous")).toBe(true);
    expect(rowNames(reloaded.container)).toEqual(["Actif", "Repos"]);
  });
});
