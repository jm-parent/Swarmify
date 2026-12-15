// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hooksStatus, installHooks, uninstallHooks } from "../canvas/supervision/hookConfig";
import { getArchiveDir, setArchiveDir } from "./archiveDirConfig";
import { loadOrchestratorModel, saveOrchestratorModel } from "./orchestratorModelConfig";
import { SettingsScreen } from "./SettingsScreen";

vi.mock("../canvas/supervision/hookConfig", () => ({
  hooksStatus: vi.fn(),
  installHooks: vi.fn(),
  uninstallHooks: vi.fn(),
}));

vi.mock("./archiveDirConfig", () => ({
  getArchiveDir: vi.fn(),
  setArchiveDir: vi.fn(),
}));

vi.mock("./orchestratorModelConfig", () => ({
  loadOrchestratorModel: vi.fn(),
  saveOrchestratorModel: vi.fn(),
}));

const DEFAULT_ARCHIVE_DIR = "C:\\Users\\jm\\Desktop\\swarmify-archive";

let unmounts: Array<() => void> = [];

function typeInto(input: HTMLInputElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setValue?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function archiveInput(container: HTMLElement): HTMLInputElement | null {
  return container.querySelector<HTMLInputElement>("input[type=text]");
}

function saveButton(container: HTMLElement): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Enregistrer");
}

async function render(onClose: () => void = () => {}): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(createElement(SettingsScreen, { onClose }));
  });
  unmounts.push(() => act(() => root.unmount()));
  return container;
}

describe("SettingsScreen", () => {
  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  beforeEach(() => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: false });
    vi.mocked(getArchiveDir).mockResolvedValue(DEFAULT_ARCHIVE_DIR);
    vi.mocked(loadOrchestratorModel).mockResolvedValue("claude-sonnet-5.5");
  });

  afterEach(() => {
    unmounts.forEach((unmount) => unmount());
    unmounts = [];
    vi.clearAllMocks();
  });

  it("affiche le dossier d'archive renvoyé par getArchiveDir", async () => {
    const container = await render();

    expect(archiveInput(container)?.value).toBe(DEFAULT_ARCHIVE_DIR);
  });

  it("désactive l'enregistrement tant que le dossier d'archive n'est pas chargé", async () => {
    let resolveDir: (value: string) => void = () => {};
    vi.mocked(getArchiveDir).mockReturnValue(new Promise<string>((resolve) => (resolveDir = resolve)));
    const container = await render();

    expect(archiveInput(container)?.disabled).toBe(true);
    expect(saveButton(container)?.disabled).toBe(true);

    await act(async () => {
      resolveDir(DEFAULT_ARCHIVE_DIR);
    });

    expect(archiveInput(container)?.disabled).toBe(false);
    expect(saveButton(container)?.disabled).toBe(false);
  });

  it("enregistre le dossier saisi via setArchiveDir", async () => {
    vi.mocked(setArchiveDir).mockResolvedValue("D:\\Archives\\swarmify");
    const container = await render();
    const input = archiveInput(container);

    await act(async () => {
      typeInto(input!, "D:\\Archives\\swarmify");
    });
    await act(async () => {
      saveButton(container)?.click();
    });

    expect(setArchiveDir).toHaveBeenCalledWith("D:\\Archives\\swarmify");
    expect(archiveInput(container)?.value).toBe("D:\\Archives\\swarmify");
  });

  it("affiche le refus de setArchiveDir sans modifier le dossier confirmé", async () => {
    const refus = "Dossier d'archive invalide : le chemin doit être absolu.";
    vi.mocked(setArchiveDir).mockRejectedValue(refus);
    const container = await render();
    const input = archiveInput(container);

    await act(async () => {
      typeInto(input!, "relatif/archive");
    });
    await act(async () => {
      saveButton(container)?.click();
    });

    expect(container.querySelector(".settings-error")?.textContent).toBe(refus);
    expect(container.querySelector("[role=alert]")?.textContent).toBe(refus);
    expect(archiveInput(container)?.value).toBe("relatif/archive");
  });

  it("une valeur vide réinitialise et affiche la valeur par défaut renvoyée", async () => {
    vi.mocked(setArchiveDir).mockResolvedValue(DEFAULT_ARCHIVE_DIR);
    const container = await render();
    const input = archiveInput(container);

    await act(async () => {
      typeInto(input!, "");
    });
    await act(async () => {
      saveButton(container)?.click();
    });

    expect(setArchiveDir).toHaveBeenCalledWith("");
    expect(archiveInput(container)?.value).toBe(DEFAULT_ARCHIVE_DIR);
  });

  it("enregistre le modèle de l'orchestrateur choisi via saveOrchestratorModel", async () => {
    vi.mocked(saveOrchestratorModel).mockResolvedValue(undefined);
    const container = await render();
    const select = container.querySelector<HTMLSelectElement>("#orchestrator-model");

    await act(async () => {
      select!.value = "claude-opus-5.5";
      select!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      select!.parentElement?.querySelector("button")?.click();
    });

    expect(saveOrchestratorModel).toHaveBeenCalledWith("claude-opus-5.5");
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
