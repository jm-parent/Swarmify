// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DesignSystemPage } from "./DesignSystemPage";
import { THEMES, themeToCssVars, type ThemeDefinition, type ThemeId } from "./themes";

// Hypothèse : toute animation décorative porte une classe commençant par ds-anim ou ds-neon.
const ANIMATION_CLASS = /^ds-(anim|neon)/;

let cleanups: Array<() => void> = [];

function themeOf(id: ThemeId): ThemeDefinition {
  const theme = THEMES.find((candidate) => candidate.id === id);
  if (!theme) throw new Error(`Thème absent : ${id}`);
  return theme;
}

async function render(onClose: () => void = () => {}): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(createElement(DesignSystemPage, { onClose }));
  });
  cleanups.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return container;
}

function pageRoot(container: HTMLElement): HTMLElement {
  const page = container.querySelector<HTMLElement>(".ds-page");
  if (!page) throw new Error("Racine .ds-page absente");
  return page;
}

function themeButton(container: HTMLElement, theme: ThemeDefinition): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((candidate) =>
    candidate.textContent?.includes(theme.label),
  );
  if (!button) throw new Error(`Bouton de thème absent : ${theme.label}`);
  return button;
}

async function chooseTheme(container: HTMLElement, theme: ThemeDefinition): Promise<void> {
  await act(async () => {
    themeButton(container, theme).click();
  });
}

function animatedElements(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("*")).filter((element) =>
    Array.from(element.classList).some((name) => ANIMATION_CLASS.test(name)),
  );
}

describe("DesignSystemPage", () => {
  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  afterEach(() => {
    cleanups.forEach((cleanup) => cleanup());
    cleanups = [];
    vi.clearAllMocks();
  });

  it("s'ouvre sur le thème Atelier", async () => {
    const container = await render();

    expect(pageRoot(container).dataset.theme).toBe("atelier");
  });

  it("passe au thème Néon sans démonter la page", async () => {
    const container = await render();
    const root = pageRoot(container);
    const neon = themeOf("neon");

    await chooseTheme(container, neon);

    expect(pageRoot(container)).toBe(root);
    expect(root.dataset.theme).toBe("neon");
    expect(root.style.getPropertyValue("--ds-accent")).toBe(themeToCssVars(neon)["--ds-accent"]);
    expect(themeButton(container, neon).getAttribute("aria-pressed")).toBe("true");
  });

  it("Échap appelle onClose", async () => {
    const onClose = vi.fn();
    const container = await render(onClose);

    act(() => {
      pageRoot(container).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("changer de thème pendant une animation Néon ne démonte pas la page", async () => {
    const container = await render();
    const root = pageRoot(container);

    await chooseTheme(container, themeOf("neon"));
    const animated = animatedElements(root);
    expect(animated.length).toBeGreaterThan(0);

    await chooseTheme(container, themeOf("atelier"));

    expect(pageRoot(container)).toBe(root);
    expect(root.isConnected).toBe(true);
    const orphans = animated.filter(
      (element) =>
        element.isConnected && Array.from(element.classList).some((name) => ANIMATION_CLASS.test(name)),
    );
    expect(orphans.length).toBe(0);
  });

  it("rend chaque variante de bouton dans chaque état", async () => {
    const container = await render();
    const buttonsSection = pageRoot(container).querySelector<HTMLElement>('section[aria-labelledby="ds-section-buttons"]');
    if (!buttonsSection) throw new Error("Section Boutons absente");
    const buttons = Array.from(buttonsSection.querySelectorAll<HTMLButtonElement>(".ds-btn"));

    for (const variant of ["primary", "ghost", "pill", "icon"]) {
      const ofVariant = buttons.filter((button) => button.classList.contains(`ds-btn-${variant}`));
      expect(ofVariant, variant).toHaveLength(5);
      for (const stateClass of ["is-hover", "is-focus", "is-active"]) {
        expect(ofVariant.filter((button) => button.classList.contains(stateClass)), `${variant} ${stateClass}`).toHaveLength(1);
      }
      expect(ofVariant.filter((button) => button.disabled), `${variant} désactivé`).toHaveLength(1);
    }
  });

  it("rend chaque champ dans chaque état, avec un message d'erreur en texte", async () => {
    const container = await render();
    const page = pageRoot(container);

    for (const control of ["ds-field-input", "ds-field-textarea"]) {
      const fields = Array.from(page.querySelectorAll<HTMLElement>(`.${control}`));
      expect(fields, control).toHaveLength(6);
      for (const stateClass of ["is-hover", "is-focus", "is-active", "is-error"]) {
        expect(fields.filter((field) => field.classList.contains(stateClass)), `${control} ${stateClass}`).toHaveLength(1);
      }
      expect(fields.filter((field) => (field as HTMLInputElement | HTMLTextAreaElement).disabled), `${control} désactivé`).toHaveLength(1);
    }

    const errorInput = page.querySelector<HTMLElement>(".ds-field-input.is-error");
    const errorArea = page.querySelector<HTMLElement>(".ds-field-textarea.is-error");
    for (const field of [errorInput, errorArea]) {
      const messageId = field?.getAttribute("aria-describedby");
      const message = messageId ? page.ownerDocument.getElementById(messageId) : null;
      expect(message?.textContent, "message d'erreur").toContain("Erreur");
    }
  });

  it("rend chaque famille de sélection dans chaque état, avec la bascule en role switch", async () => {
    const container = await render();
    const page = pageRoot(container);

    const switches = Array.from(page.querySelectorAll<HTMLElement>('[role="switch"]'));
    expect(switches, "bascules").toHaveLength(10);
    expect(switches.every((element) => element.getAttribute("aria-checked") !== null), "aria-checked").toBe(true);
    expect(switches.filter((element) => element.getAttribute("aria-checked") === "true"), "bascules activées").toHaveLength(5);

    for (const family of ["switch", "switch-on", "check", "check-on", "radio", "select", "menu", "tabs"]) {
      const row = page.querySelector<HTMLElement>(`tr[data-family="${family}"]`);
      if (!row) throw new Error(`Ligne absente : ${family}`);
      expect(row.querySelectorAll("td"), family).toHaveLength(5);
      for (const stateClass of ["is-hover", "is-focus", "is-active"]) {
        expect(row.querySelectorAll(`.${stateClass}`), `${family} ${stateClass}`).toHaveLength(1);
      }
      expect(row.querySelectorAll(":disabled"), `${family} désactivé`).toHaveLength(1);
    }
  });

  it("rend le chip dans chaque état et chaque statut d'agent avec un libellé texte", async () => {
    const container = await render();
    const page = pageRoot(container);

    const row = page.querySelector<HTMLElement>('tr[data-family="chip"]');
    if (!row) throw new Error("Ligne absente : chip");
    expect(row.querySelectorAll("td")).toHaveLength(5);
    for (const stateClass of ["is-hover", "is-focus", "is-active"]) {
      expect(row.querySelectorAll(`.${stateClass}`), `chip ${stateClass}`).toHaveLength(1);
    }
    expect(row.querySelectorAll(":disabled"), "chip désactivé").toHaveLength(1);

    const statuses = Array.from(page.querySelectorAll<HTMLElement>(".ds-badge"));
    expect(statuses, "statuts d'agent").toHaveLength(3);
    for (const status of statuses) {
      expect(status.querySelector(".ds-badge-label")?.textContent?.trim(), "libellé de statut").toBeTruthy();
    }
  });

  it("rend la carte dans chaque état, avec son libellé d'état", async () => {
    const container = await render();
    const row = pageRoot(container).querySelector<HTMLElement>('tr[data-family="card"]');
    if (!row) throw new Error("Ligne absente : card");

    const cards = Array.from(row.querySelectorAll<HTMLButtonElement>(".ds-card"));
    expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual([
      "Carte agent, état repos",
      "Carte agent, état survol",
      "Carte agent, état focus",
      "Carte agent, état actif",
      "Carte agent, état désactivé",
    ]);
    expect(cards.map((card) => card.classList.contains("is-hover")), "survol").toEqual([false, true, false, false, false]);
    expect(cards.map((card) => card.classList.contains("is-focus")), "focus").toEqual([false, false, true, false, false]);
    expect(cards.map((card) => card.classList.contains("is-active")), "actif").toEqual([false, false, false, true, false]);
    expect(cards.map((card) => card.disabled), "désactivé").toEqual([false, false, false, false, true]);
  });

  it("rend le dialogue et le popover dans les états fermé, ouvert et focus", async () => {
    const container = await render();
    const page = pageRoot(container);

    for (const kind of ["dialog", "popover"]) {
      const row = page.querySelector<HTMLElement>(`tr[data-family="${kind}"]`);
      if (!row) throw new Error(`Ligne absente : ${kind}`);
      const demos = Array.from(row.querySelectorAll<HTMLElement>(".ds-overlay-demo"));
      expect(demos.map((demo) => demo.dataset.state), kind).toEqual(["fermé", "ouvert", "focus"]);
      expect(demos.map((demo) => demo.querySelector("button")?.getAttribute("aria-expanded")), `${kind} aria-expanded`).toEqual([
        "false",
        "true",
        "true",
      ]);
      expect(demos.map((demo) => demo.querySelector('[role="dialog"], .ds-popover') !== null), `${kind} panneau`).toEqual([
        false,
        true,
        true,
      ]);
      expect(demos.map((demo) => demo.querySelector(".is-focus") !== null), `${kind} focus`).toEqual([false, false, true]);
    }
  });

  it("un dialogue ouvert reste ouvert après un changement de thème", async () => {
    const container = await render();
    const liveTrigger = () => container.querySelector<HTMLButtonElement>(".ds-overlay-live > button");

    await act(async () => {
      liveTrigger()?.click();
    });
    expect(liveTrigger()?.getAttribute("aria-expanded")).toBe("true");

    await chooseTheme(container, themeOf("neon"));

    expect(pageRoot(container).dataset.theme).toBe("neon");
    expect(liveTrigger()?.getAttribute("aria-expanded"), "après changement de thème").toBe("true");
    expect(container.querySelector(".ds-overlay-live")?.getAttribute("data-state")).toBe("ouvert");
    expect(container.querySelector('.ds-overlay-live [role="dialog"]')).not.toBeNull();
  });

  it("rend l'infobulle masquée puis visible, liée à son déclencheur par aria-describedby", async () => {
    const container = await render();
    const row = pageRoot(container).querySelector<HTMLElement>('tr[data-family="tooltip"]');
    if (!row) throw new Error("Ligne absente : tooltip");

    const demos = Array.from(row.querySelectorAll<HTMLElement>(".ds-tooltip-demo"));
    expect(demos.map((demo) => demo.dataset.state)).toEqual(["masqué", "visible"]);
    expect(demos.map((demo) => demo.querySelector(".ds-tooltip")?.classList.contains("is-visible")), "visible").toEqual([
      false,
      true,
    ]);
    for (const demo of demos) {
      const trigger = demo.querySelector<HTMLElement>("button");
      const tooltip = demo.querySelector<HTMLElement>('[role="tooltip"]');
      expect(tooltip?.id, "id de l'infobulle").toBeTruthy();
      expect(trigger?.getAttribute("aria-describedby"), "aria-describedby").toBe(tooltip?.id);
      expect(tooltip?.textContent?.trim(), "texte de l'infobulle").toBe("Exporter le journal de l'agent");
    }
  });

  it("rend chaque toast avec son libellé d'état et le rôle ARIA adapté", async () => {
    const container = await render();
    const row = pageRoot(container).querySelector<HTMLElement>('tr[data-family="toast"]');
    if (!row) throw new Error("Ligne absente : toast");

    const toasts = Array.from(row.querySelectorAll<HTMLElement>(".ds-toast"));
    expect(toasts.map((toast) => toast.querySelector(".ds-toast-label")?.textContent)).toEqual(["Info", "Succès", "Erreur"]);
    expect(toasts.map((toast) => toast.getAttribute("role"))).toEqual(["status", "status", "alert"]);
  });
});
