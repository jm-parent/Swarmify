// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialog } from "./ConfirmDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const keydown = (target: EventTarget, key: string, shiftKey = false) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }));

describe("ConfirmDialog", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onCancel = vi.fn();

  beforeEach(() => {
    onCancel.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(
        <ConfirmDialog
          title="Supprimer ?"
          message="Action irréversible."
          confirmLabel="Supprimer"
          onConfirm={vi.fn()}
          onCancel={onCancel}
        />,
      ),
    );
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("garde le focus dans le dialogue : focus initial et boucle Tab / Shift+Tab", () => {
    const card = document.querySelector<HTMLElement>(".confirm-card")!;
    const cancel = card.querySelector<HTMLButtonElement>(".confirm-cancel")!;
    const danger = card.querySelector<HTMLButtonElement>(".confirm-danger")!;

    expect(card.contains(document.activeElement)).toBe(true);

    act(() => danger.focus());
    act(() => keydown(danger, "Tab"));
    expect(document.activeElement).toBe(cancel);

    act(() => keydown(cancel, "Tab", true));
    expect(document.activeElement).toBe(danger);
  });

  it("ferme sur Échap", () => {
    act(() => keydown(window, "Escape"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("passe en disposition à trois actions seulement avec une action intermédiaire", () => {
    expect(document.querySelector(".confirm-actions--triple")).toBeNull();

    act(() =>
      root.render(
        <ConfirmDialog
          title="Supprimer ?"
          message="Action irréversible."
          confirmLabel="Supprimer"
          onConfirm={vi.fn()}
          onCancel={onCancel}
          secondaryLabel="Garder"
          onSecondary={vi.fn()}
        />,
      ),
    );
    expect(document.querySelector(".confirm-actions--triple")).not.toBeNull();
  });
});
