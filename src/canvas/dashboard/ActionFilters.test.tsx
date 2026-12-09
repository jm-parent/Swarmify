// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { DashboardAction } from "./actionModel";
import { ActionFilters } from "./ActionFilters";
import { useDashboardStore } from "./dashboardStore";

const BASE: DashboardAction = {
  key: "review-9",
  kind: "review",
  prRef: { owner: "jm-parent", repo: "Swarmify", number: 9 },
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
    prUrl: "https://github.com/jm-parent/Swarmify/pull/9",
    commentsUrl: "https://github.com/jm-parent/Swarmify/pull/9/files",
  },
};

const DEFAULT_FILTERS = { status: "all", repo: "all", group: "all" } as const;

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  useDashboardStore.setState({ actions: [], selectedKey: null, filters: DEFAULT_FILTERS });
});

function render(actions: DashboardAction[], groupTitles: ReadonlyMap<string, string>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(ActionFilters, { actions, groupTitles }));
  });
  const cleanup = () => {
    act(() => root.unmount());
    container.remove();
  };
  return { container, cleanup };
}

function optionTexts(select: HTMLSelectElement): string[] {
  return Array.from(select.options).map((option) => option.textContent ?? "");
}

function selectValue(select: HTMLSelectElement, value: string) {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("ActionFilters", () => {
  it("dérive les options dépôt et groupe des actions, avec le libellé de groupe issu de groupTitles", () => {
    const autre: DashboardAction = {
      ...BASE,
      key: "review-3",
      prRef: { owner: "jm-parent", repo: "Autre", number: 3 },
      groupId: "groupe-2",
    };
    const { container, cleanup } = render([BASE, autre], new Map([["groupe-1", "Équipe Alpha"]]));
    try {
      const repo = container.querySelector<HTMLSelectElement>('select[id$="-repo"]')!;
      const groupe = container.querySelector<HTMLSelectElement>('select[id$="-group"]')!;
      expect(optionTexts(repo)).toEqual(["Tous les dépôts", "jm-parent/Autre", "jm-parent/Swarmify"]);
      expect(optionTexts(groupe)).toEqual(["Tous les groupes", "Équipe Alpha", "groupe-2"]);
      expect(container.querySelector<HTMLLabelElement>(`label[for="${repo.id}"]`)?.textContent).toBe("Dépôt");
    } finally {
      cleanup();
    }
  });

  it("changer un select met à jour dashboardStore.filters", () => {
    const { container, cleanup } = render([BASE], new Map([["groupe-1", "Équipe Alpha"]]));
    try {
      selectValue(container.querySelector<HTMLSelectElement>('select[id$="-status"]')!, "en erreur");
      selectValue(container.querySelector<HTMLSelectElement>('select[id$="-repo"]')!, "jm-parent/Swarmify");
      selectValue(container.querySelector<HTMLSelectElement>('select[id$="-group"]')!, "groupe-1");
      expect(useDashboardStore.getState().filters).toEqual({
        status: "en erreur",
        repo: "jm-parent/Swarmify",
        group: "groupe-1",
      });
    } finally {
      cleanup();
    }
  });

  it("vaut « all » par défaut pour les trois filtres", () => {
    const { container, cleanup } = render([BASE], new Map());
    try {
      const selects = Array.from(container.querySelectorAll<HTMLSelectElement>("select"));
      expect(selects.map((select) => select.value)).toEqual(["all", "all", "all"]);
      expect(useDashboardStore.getState().filters).toEqual(DEFAULT_FILTERS);
    } finally {
      cleanup();
    }
  });
});
