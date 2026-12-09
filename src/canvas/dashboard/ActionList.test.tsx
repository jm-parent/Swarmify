// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { DashboardAction } from "./actionModel";
import { ActionList } from "./ActionList";
import { useDashboardStore } from "./dashboardStore";

const BASE: DashboardAction = {
  key: "review-9",
  kind: "review",
  prRef: { owner: "jm-parent", repo: "Swarmify", number: 9 },
  groupId: "groupe-1",
  status: "PR fermée",
  step: "Review terminée, correction non lancée",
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
    prUrl: "https://github.com/jm-parent/Swarmify/pull/9",
    commentsUrl: "https://github.com/jm-parent/Swarmify/pull/9/files",
  },
};

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  useDashboardStore.setState({
    actions: [],
    selectedKey: null,
    filters: { status: "all", repo: "all", group: "all" },
  });
});

describe("ActionList : segment de fin dans l'historique", () => {
  it("n'affiche pas « Fin » pour une PR fermée sans fin, et l'affiche pour une action terminée", () => {
    const fermee: DashboardAction = { ...BASE };
    const terminee: DashboardAction = {
      ...BASE,
      key: "merge-7",
      status: "terminée",
      step: "Merge fait",
      endedAt: 1_700_000_600_000,
      durationMs: 600_000,
    };
    useDashboardStore.setState({ actions: [fermee, terminee], selectedKey: null });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(createElement(ActionList, { groupTitles: new Map() }));
      });
      const historique = container.querySelector('section[aria-labelledby="dashboard-actions-historique"]');
      const dureeLigne = (key: string) =>
        Array.from(historique?.querySelectorAll<HTMLElement>(`li[data-key="${key}"] .dashboard-action__meta`) ?? [])
          .map((meta) => meta.textContent)
          .find((text) => text.includes("Durée")) ?? "";

      expect(dureeLigne("review-9")).toBe("Durée —");
      expect(dureeLigne("merge-7")).toMatch(/^Fin .+ · Durée 600 s$/);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});

describe("ActionList : progression des fils", () => {
  it("affiche le décompte des fils dans la ligne quand il est connu, au singulier comme au pluriel", () => {
    const avecFils: DashboardAction = { ...BASE, key: "review-9", status: "en cours" };
    const sansFils: DashboardAction = { ...BASE, key: "review-10", prRef: { ...BASE.prRef, number: 10 }, status: "en cours" };
    const lecture = "2026-12-08T09:00:00.000Z";
    useDashboardStore.setState({
      actions: [avecFils, sansFils],
      selectedKey: null,
      threads: {
        "review-9": { commentaires: 3, reponses: 1, resolus: 2, enAttente: 1, lectureAt: lecture },
        "review-10": { commentaires: 1, reponses: 0, resolus: 0, enAttente: 1, lectureAt: lecture },
      },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(createElement(ActionList, { groupTitles: new Map() }));
      });
      const metasDe = (key: string) =>
        Array.from(container.querySelectorAll<HTMLElement>(`li[data-key="${key}"] .dashboard-action__meta`)).map(
          (meta) => meta.textContent,
        );

      expect(metasDe("review-9")).toContain("3 commentaires · 1 réponse · 2 résolus");
      expect(metasDe("review-10")).toContain("1 commentaire · 0 réponse · 0 résolu");
    } finally {
      act(() => root.unmount());
      container.remove();
      useDashboardStore.setState({ threads: {} });
    }
  });

  it("n'affiche aucune ligne de fils sans lecture pour l'action", () => {
    const sansFils: DashboardAction = { ...BASE, key: "review-11", status: "en cours" };
    useDashboardStore.setState({ actions: [sansFils], selectedKey: null, threads: {} });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(createElement(ActionList, { groupTitles: new Map() }));
      });
      const textes = Array.from(container.querySelectorAll<HTMLElement>('li[data-key="review-11"] .dashboard-action__meta')).map(
        (meta) => meta.textContent ?? "",
      );

      expect(textes.some((text) => /commentaire|réponse|résolu/.test(text))).toBe(false);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});

describe("ActionList : mise à jour en direct", () => {
  it("garde la sélection, le filtre et les lignes déjà montées quand les actions sont republiées", () => {
    const premiere: DashboardAction = { ...BASE, status: "en cours", step: "Review en cours" };
    const autre: DashboardAction = { ...premiere, key: "review-10", prRef: { ...BASE.prRef, number: 10 } };
    useDashboardStore.setState({
      actions: [premiere, autre],
      selectedKey: "review-9",
      filters: { status: "en cours", repo: "all", group: "all" },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(createElement(ActionList, { groupTitles: new Map() }));
      });
      const ligne = container.querySelector('li[data-key="review-9"]');

      // Un tick de polling republie des objets neufs avec les mêmes clés.
      act(() => {
        useDashboardStore.getState().setActions([{ ...premiere }, { ...autre }]);
      });

      expect(useDashboardStore.getState().selectedKey).toBe("review-9");
      expect(useDashboardStore.getState().filters.status).toBe("en cours");
      expect(container.querySelector('li[data-key="review-9"] button')?.getAttribute("aria-pressed")).toBe("true");
      expect(container.querySelector('li[data-key="review-9"]')).toBe(ligne);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});

describe("ActionList : filtres", () => {
  it("affiche la ligne « Aucune action ne correspond aux filtres. » quand les filtres actifs ne laissent rien", () => {
    useDashboardStore.setState({
      actions: [BASE],
      selectedKey: null,
      filters: { status: "en cours", repo: "all", group: "all" },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(createElement(ActionList, { groupTitles: new Map() }));
      });
      const enCours = container.querySelector('section[aria-labelledby="dashboard-actions-en-cours"]');

      expect(enCours?.querySelector(".dashboard-actions__empty")?.textContent).toBe("Aucune action ne correspond aux filtres.");
      expect(container.querySelector('li[data-key="review-9"]')).toBeNull();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("n'affiche pas « Aucune action ne correspond aux filtres. » dans « En cours » quand l'action filtrée est dans « Historique »", () => {
    const terminee: DashboardAction = {
      ...BASE,
      key: "merge-7",
      status: "terminée",
      step: "Merge fait",
      endedAt: 1_700_000_600_000,
      durationMs: 600_000,
    };
    useDashboardStore.setState({
      actions: [terminee],
      selectedKey: null,
      filters: { status: "terminée", repo: "all", group: "all" },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(createElement(ActionList, { groupTitles: new Map() }));
      });
      const enCours = container.querySelector('section[aria-labelledby="dashboard-actions-en-cours"]');
      const historique = container.querySelector('section[aria-labelledby="dashboard-actions-historique"]');

      expect(enCours?.textContent).not.toContain("Aucune action ne correspond aux filtres.");
      expect(enCours?.querySelector(".dashboard-actions__empty")?.textContent).toBe("Aucune action en cours");
      expect(historique?.querySelector('li[data-key="merge-7"]')).not.toBeNull();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("affiche « Aucune action ne correspond aux filtres. » une seule fois quand les filtres ne laissent rien", () => {
    useDashboardStore.setState({
      actions: [BASE],
      selectedKey: null,
      filters: { status: "terminée", repo: "all", group: "all" },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(createElement(ActionList, { groupTitles: new Map() }));
      });

      const messages = Array.from(container.querySelectorAll(".dashboard-actions__empty")).filter(
        (p) => p.textContent === "Aucune action ne correspond aux filtres.",
      );
      expect(messages).toHaveLength(1);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});
