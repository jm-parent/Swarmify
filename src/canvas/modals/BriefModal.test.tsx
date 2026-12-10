// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CardData } from "../types";
import { BriefModal, briefPathOf } from "./BriefModal";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const card = (overrides: Partial<CardData>): CardData => ({
  title: "Léo",
  status: "idle",
  collapsed: false,
  ...overrides,
});

describe("briefPathOf", () => {
  it("dérive le chemin Windows du brief depuis le dossier de la revue", () => {
    const path = briefPathOf(card({ reviewFolder: "C:\\ws\\reviews\\rev-1", personId: "leo" }));
    expect(path).toBe("C:\\ws\\reviews\\rev-1\\briefs\\leo.md");
  });

  it("dérive le chemin POSIX avec des séparateurs /", () => {
    const path = briefPathOf(card({ reviewFolder: "/ws/reviews/rev-1", personId: "leo" }));
    expect(path).toBe("/ws/reviews/rev-1/briefs/leo.md");
  });

  it("ne renvoie rien sans dossier de revue (orchestrateur de revue)", () => {
    expect(briefPathOf(card({ personId: "leo" }))).toBeUndefined();
  });
});

describe("BriefModal", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onClose = vi.fn();
  const briefPath = "C:\\ws\\reviews\\rev-1\\briefs\\leo.md";

  const render = async () => {
    await act(async () => {
      root.render(<BriefModal briefPath={briefPath} title="Léo" onClose={onClose} />);
    });
  };

  beforeEach(() => {
    invokeMock.mockReset();
    onClose.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("affiche le contenu du brief lu sur le disque, en texte brut", async () => {
    invokeMock.mockResolvedValue("# Mission\nRelire le module X");
    await render();

    expect(invokeMock).toHaveBeenCalledWith("read_text_file", { path: briefPath });
    expect(document.querySelector("pre.brief-content")?.textContent).toBe("# Mission\nRelire le module X");
  });

  it("affiche « Brief introuvable » suivi du chemin quand la lecture échoue", async () => {
    invokeMock.mockRejectedValue(new Error("No such file"));
    await render();

    expect(document.body.textContent).toContain("Brief introuvable");
    expect(document.body.textContent).toContain(briefPath);
    expect(document.querySelector("pre")).toBeNull();
  });

  it("ferme sur Échap", async () => {
    invokeMock.mockResolvedValue("contenu");
    await render();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
