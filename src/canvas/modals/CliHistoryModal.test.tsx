// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { agentLogPath } from "../agentLog";
import { CliHistoryModal } from "./CliHistoryModal";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../agentLog", () => ({ agentLogPath: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const logPathMock = vi.mocked(agentLogPath);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const logPath = "C:\\ws\\logs\\leo.log";

describe("CliHistoryModal", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onClose = vi.fn();

  const render = async () => {
    await act(async () => {
      root.render(<CliHistoryModal workspaceId="ws-1" personId="leo" title="Léo" onClose={onClose} />);
    });
  };

  beforeEach(() => {
    invokeMock.mockReset();
    logPathMock.mockReset();
    logPathMock.mockResolvedValue(logPath);
    onClose.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("affiche le texte lu, sans séquences ANSI", async () => {
    invokeMock.mockResolvedValue("\x1b[32mOK\x1b[0m : prêt\n");
    await render();

    expect(invokeMock).toHaveBeenCalledWith("read_agent_log", { path: logPath });
    const pre = document.querySelector("pre.brief-content");
    expect(pre?.textContent).toBe("OK : prêt\n");
  });

  it("affiche « Aucun échange pour l'instant » quand le journal est vide", async () => {
    invokeMock.mockResolvedValue("");
    await render();

    expect(document.body.textContent).toContain("Aucun échange pour l'instant");
    expect(document.querySelector("pre")).toBeNull();
  });

  it("affiche « Historique indisponible » suivi de l'erreur quand la lecture échoue", async () => {
    invokeMock.mockRejectedValue("journal hors du dossier");
    await render();

    expect(document.body.textContent).toContain("Historique indisponible");
    expect(document.body.textContent).toContain("journal hors du dossier");
    expect(document.querySelector("pre")).toBeNull();
  });

  it("relit le journal toutes les 1000 ms et affiche le nouveau texte", async () => {
    vi.useFakeTimers();
    let current = "premier échange";
    invokeMock.mockImplementation(async () => current);
    await render();
    expect(document.querySelector("pre")?.textContent).toBe("premier échange");

    current = "premier échange\n→ en mission (test)";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(document.querySelector("pre")?.textContent).toBe("premier échange\n→ en mission (test)");
  });

  it("n'relit plus le journal après le démontage", async () => {
    vi.useFakeTimers();
    invokeMock.mockResolvedValue("échange");
    await render();

    act(() => root.render(null));
    const callsAfterUnmount = invokeMock.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(invokeMock.mock.calls.length).toBe(callsAfterUnmount);
  });
});
