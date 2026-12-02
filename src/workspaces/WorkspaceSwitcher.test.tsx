// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createBoardStore } from "../canvas/boardStore";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { useWorkspaceStore } from "./workspaceStore";

vi.mock("./workspaceApi");
vi.mock("../canvas/persistence");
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

describe("WorkspaceSwitcher", () => {
  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  afterEach(() => {
    unmounts.forEach((unmount) => unmount());
    unmounts = [];
    useWorkspaceStore.setState({ workspaces: [], activeId: null, open: {}, error: null });
  });

  it("demande la réorganisation du board actif depuis le bouton Réorganiser", async () => {
    const store = createBoardStore("ws-1", "C:\\projet", []);
    useWorkspaceStore.setState({
      workspaces: [
        { id: "ws-1", name: "Projet", folder: "C:\\projet", createdAt: 0, lastOpenedAt: null, folderExists: true },
      ],
      activeId: "ws-1",
      open: { "ws-1": { store, detach: () => {} } },
    });
    const container = await render();
    const button = container.querySelector<HTMLButtonElement>(".workspace-reorganize");
    const before = store.getState().reorganizeRequests;

    await act(async () => {
      button?.click();
    });

    expect(button?.textContent).toBe("Réorganiser");
    expect(store.getState().reorganizeRequests).toBe(before + 1);
  });
});
