// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RadialMenu, type RadialItem } from "./RadialMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const Icon = () => <svg />;
const items: RadialItem[] = [
  { id: "note", label: "Note", icon: Icon, onSelect: vi.fn() },
  { id: "image", label: "Image", icon: Icon, onSelect: vi.fn() },
];

describe("RadialMenu", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<RadialMenu x={300} y={300} items={items} onClose={vi.fn()} />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("affiche au centre le libellé du bouton survolé, puis « More » à la sortie", () => {
    const center = container.querySelector<HTMLButtonElement>(".radial-center")!;
    const note = container.querySelector<HTMLButtonElement>('[aria-label="Note"]')!;

    expect(center.textContent).toBe("More");
    act(() => note.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(center.textContent).toBe("Note");
    act(() => note.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
    expect(center.textContent).toBe("More");
  });

  it("n'affiche pas de libellé dans les boutons satellites", () => {
    expect(container.querySelector(".radial-label")).toBeNull();
    expect(container.querySelector('[aria-label="Image"]')!.textContent).toBe("");
  });
});

describe("RadialMenu — modules déjà présents", () => {
  it("grise l'entrée sans action et signale le module à mettre en surbrillance au survol", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onHighlight = vi.fn();
    const present: RadialItem[] = [
      { id: "issues", label: "Issues", icon: Icon, highlight: "issues" },
    ];
    act(() =>
      root.render(
        <RadialMenu x={300} y={300} items={present} onClose={vi.fn()} onHighlight={onHighlight} />,
      ),
    );

    const issues = container.querySelector<HTMLButtonElement>('[aria-label="Issues"]')!;
    expect(issues.getAttribute("aria-disabled")).toBe("true");
    act(() => issues.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(onHighlight).toHaveBeenLastCalledWith("issues");
    act(() => issues.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
    expect(onHighlight).toHaveBeenLastCalledWith(null);

    act(() => root.unmount());
    container.remove();
  });
});
