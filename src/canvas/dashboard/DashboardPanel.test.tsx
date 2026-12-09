// @vitest-environment jsdom
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardAction } from "./actionModel";
import { DashboardPanel } from "./DashboardPanel";
import { useDashboardStore } from "./dashboardStore";

vi.mock("./useDashboardData", () => ({ useDashboardData: () => undefined }));
vi.mock("./dashboardMotion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./dashboardMotion")>()),
  animatePanelEnter: vi.fn(),
}));

interface FakeObserver {
  callback: () => void;
  observe: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

let bannerBottom: number;
let observers: FakeObserver[];
let unmounts: Array<() => void>;
const originalOffsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent");

function rectWithBottom(bottom: number): DOMRect {
  return {
    top: 0,
    bottom,
    left: 0,
    right: 0,
    width: 0,
    height: bottom,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

function render(withBanner: boolean): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      createElement(
        Fragment,
        null,
        withBanner ? createElement("div", { className: "supervision-banner" }) : null,
        createElement(DashboardPanel, {
          workspaceId: "ws",
          groupTitles: new Map(),
        }),
      ),
    );
  });
  unmounts.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return container.querySelector<HTMLElement>(".dashboard-panel")!;
}

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

beforeEach(() => {
  bannerBottom = 60;
  observers = [];
  unmounts = [];
  useDashboardStore.setState({ open: true });
  // jsdom ne calcule pas la mise en page : on fournit la position du bandeau et le parent comme bloc de référence.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return rectWithBottom(this.classList.contains("supervision-banner") ? bannerBottom : 0);
  });
  Object.defineProperty(HTMLElement.prototype, "offsetParent", {
    configurable: true,
    get(this: HTMLElement) {
      return this.parentElement;
    },
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      callback: () => void;
      observe = vi.fn();
      disconnect = vi.fn();
      constructor(callback: () => void) {
        this.callback = callback;
        observers.push(this);
      }
    },
  );
});

afterEach(() => {
  unmounts.forEach((unmount) => unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalOffsetParent) Object.defineProperty(HTMLElement.prototype, "offsetParent", originalOffsetParent);
  useDashboardStore.setState({
    open: false,
    actions: [],
    selectedKey: null,
    loadFailed: false,
    loadedAt: null,
    lastArchivePath: null,
  });
});

describe("DashboardPanel : position sous le bandeau de supervision", () => {
  it("se pose 8px sous le bord bas du bandeau mesuré", () => {
    const panel = render(true);
    expect(panel.style.top).toBe("68px");
  });

  it("suit la hauteur du bandeau quand elle change", () => {
    const panel = render(true);
    bannerBottom = 120;
    act(() => observers[0].callback());
    expect(panel.style.top).toBe("128px");
  });

  it("garde 8px quand il n'y a pas de bandeau", () => {
    const panel = render(false);
    expect(panel.style.top).toBe("8px");
    expect(observers).toHaveLength(0);
  });

  it("déconnecte l'observateur au démontage", () => {
    render(true);
    const [observer] = observers;
    expect(observer.observe).toHaveBeenCalledTimes(1);
    unmounts.splice(0).forEach((unmount) => unmount());
    expect(observer.disconnect).toHaveBeenCalledTimes(1);
  });
});

const ACTION_EN_COURS: DashboardAction = {
  key: "review-42",
  kind: "review",
  prRef: { owner: "jm-parent", repo: "Swarmify", number: 42 },
  prTitle: "Ajouter le tableau de bord",
  groupId: "groupe-1",
  status: "en cours",
  step: "Review en cours",
  startedAt: 1_700_000_000_000,
  durationMs: null,
  constats: { bloquant: 0, majeur: 0, mineur: 0, information: 0 },
  constatList: [],
  decisions: [],
  failedReviewers: [],
  cycles: { used: 0, max: 2 },
  alertes: [],
  dismissed: false,
  reportAvailable: false,
  correctionUnreadable: false,
  archivable: false,
  correctionActive: false,
  github: {
    prUrl: "https://github.com/jm-parent/Swarmify/pull/42",
    commentsUrl: "https://github.com/jm-parent/Swarmify/pull/42/files",
  },
};

describe("DashboardPanel : contenu", () => {
  it("affiche une action en cours", () => {
    useDashboardStore.setState({ open: true, actions: [ACTION_EN_COURS], selectedKey: null });
    const panel = render(false);
    const card = panel.querySelector(".dashboard-pr-card");
    expect(card?.querySelector(".dashboard-pr-card__summary")?.textContent).toBe(
      "#42 jm-parent/Swarmify — Ajouter le tableau de bord",
    );
    expect(card?.querySelector(".dashboard-action__stat[title='Étape']")).not.toBeNull();
  });

  it("affiche l'état vide quand aucune action n'est en cours", () => {
    useDashboardStore.setState({ open: true, actions: [], selectedKey: null });
    const panel = render(false);
    expect(panel.querySelector(".dashboard-actions__empty")?.textContent).toBe("Aucune action en cours");
  });

  it("affiche le détail de l'action sélectionnée dans la carte de sa PR", () => {
    useDashboardStore.setState({ open: true, actions: [ACTION_EN_COURS], selectedKey: "review-42" });
    const panel = render(false);
    expect(panel.querySelector(".dashboard-pr-card .dashboard-action-detail__pr")?.textContent).toBe(
      "#42 jm-parent/Swarmify — Ajouter le tableau de bord",
    );
  });

  it("« Fermer le détail » efface le détail et la sélection", () => {
    useDashboardStore.setState({ open: true, actions: [ACTION_EN_COURS], selectedKey: "review-42" });
    const panel = render(false);
    const close = Array.from(panel.querySelectorAll("button")).find((b) => b.textContent === "Fermer le détail");
    if (!close) throw new Error("bouton « Fermer le détail » introuvable");
    act(() => close.click());
    expect(panel.querySelector(".dashboard-action-detail")).toBeNull();
    expect(useDashboardStore.getState().selectedKey).toBeNull();
  });

  it("garde le détail d'une action terminée sélectionnée, hors de la liste « En cours »", () => {
    const terminee: DashboardAction = { ...ACTION_EN_COURS, key: "review-7", status: "terminée", step: "Merge fait" };
    useDashboardStore.setState({ open: true, actions: [terminee], selectedKey: "review-7" });
    const panel = render(false);
    expect(panel.querySelector(".dashboard-action-detail__pr")).not.toBeNull();
    expect(panel.querySelector(".dashboard-actions__empty")?.textContent).toBe("Aucune action en cours");
  });
});

const ACTION_TERMINEE: DashboardAction = {
  ...ACTION_EN_COURS,
  key: "merge-7",
  status: "terminée",
  step: "Merge fait",
  startedAt: 1_700_000_000_000,
  endedAt: 1_700_000_600_000,
  durationMs: 600_000,
};

function rowKeys(panel: HTMLElement, sectionId: string): Array<string | undefined> {
  return Array.from(panel.querySelectorAll<HTMLElement>(`section[aria-labelledby="${sectionId}"] li[data-key]`)).map(
    (row) => row.dataset.key,
  );
}

describe("DashboardPanel : historique", () => {
  it("range une action terminée sous « Historique », hors de « En cours »", () => {
    useDashboardStore.setState({ open: true, actions: [ACTION_TERMINEE], selectedKey: null });
    const panel = render(false);
    expect(rowKeys(panel, "dashboard-actions-historique")).toEqual(["merge-7"]);
    expect(rowKeys(panel, "dashboard-actions-en-cours")).toEqual([]);
  });

  it("trie l'historique du plus récent au plus ancien sur la fin de l'action", () => {
    const ancienne: DashboardAction = { ...ACTION_TERMINEE, key: "merge-a", startedAt: 1_700_000_000_000, endedAt: 1_700_000_100_000 };
    const recente: DashboardAction = { ...ACTION_TERMINEE, key: "merge-b", startedAt: 1_699_000_000_000, endedAt: 1_700_500_000_000 };
    useDashboardStore.setState({ open: true, actions: [ancienne, recente], selectedKey: null });
    const panel = render(false);
    expect(rowKeys(panel, "dashboard-actions-historique")).toEqual(["merge-b", "merge-a"]);
  });

  it("affiche le verdict, le total des constats et les cycles d'une action terminée", () => {
    const action: DashboardAction = {
      ...ACTION_TERMINEE,
      verdict: "red",
      constats: { bloquant: 1, majeur: 0, mineur: 2, information: 0 },
      cycles: { used: 1, max: 2 },
    };
    useDashboardStore.setState({ open: true, actions: [action], selectedKey: null });
    const panel = render(false);
    const row = panel.querySelector('section[aria-labelledby="dashboard-actions-historique"] li[data-key]');
    const valeur = (label: string) =>
      row?.querySelector(`.dashboard-action__stat[title='${label}'] .dashboard-action__stat-value`)?.textContent;
    expect(valeur("Verdict")).toBe("rouge");
    expect(valeur("Constats")).toBe("3");
    expect(valeur("Cycles")).toBe("1/2");
  });

  it("affiche « Aucune action terminée » quand l'historique est vide", () => {
    useDashboardStore.setState({ open: true, actions: [ACTION_EN_COURS], selectedKey: null });
    const panel = render(false);
    const empty = panel.querySelector('section[aria-labelledby="dashboard-actions-historique"] .dashboard-actions__empty');
    expect(empty?.textContent).toBe("Aucune action terminée");
  });

  it("sélectionne une action de l'historique au clic", () => {
    useDashboardStore.setState({ open: true, actions: [ACTION_TERMINEE], selectedKey: null });
    const panel = render(false);
    const button = panel.querySelector<HTMLButtonElement>('section[aria-labelledby="dashboard-actions-historique"] button');
    if (!button) throw new Error("ligne d'historique introuvable");
    act(() => button.click());
    expect(useDashboardStore.getState().selectedKey).toBe("merge-7");
  });
});

describe("DashboardPanel : chargement en échec", () => {
  it("affiche un bandeau d'alerte avec l'heure de la dernière mise à jour", () => {
    useDashboardStore.setState({ open: true, actions: [], selectedKey: null, loadFailed: true, loadedAt: null });
    const panel = render(false);
    expect(panel.querySelector('[role="alert"]')?.textContent).toBe(
      "Impossible de charger, dernière mise à jour --:--",
    );
  });

  it("n'affiche pas de bandeau quand le chargement a réussi", () => {
    useDashboardStore.setState({ open: true, actions: [], selectedKey: null, loadFailed: false, loadedAt: Date.now() });
    const panel = render(false);
    expect(panel.querySelector('[role="alert"]')).toBeNull();
  });
});

describe("DashboardPanel : confirmation d'archive", () => {
  it("affiche le chemin complet de la correction archivée dans un message de statut", () => {
    useDashboardStore.setState({ open: true, actions: [], selectedKey: null, lastArchivePath: "/archives/correction-42" });
    const panel = render(false);
    expect(panel.querySelector('[role="status"]')?.textContent).toBe(
      "Correction archivée dans : /archives/correction-42",
    );
  });

  it("n'affiche aucun message de statut sans archive récente", () => {
    useDashboardStore.setState({ open: true, actions: [], selectedKey: null, lastArchivePath: null });
    const panel = render(false);
    expect(panel.querySelector('[role="status"]')).toBeNull();
  });

  it("efface le message à la fermeture du tableau", () => {
    useDashboardStore.setState({ open: true, actions: [], selectedKey: null, lastArchivePath: "/archives/correction-42" });
    render(false);
    act(() => useDashboardStore.getState().setOpen(false));
    expect(useDashboardStore.getState().lastArchivePath).toBeNull();
  });
});
