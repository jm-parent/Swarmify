// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DesignSystemPage } from "./DesignSystemPage";
import { CONTROL_SECTIONS, SectionIntro, TOASTS, type ControlSection, type StateName } from "./sections";
import { SWARMIFY } from "./swarmifyElements";
import { THEMES, themeToCssVars, type ThemeDefinition, type ThemeId } from "./themes";

// Hypothèse : toute animation décorative porte une classe commençant par ds-anim ou ds-neon.
const ANIMATION_CLASS = /^ds-(anim|neon)/;
const WCAG_NON_TEXT_CONTRAST = 3;
const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

// jsdom n'implémente pas la géométrie SVG qu'anime.js lit pour faire suivre le signal au tracé du lien.
beforeAll(() => {
  const svg = SVGElement.prototype as unknown as Record<string, unknown>;
  svg.getTotalLength ??= () => 100;
  svg.getPointAtLength ??= (length: number) => ({ x: length, y: 0 });
  svg.getCTM ??= () => null;
});

// Titre rendu par famille FR-005 : sélecteur des titres et textes attendus, exacts et dans l'ordre.
const FAMILY_TITLES: Array<{ family: string; selector: string; titles: string[] }> = [
  { family: "boutons", selector: "#ds-section-buttons", titles: ["Boutons"] },
  { family: "champs", selector: "#ds-section-fields", titles: ["Champs"] },
  { family: "toggle", selector: 'tr[data-family="switch"] > th', titles: ["Bascule"] },
  { family: "case à cocher", selector: 'tr[data-family="check"] > th', titles: ["Case à cocher"] },
  { family: "radio", selector: 'tr[data-family="radio"] > th', titles: ["Groupe radio"] },
  { family: "select", selector: 'tr[data-family="select"] > th', titles: ["Liste déroulante"] },
  { family: "menu", selector: 'tr[data-family="menu"] > th', titles: ["Menu"] },
  { family: "onglets", selector: 'tr[data-family="tabs"] > th', titles: ["Onglets"] },
  {
    family: "badges",
    selector: 'section[aria-labelledby="ds-section-badges"] .ds-badge-label',
    titles: ["En cours", "Terminé", "Erreur"],
  },
  { family: "chips", selector: 'tr[data-family="chip"] > th', titles: ["Filtre"] },
  { family: "cartes", selector: "#ds-section-cards", titles: ["Cartes"] },
  { family: "dialogues", selector: 'tr[data-family="dialog"] > th', titles: ["Dialogue"] },
  { family: "popovers", selector: 'tr[data-family="popover"] > th', titles: ["Popover"] },
  { family: "tooltips", selector: "#ds-section-tooltips", titles: ["Tooltips"] },
  { family: "toasts", selector: "#ds-section-toasts", titles: ["Toasts"] },
];

const FR008_STATES: StateName[] = ["repos", "survol", "focus", "actif", "désactivé"];
const CONTROL_IDS = ["buttons", "fields", "selection", "badges", "cards", "overlays", "tooltips", "swarmify"];
const FR008_SECTIONS: ControlSection[] = [...CONTROL_SECTIONS, SWARMIFY];
const HALO_SECTION_IDS = ["tooltips", "toasts", "animations"];
const SWARMIFY_SECTION = 'section[aria-labelledby="ds-section-swarmify"]';
// Marqueur CSS de chaque état, partagé par les contrôles et par les éléments Swarmify.
const STATE_MARKER: Record<StateName, string> = {
  repos: ".is-repos",
  survol: ".is-hover",
  focus: ".is-focus",
  actif: ".is-active",
  "désactivé": ".is-disabled",
  erreur: ".is-error",
};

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

// Même calcul que themes.test.ts (non exporté) : luminance relative WCAG sur couleurs hexadécimales.
function relativeLuminance(hex: string): number {
  const digits = hex.slice(1);
  const full = digits.length === 3 ? [...digits].map((c) => c + c).join("") : digits;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrastRatio(a: string, b: string): number {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

// Vite réécrit `new URL("./…", import.meta.url)` en chemin d'asset : on part de la chaîne brute.
function readSource(name: string): string {
  const url = import.meta.url.replace(/[^/]*$/, name);
  const path = decodeURIComponent(url.replace(/^file:\/\/\/(?=[A-Za-z]:)/, "").replace(/^file:\/\//, ""));
  return readFileSync(path, "utf8") as string;
}

// Valeur de stroke-dasharray de la dernière règle (commentaires retirés) dont le sélecteur contient `selector`.
function strokeDasharrayOf(css: string, selector: string): string | undefined {
  const values = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    .filter(([, sel]) => sel.includes(selector))
    .map(([, , body]) => body.match(/stroke-dasharray\s*:\s*([^;]+)/)?.[1].trim())
    .filter((value): value is string => value !== undefined);

  return values[values.length - 1];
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

  it("Échap dans un dialogue ouvert le ferme sans fermer la page", async () => {
    const onClose = vi.fn();
    const container = await render(onClose);
    const liveTrigger = () => container.querySelector<HTMLButtonElement>(".ds-overlay-live > button");

    await act(async () => {
      liveTrigger()?.click();
    });
    const dialog = container.querySelector<HTMLElement>('.ds-overlay-live [role="dialog"]');
    expect(dialog).not.toBeNull();

    act(() => {
      dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(liveTrigger()?.getAttribute("aria-expanded")).toBe("false");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Échap ferme le dialogue et rend le focus au déclencheur (F10)", async () => {
    const container = await render();
    const liveTrigger = () => container.querySelector<HTMLButtonElement>(".ds-overlay-live > button");

    await act(async () => {
      liveTrigger()?.focus();
      liveTrigger()?.click();
    });
    act(() => {
      container.querySelector<HTMLElement>('.ds-overlay-live [role="dialog"]')?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });

    expect(document.activeElement).toBe(liveTrigger());
  });

  it("Échap sur un déclencheur d'infobulle masque l'infobulle sans fermer la page (F16)", async () => {
    const onClose = vi.fn();
    const container = await render(onClose);
    const trigger = container.querySelector<HTMLButtonElement>(".ds-tooltip-trigger:not(:disabled)");
    const tooltip = trigger?.nextElementSibling;

    act(() => {
      trigger?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(tooltip?.classList.contains("is-dismissed")).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("les outils de la barre latérale ne portent pas aria-pressed (F7)", async () => {
    const container = await render();

    expect(container.querySelectorAll(".ds-tool-rail .ds-tool-button").length).toBeGreaterThan(0);
    expect(container.querySelectorAll(".ds-tool-rail [aria-pressed]")).toHaveLength(0);
  });

  it("la carte agent en erreur est rendue avec sa classe dédiée (F9)", async () => {
    const container = await render();

    expect(container.querySelector(".ds-agent-card.is-error")).not.toBeNull();
    expect(container.querySelector(".ds-agent-empty")).not.toBeNull();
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

  it("rend le dialogue et le popover dans les états repos, survol, focus, actif et désactivé", async () => {
    const container = await render();
    const page = pageRoot(container);

    for (const kind of ["dialog", "popover"]) {
      const row = page.querySelector<HTMLElement>(`tr[data-family="${kind}"]`);
      if (!row) throw new Error(`Ligne absente : ${kind}`);
      const demos = Array.from(row.querySelectorAll<HTMLElement>(".ds-overlay-demo"));
      expect(demos.map((demo) => demo.dataset.state), kind).toEqual(["repos", "survol", "focus", "actif", "désactivé"]);
      expect(demos.map((demo) => demo.querySelector("button")?.classList.contains("is-hover")), `${kind} survol`).toEqual([
        false,
        true,
        false,
        false,
        false,
      ]);
      expect(demos.map((demo) => demo.querySelector("button")?.getAttribute("aria-expanded")), `${kind} aria-expanded`).toEqual([
        "false",
        "false",
        "true",
        "true",
        "false",
      ]);
      expect(demos.map((demo) => demo.querySelector('[role="dialog"], .ds-popover') !== null), `${kind} panneau`).toEqual([
        false,
        false,
        true,
        true,
        false,
      ]);
      expect(demos.map((demo) => demo.querySelector(".is-focus") !== null), `${kind} focus`).toEqual([false, false, true, false, false]);
      expect(demos.map((demo) => demo.querySelector("button")?.disabled), `${kind} désactivé`).toEqual([
        false,
        false,
        false,
        false,
        true,
      ]);
    }
  });

  it("rend un déclencheur désactivé dans les lignes Dialogue, Popover et Infobulle", async () => {
    const container = await render();
    const page = pageRoot(container);

    for (const family of ["dialog", "popover", "tooltip"]) {
      const row = page.querySelector<HTMLElement>(`tr[data-family="${family}"]`);
      if (!row) throw new Error(`Ligne absente : ${family}`);
      expect(row.querySelectorAll("button:disabled"), `${family} désactivé`).toHaveLength(1);
    }
  });

  it("déclare les cinq états FR-008 dans chaque section de contrôle", () => {
    for (const id of CONTROL_IDS) {
      const section = FR008_SECTIONS.find((candidate) => candidate.id === id);
      expect(section, id).toBeDefined();
      expect(section?.states, id).toEqual(expect.arrayContaining(FR008_STATES));
    }
  });

  it("rend chaque état déclaré par la section Toasts dans sa ligne, sans état actif ni survol", async () => {
    const container = await render();
    const section = pageRoot(container).querySelector<HTMLElement>('section[aria-labelledby="ds-section-toasts"]');
    if (!section) throw new Error("Section Toasts absente");
    const row = section.querySelector<HTMLElement>('tr[data-family="toast"]');
    if (!row) throw new Error("Ligne absente : toast");
    const probes: Partial<Record<StateName, string>> = {
      focus: ".ds-toast .ds-btn.is-focus",
      "désactivé": ".ds-toast .ds-btn:disabled",
      erreur: ".ds-toast-error",
    };

    expect(TOASTS.states).toEqual(["focus", "désactivé", "erreur"]);
    for (const state of TOASTS.states) {
      const selector = probes[state];
      if (!selector) throw new Error(`Aucune sonde pour l'état ${state}`);
      expect(row.querySelectorAll(selector).length, state).toBeGreaterThan(0);
    }
  });

  it("la section Animations montre un état repos sans animation et un état actif animé", async () => {
    const container = await render();
    const section = pageRoot(container).querySelector<HTMLElement>('section[aria-labelledby="ds-section-animations"]');
    if (!section) throw new Error("Section Animations absente");
    const [rest, active] = Array.from(section.querySelectorAll<HTMLElement>(".ds-demo-pill"));

    expect(Array.from(rest.classList).some((name) => ANIMATION_CLASS.test(name)), "repos sans animation").toBe(false);
    expect(Array.from(active.classList).some((name) => ANIMATION_CLASS.test(name)), "actif animé").toBe(true);
  });

  it("un dialogue ouvert reste ouvert après un changement de thème", async () => {
    const container = await render();
    const liveTrigger = () => container.querySelector<HTMLButtonElement>(".ds-overlay-live > button");

    await act(async () => {
      liveTrigger()?.click();
    });
    const dialog = container.querySelector('.ds-overlay-live [role="dialog"]');
    expect(liveTrigger()?.getAttribute("aria-expanded")).toBe("true");
    expect(dialog).not.toBeNull();

    for (const theme of [themeOf("neon"), themeOf("symvibe"), themeOf("sobre"), themeOf("atelier")]) {
      await chooseTheme(container, theme);

      expect(pageRoot(container).dataset.theme).toBe(theme.id);
      expect(liveTrigger()?.getAttribute("aria-expanded"), `après ${theme.id}`).toBe("true");
      expect(container.querySelector(".ds-overlay-live")?.getAttribute("data-state"), theme.id).toBe("ouvert");
      expect(container.querySelector('.ds-overlay-live [role="dialog"]'), `même nœud après ${theme.id}`).toBe(dialog);
    }
  });

  it("rend l'infobulle dans les états repos, survol, focus, actif et désactivé, liée à son déclencheur par aria-describedby", async () => {
    const container = await render();
    const row = pageRoot(container).querySelector<HTMLElement>('tr[data-family="tooltip"]');
    if (!row) throw new Error("Ligne absente : tooltip");

    const demos = Array.from(row.querySelectorAll<HTMLElement>(".ds-tooltip-demo"));
    expect(demos.map((demo) => demo.dataset.state)).toEqual(["repos", "survol", "focus", "actif", "désactivé"]);
    expect(demos.map((demo) => demo.querySelector("button")?.classList.contains("is-hover")), "survol").toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
    expect(demos.map((demo) => demo.querySelector("button")?.classList.contains("is-focus")), "focus").toEqual([
      false,
      false,
      true,
      false,
      false,
    ]);
    expect(demos.map((demo) => demo.querySelector(".ds-tooltip")?.classList.contains("is-visible")), "actif").toEqual([
      false,
      false,
      false,
      true,
      false,
    ]);
    for (const demo of demos) {
      const trigger = demo.querySelector<HTMLElement>("button");
      const tooltip = demo.querySelector<HTMLElement>('[role="tooltip"]');
      expect(tooltip?.id, "id de l'infobulle").toBeTruthy();
      expect(trigger?.getAttribute("aria-describedby"), "aria-describedby").toBe(tooltip?.id);
      expect(tooltip?.textContent?.trim(), "texte de l'infobulle").toBe("Exporter le journal de l'agent");
    }
  });

  it("rend chaque toast d'état et chaque variante avec son libellé et le rôle ARIA adapté", async () => {
    const container = await render();
    const page = pageRoot(container);
    const row = page.querySelector<HTMLElement>('tr[data-family="toast"]');
    if (!row) throw new Error("Ligne absente : toast");

    const toasts = Array.from(row.querySelectorAll<HTMLElement>(".ds-toast"));
    expect(toasts.map((toast) => toast.querySelector(".ds-toast-label")?.textContent)).toEqual(["Info", "Info", "Erreur"]);
    expect(toasts.map((toast) => toast.getAttribute("role"))).toEqual(["status", "status", "alert"]);

    const variants = Array.from(page.querySelectorAll<HTMLElement>(".ds-toast-variants .ds-toast"));
    expect(variants.map((toast) => toast.querySelector(".ds-toast-label")?.textContent)).toEqual(["Info", "Succès", "Erreur"]);
    expect(variants.map((toast) => toast.getAttribute("role"))).toEqual(["status", "status", "alert"]);
  });

  it.each(THEMES.map((theme) => [theme.id, theme] as const))(
    "rend le titre de chaque famille FR-005 dans le thème %s",
    async (_id, theme) => {
      const container = await render();
      await chooseTheme(container, theme);
      const page = pageRoot(container);

      expect(page.dataset.theme).toBe(theme.id);
      for (const { family, selector, titles } of FAMILY_TITLES) {
        const rendered = Array.from(page.querySelectorAll<HTMLElement>(selector)).map((element) =>
          element.textContent?.trim(),
        );
        expect(rendered, family).toEqual(titles);
      }
    },
  );

  it.each(THEMES.map((theme) => [theme.id, theme] as const))(
    "--ds-focus atteint 3:1 sur --ds-bg dans le thème %s (FR-013)",
    async (_id, theme) => {
      const container = await render();
      await chooseTheme(container, theme);
      const style = pageRoot(container).style;
      const focus = style.getPropertyValue("--ds-focus");
      const bg = style.getPropertyValue("--ds-bg");

      expect(focus).toMatch(HEX_COLOR);
      expect(bg).toMatch(HEX_COLOR);
      expect(contrastRatio(focus, bg), `${theme.id} : ${focus} sur ${bg}`).toBeGreaterThanOrEqual(
        WCAG_NON_TEXT_CONTRAST,
      );
    },
  );

  it("designSystem.css trace le focus clavier en var(--ds-focus) via :focus-visible", () => {
    const css = readSource("designSystem.css");
    const rules = Array.from(css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g));
    const focusRules = rules.filter(
      ([, selector, body]) => selector.includes(":focus-visible") && /outline\s*:[^;]*var\(--ds-focus\)/.test(body),
    );

    expect(focusRules.length).toBeGreaterThan(0);
  });

  it("documente chaque section par son titre, son rôle et son usage, avant les contrôles", async () => {
    const container = await render();
    const page = pageRoot(container);

    for (const section of CONTROL_SECTIONS) {
      const element = page.querySelector<HTMLElement>(`section[aria-labelledby="ds-section-${section.id}"]`);
      if (!element) throw new Error(`Section absente : ${section.id}`);
      const children = Array.from(element.children);
      const header = children.slice(0, children.findIndex((child) => !child.matches("h2, p.ds-description")));
      const themeNote = section.themeNote?.atelier;

      expect(header[0].matches("h2.ds-section-title"), section.id).toBe(true);
      expect(
        header.map((child) => child.textContent),
        section.id,
      ).toEqual([section.title, section.role, section.usage, ...(themeNote ? [themeNote] : [])]);
    }
  });

  it("affiche la note de thème seulement pour le thème actif, et n'ajoute rien quand elle est absente", () => {
    const section: ControlSection = {
      id: "fixture",
      title: "Titre",
      role: "Rôle.",
      usage: "Usage.",
      states: ["repos"],
      themeNote: { neon: "Halo néon visible." },
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    cleanups.push(() => {
      act(() => root.unmount());
      container.remove();
    });

    act(() => root.render(createElement(SectionIntro, { section, themeId: "neon" })));
    expect(container.textContent).toContain("Halo néon visible.");

    act(() => root.render(createElement(SectionIntro, { section, themeId: "atelier" })));
    expect(container.textContent).not.toContain("Halo néon visible.");

    act(() => root.render(createElement(SectionIntro, { section: { ...section, themeNote: undefined }, themeId: "neon" })));
    expect(container.querySelectorAll("p")).toHaveLength(2);
  });

  it("porte une note de thème pour chaque thème sur les sections à halo ou animation de Néon", () => {
    for (const id of HALO_SECTION_IDS) {
      const section = CONTROL_SECTIONS.find((candidate) => candidate.id === id);
      if (!section) throw new Error(`Section absente : ${id}`);

      for (const theme of THEMES) {
        expect(section.themeNote?.[theme.id], `${id} / ${theme.id}`).toBeTruthy();
      }
    }
  });

  it("affiche la note de Néon avec le halo, et la note Sobre clair sans halo ni boucle", async () => {
    const container = await render();
    const sectionOf = (id: string) => {
      const element = pageRoot(container).querySelector<HTMLElement>(`section[aria-labelledby="ds-section-${id}"]`);
      if (!element) throw new Error(`Section absente : ${id}`);
      return element;
    };

    await chooseTheme(container, themeOf("neon"));
    expect(pageRoot(container).querySelector(".ds-neon-halo")).not.toBeNull();
    for (const id of HALO_SECTION_IDS) {
      const note = CONTROL_SECTIONS.find((candidate) => candidate.id === id)?.themeNote?.neon;
      expect(note, id).toBeTruthy();
      expect(sectionOf(id).textContent, id).toContain(note);
    }

    await chooseTheme(container, themeOf("sobre"));
    expect(pageRoot(container).querySelector(".ds-neon-halo, .ds-anim-pulse")).toBeNull();
    for (const id of HALO_SECTION_IDS) {
      const section = CONTROL_SECTIONS.find((candidate) => candidate.id === id);
      expect(section?.themeNote?.sobre, id).toBeTruthy();
      expect(sectionOf(id).textContent, id).toContain(section?.themeNote?.sobre);
      expect(sectionOf(id).textContent, id).not.toContain(section?.themeNote?.neon);
    }
  });

  it("anime Symvibe comme Néon : halo et pulsation, avec une note par section à halo", async () => {
    const container = await render();

    await chooseTheme(container, themeOf("symvibe"));
    expect(pageRoot(container).querySelector(".ds-neon-halo")).not.toBeNull();
    expect(pageRoot(container).querySelector(".ds-anim-pulse")).not.toBeNull();
    for (const id of HALO_SECTION_IDS) {
      const note = CONTROL_SECTIONS.find((candidate) => candidate.id === id)?.themeNote?.symvibe;
      expect(note, id).toBeTruthy();
    }
  });

  it("rend neuf cartes agent, chacune avec un libellé Claude ou Codex", async () => {
    const container = await render();
    const cards = Array.from(pageRoot(container).querySelectorAll<HTMLElement>(".ds-agent-grid .ds-agent-card"));

    expect(cards).toHaveLength(9);
    for (const card of cards) {
      expect(card.querySelector(".ds-agent-provider")?.textContent?.trim()).toMatch(/^(Claude|Codex)$/);
    }
  });

  it("écrit le libellé Claude ou Codex en texte dans chaque carte agent, dans les états actif et repos", async () => {
    const container = await render();
    const cards = Array.from(pageRoot(container).querySelectorAll<HTMLElement>(".ds-agent-card"));
    const backends = ["Claude", "Codex"];

    const rendered = cards.map((card) => {
      const backend = card.querySelector(".ds-agent-provider")?.textContent?.trim();
      expect(backend, `libellé backend de « ${card.textContent} »`).toMatch(/^(Claude|Codex)$/);
      const stateText = card.querySelector(".ds-agent-state")?.textContent ?? "";
      return { backend, state: ["Actif", "Repos"].find((label) => stateText.includes(label)) };
    });

    for (const backend of backends) {
      for (const state of ["Actif", "Repos"]) {
        expect(
          rendered.some((card) => card.backend === backend && card.state === state),
          `carte ${backend} dans l'état ${state}`,
        ).toBe(true);
      }
    }
  });

  it.each(THEMES.map((theme) => [theme.id, theme] as const))(
    "présente les états actif et repos des éléments Swarmify dans le thème %s",
    async (_id, theme) => {
      const container = await render();
      await chooseTheme(container, theme);
      const section = pageRoot(container).querySelector<HTMLElement>(SWARMIFY_SECTION);
      if (!section) throw new Error("Section absente : swarmify");

      for (const selector of [".ds-agent-card", ".ds-group-frame", ".ds-command-bar", ".ds-tool-rail", ".ds-zoom", ".ds-module-card"]) {
        for (const state of ["actif", "repos"] as const) {
          expect(section.querySelector(`${selector}${STATE_MARKER[state]}`), `${selector} ${state}`).not.toBeNull();
        }
      }
    },
  );

  it.each(THEMES.map((theme) => [theme.id, theme] as const))(
    "rend chaque état FR-008 dans chaque élément Swarmify, dans le thème %s",
    async (_id, theme) => {
      const container = await render();
      await chooseTheme(container, theme);
      const rows = Array.from(pageRoot(container).querySelectorAll<HTMLElement>(`${SWARMIFY_SECTION} .ds-swarmify-states`));
      expect(rows).toHaveLength(7);

      // La barre de commande (première ligne) et la rangée des cartes agent portent l'état erreur ; les autres n'ont que FR008_STATES.
      rows.forEach((row, index) => {
        const cells = Array.from(row.querySelectorAll<HTMLElement>(".ds-swarmify-cell"));
        const hasErrorState = index === 0 || row.querySelector(".ds-agent-card") !== null;
        expect(cells.map((cell) => cell.dataset.state)).toEqual(hasErrorState ? SWARMIFY.states : FR008_STATES);

        for (const cell of cells) {
          const state = cell.dataset.state as StateName;
          const element = cell.querySelector(STATE_MARKER[state]);
          expect(element, `${state} : ${STATE_MARKER[state]}`).not.toBeNull();

          const controls = Array.from(cell.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input"));
          const disabledControls = controls.filter((control) => control.disabled).length;
          expect(disabledControls, `${state} : contrôles désactivés`).toBe(state === "désactivé" ? controls.length : 0);
          // Les articles (carte agent, carte de module) n'ont pas de rôle et ne portent pas aria-disabled.
          expect(element?.hasAttribute("aria-disabled"), `${state} : aria-disabled`).toBe(
            element?.tagName !== "ARTICLE" && state === "désactivé",
          );
        }
      });
    },
  );

  it.each(THEMES.map((theme) => [theme.id, theme] as const))(
    "rend la barre de commande Swarmify en erreur, avec un message écrit, dans le thème %s",
    async (_id, theme) => {
      const container = await render();
      await chooseTheme(container, theme);
      const page = pageRoot(container);
      const cells = Array.from(page.querySelectorAll<HTMLElement>(`${SWARMIFY_SECTION} .ds-swarmify-cell[data-state="erreur"]`)).filter(
        (cell) => cell.querySelector(".ds-command-bar"),
      );
      expect(cells, "cellules erreur").toHaveLength(1);

      const bar = cells[0].querySelector<HTMLElement>(".ds-command-bar.is-error");
      const input = bar?.querySelector<HTMLInputElement>('input[aria-label="Commande"]');
      expect(bar, "barre en erreur").not.toBeNull();
      expect(bar?.querySelector(".ds-command-state")?.textContent, "libellé erreur").toContain("Erreur");
      expect(input?.getAttribute("aria-invalid"), "aria-invalid").toBe("true");

      const messageId = input?.getAttribute("aria-describedby");
      const message = messageId ? page.ownerDocument.getElementById(messageId) : null;
      expect(message?.textContent, "message d'erreur").toContain("Erreur");
    },
  );

  it("documente la section Swarmify par son rôle, son usage et sa note de thème, avec les boucles de Néon seulement", async () => {
    const container = await render();
    const swarmifySection = () => {
      const element = pageRoot(container).querySelector<HTMLElement>('section[aria-labelledby="ds-section-swarmify"]');
      if (!element) throw new Error("Section absente : swarmify");
      return element;
    };

    expect(swarmifySection().querySelector("h2.ds-section-title")?.textContent).toBe("Swarmify");

    await chooseTheme(container, themeOf("neon"));
    expect(swarmifySection().textContent).toContain(SWARMIFY.role);
    expect(swarmifySection().textContent).toContain(SWARMIFY.usage);
    expect(SWARMIFY.themeNote?.neon).toMatch(/boucle/i);
    expect(swarmifySection().textContent).toContain(SWARMIFY.themeNote?.neon);
    expect(swarmifySection().querySelector(".ds-anim-orb")).not.toBeNull();
    expect(swarmifySection().querySelector(".ds-anim-beam")).not.toBeNull();

    await chooseTheme(container, themeOf("sobre"));
    expect(SWARMIFY.themeNote?.sobre).toBeTruthy();
    expect(swarmifySection().textContent).toContain(SWARMIFY.themeNote?.sobre);
    expect(swarmifySection().querySelector(".ds-anim-orb, .ds-anim-beam")).toBeNull();
  });

  it("écrit l'état de la barre de commande en texte, en plus de sa bordure", async () => {
    const container = await render();
    const page = pageRoot(container);

    const section = 'section[aria-labelledby="ds-section-swarmify"]';
    expect(page.querySelector(`${section} .ds-command-bar.is-active`)?.textContent).toContain("Actif");
    expect(page.querySelector(`${section} .ds-command-bar.is-repos`)?.textContent).toContain("Repos");
  });

  it("rend les liens visuels Swarmify en chemins SVG inline, dans les états actif et repos", async () => {
    const container = await render();
    const section = 'section[aria-labelledby="ds-section-swarmify"]';

    for (const state of ["is-active", "is-repos"]) {
      const path = pageRoot(container).querySelector(`${section} .ds-link-diagram.${state} svg > path`);
      expect(path, `lien ${state}`).not.toBeNull();
      expect(path?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    }
  });

  it("n'importe ni le canvas ni @xyflow/react dans les éléments Swarmify", () => {
    expect(readSource("swarmifyElements.tsx")).not.toMatch(/from\s+["'][^"']*(xyflow|canvas)/i);
  });

  it("designSystem.css distingue le lien repos par un tracé pointillé et l'actif par un tracé plein, pas seulement par la couleur", () => {
    const css = readSource("designSystem.css").replace(/\/\*[\s\S]*?\*\//g, "");

    expect(strokeDasharrayOf(css, ".ds-link-diagram.is-repos .ds-link-path")).toMatch(/^\d+(px)?(\s+\d+(px)?)*$/);
    expect(strokeDasharrayOf(css, ".ds-link-diagram.is-active .ds-link-path")).toBe("none");
  });
});
