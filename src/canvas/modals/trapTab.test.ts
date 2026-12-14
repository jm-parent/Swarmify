// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { trapTab } from "./trapTab";

function setup(html: string): HTMLElement {
  document.body.innerHTML = `<div id="card" tabindex="-1">${html}</div>`;
  return document.getElementById("card") as HTMLElement;
}

function tab(card: HTMLElement, shiftKey: boolean): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { key: "Tab", shiftKey, cancelable: true });
  trapTab(e, card);
  return e;
}

describe("trapTab", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("ramène Maj+Tab au dernier bouton quand le focus est sur la carte elle-même", () => {
    const card = setup('<button id="a">A</button><button id="b">B</button>');
    card.focus();
    const e = tab(card, true);
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe("b");
  });

  it("garde le focus sur la carte quand elle ne contient aucun élément focusable", () => {
    const card = setup("<p>Texte</p>");
    const e = tab(card, false);
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(card);
  });
});
