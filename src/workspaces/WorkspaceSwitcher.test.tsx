// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createBoardStore } from "../canvas/boardStore";
import { hooksStatus } from "../canvas/supervision/hookConfig";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { useWorkspaceStore } from "./workspaceStore";

vi.mock("./workspaceApi");
vi.mock("../canvas/persistence");
vi.mock("../canvas/supervision/hookConfig", () => ({
  hooksStatus: vi.fn(),
  installHooks: vi.fn(),
  uninstallHooks: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

let unmounts: Array<() => void> = [];

async function render(): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(createElement(WorkspaceSwitcher));
  });
  unmounts.push(() => act(() => root.unmount()));
  return container;
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (candidate) => candidate.textContent === text,
  );
}

describe("WorkspaceSwitcher", () => {
  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  afterEach(() => {
    unmounts.forEach((unmount) => unmount());
    unmounts = [];
    vi.clearAllMocks();
    useWorkspaceStore.setState({ workspaces: [], activeId: null, open: {}, error: null });
  });

  function setupActiveWorkspace() {
    const store = createBoardStore("ws-1", "C:\\projet", []);
    useWorkspaceStore.setState({
      workspaces: [
        { id: "ws-1", name: "Projet", folder: "C:\\projet", createdAt: 0, lastOpenedAt: null, folderExists: true },
      ],
      activeId: "ws-1",
      open: { "ws-1": { store, detach: () => {} } },
    });
    return store;
  }

  it("n'affiche pas de bouton Réorganiser dans la barre du workspace", async () => {
    setupActiveWorkspace();
    const container = await render();

    expect(container.querySelector(".workspace-reorganize")).toBeNull();
  });

  it("ouvre la page Design system depuis Réglages", async () => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: false });
    setupActiveWorkspace();
    const container = await render();

    await act(async () => {
      container.querySelector<HTMLButtonElement>(".workspace-settings")?.click();
    });
    expect(container.querySelector(".settings-screen")).not.toBeNull();

    await act(async () => {
      buttonByText(container, "Design system")?.click();
    });

    expect(container.querySelector(".settings-screen")).toBeNull();
    expect(container.querySelector(".ds-page .ds-title")?.textContent).toBe("Design system");
  });

  it("Échap sur la page Design system revient à Réglages", async () => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: false });
    setupActiveWorkspace();
    const container = await render();

    await act(async () => {
      container.querySelector<HTMLButtonElement>(".workspace-settings")?.click();
    });
    await act(async () => {
      buttonByText(container, "Design system")?.click();
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(container.querySelector(".ds-page")).toBeNull();
    expect(container.querySelector(".settings-screen")).not.toBeNull();
  });

  it("réouvrir Réglages après les avoir fermés affiche Réglages, pas la page Design system", async () => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: false });
    const store = setupActiveWorkspace();
    const container = await render();

    await act(async () => {
      container.querySelector<HTMLButtonElement>(".workspace-settings")?.click();
    });
    await act(async () => {
      buttonByText(container, "Design system")?.click();
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button[aria-label=Fermer]")?.click();
    });
    expect(store.getState().settingsOpen).toBe(false);
    expect(container.querySelector(".settings-screen")).toBeNull();

    await act(async () => {
      container.querySelector<HTMLButtonElement>(".workspace-settings")?.click();
    });

    expect(container.querySelector(".settings-screen")).not.toBeNull();
    expect(container.querySelector(".ds-page")).toBeNull();
  });
});
