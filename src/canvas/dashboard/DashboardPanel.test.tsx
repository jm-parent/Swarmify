// @vitest-environment jsdom
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardPanel } from "./DashboardPanel";
import { useDashboardStore } from "./dashboardStore";

vi.mock("./ActionList", () => ({ ActionList: () => null }));
vi.mock("./useDashboardData", () => ({ useDashboardData: () => undefined }));
vi.mock("./dashboardMotion", () => ({ animatePanelEnter: vi.fn() }));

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
  useDashboardStore.setState({ open: false });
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
