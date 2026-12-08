// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { DashboardAction } from "./actionModel";
import { ActionDetail } from "./ActionDetail";

const ACTION: DashboardAction = {
  key: "correction-42",
  kind: "correction",
  prRef: { owner: "jm-parent", repo: "Swarmify", number: 42 },
  prTitle: "Ajouter le tableau de bord",
  groupId: "groupe-1",
  status: "en cours",
  step: "Correction par le dev en cours",
  startedAt: 1_700_000_000_000,
  durationMs: null,
  constats: { bloquant: 0, majeur: 0, mineur: 1, information: 0 },
  constatList: [],
  decisions: [],
  failedReviewers: [],
  cycles: { used: 0, max: 2 },
  alertes: [],
  dismissed: false,
  reportAvailable: false,
  github: { prUrl: "https://github.com/jm-parent/Swarmify/pull/42" },
};

let unmounts: Array<() => void> = [];

function render(action: DashboardAction): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(createElement(ActionDetail, { action }));
  });
  unmounts.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return container;
}

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  unmounts.forEach((unmount) => unmount());
  unmounts = [];
});

describe("ActionDetail", () => {
  it("affiche le fichier, la ligne et le statut en français de chaque constat", () => {
    const container = render({
      ...ACTION,
      constats: { bloquant: 1, majeur: 0, mineur: 0, information: 0 },
      constatList: [{ id: "c-1", severity: "bloquant", path: "src/a.ts", line: 3, status: "echec" }],
    });

    const finding = container.querySelector(".dashboard-action-detail__finding");
    expect(finding?.textContent).toContain("src/a.ts:3");
    expect(finding?.textContent).toContain("échec");
  });

  it("signale un rapport ignoré", () => {
    const container = render({ ...ACTION, dismissed: true });
    expect(container.textContent).toContain("rapport ignoré");
  });

  it("liste chaque relecteur en échec avec sa raison", () => {
    const container = render({
      ...ACTION,
      status: "en erreur",
      failedReviewers: [
        { name: "securite", reason: "timeout" },
        { name: "perf", reason: "crash" },
      ],
    });

    const reviewers = Array.from(
      container.querySelectorAll("li.dashboard-action-detail__error"),
      (item) => item.textContent,
    );
    expect(reviewers).toEqual(["securite : timeout", "perf : crash"]);
  });

  it("affiche « Aucun constat » sans masquer les autres sections", () => {
    const container = render({ ...ACTION, constatList: [] });

    expect(container.textContent).toContain("Aucun constat");
    expect(container.textContent).toContain("Cycles : 0/2");
  });
});
