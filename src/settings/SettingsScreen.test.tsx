// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { hooksStatus, installHooks, uninstallHooks } from "../canvas/supervision/hookConfig";
import { SettingsScreen } from "./SettingsScreen";

vi.mock("../canvas/supervision/hookConfig", () => ({
  hooksStatus: vi.fn(),
  installHooks: vi.fn(),
  uninstallHooks: vi.fn(),
}));

let unmounts: Array<() => void> = [];

async function render(
  onClose: () => void = () => {},
  onOpenDesignSystem: () => void = () => {},
): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(createElement(SettingsScreen, { onClose, onOpenDesignSystem }));
  });
  unmounts.push(() => act(() => root.unmount()));
  return container;
}

describe("SettingsScreen", () => {
  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  afterEach(() => {
    unmounts.forEach((unmount) => unmount());
    unmounts = [];
    vi.clearAllMocks();
  });

  it("reflète l'état renvoyé par hooksStatus", async () => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: true });
    const container = await render();

    expect(container.querySelector<HTMLInputElement>("input[role=switch]")?.checked).toBe(true);
  });

  it("affiche le message d'erreur quand l'installation échoue", async () => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: false });
    vi.mocked(installHooks).mockRejectedValue(new Error("JSON invalide"));
    const container = await render();
    const toggle = container.querySelector<HTMLInputElement>("input[role=switch]");

    await act(async () => {
      toggle?.click();
    });

    expect(installHooks).toHaveBeenCalledOnce();
    expect(uninstallHooks).not.toHaveBeenCalled();
    expect(container.querySelector(".settings-error")?.textContent).toBe("JSON invalide");
    expect(toggle?.checked).toBe(false);
  });

  it("affiche les messages d'un rapport en erreur sans rejet", async () => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: false });
    vi.mocked(installHooks).mockResolvedValue({
      claude: "error",
      codex: "skipped",
      copilot: "skipped",
      messages: ["settings.json : JSON invalide"],
    });
    const container = await render();
    const toggle = container.querySelector<HTMLInputElement>("input[role=switch]");

    await act(async () => {
      toggle?.click();
    });

    expect(container.querySelector(".settings-error")?.textContent).toBe("settings.json : JSON invalide");
    expect(toggle?.checked).toBe(false);
  });

  it("le bouton « Design system » appelle onOpenDesignSystem une fois, sans fermer l'écran", async () => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: false });
    const onClose = vi.fn();
    const onOpenDesignSystem = vi.fn();
    const container = await render(onClose, onOpenDesignSystem);
    const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (candidate) => candidate.textContent === "Design system",
    );

    await act(async () => {
      button?.click();
    });

    expect(onOpenDesignSystem).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Échap ferme l'écran sans atteindre les écouteurs de fenêtre", async () => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: false });
    const onClose = vi.fn();
    const windowListener = vi.fn();
    window.addEventListener("keydown", windowListener);
    unmounts.push(() => window.removeEventListener("keydown", windowListener));
    await render(onClose);

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    expect(onClose).toHaveBeenCalledOnce();
    expect(windowListener).not.toHaveBeenCalled();
  });
});
