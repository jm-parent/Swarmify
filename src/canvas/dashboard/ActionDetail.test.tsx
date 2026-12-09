// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { DashboardAction, ThreadProgress } from "./actionModel";
import { ActionDetail } from "./ActionDetail";
import { useDashboardStore } from "./dashboardStore";
import { formatDateHeure } from "./formatTime";
import type { ReportContent } from "../types";

const { openUrl, archiveAndRemove } = vi.hoisted(() => ({
  openUrl: vi.fn(() => Promise.resolve()),
  archiveAndRemove: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("./archiveAction", () => ({ archiveAndRemove }));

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
  correctionUnreadable: false,
  archivable: false,
  correctionActive: false,
  github: {
    prUrl: "https://github.com/jm-parent/Swarmify/pull/42",
    commentsUrl: "https://github.com/jm-parent/Swarmify/pull/42/files",
  },
};

let unmounts: Array<() => void> = [];

function render(action: DashboardAction, progress?: ThreadProgress, report?: ReportContent): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(createElement(ActionDetail, { workspaceId: "ws", action, progress, report }));
  });
  unmounts.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return container;
}

function clickButton(container: HTMLElement, label: string): void {
  const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === label);
  if (!button) throw new Error(`bouton introuvable : ${label}`);
  act(() => button.click());
}

async function clickButtonAsync(container: HTMLElement, label: string): Promise<void> {
  const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === label);
  if (!button) throw new Error(`bouton introuvable : ${label}`);
  await act(async () => button.click());
}

function hasButton(container: HTMLElement, label: string): boolean {
  return Array.from(container.querySelectorAll("button")).some((item) => item.textContent === label);
}

function buttonDisabled(container: HTMLElement, label: string): boolean | undefined {
  return Array.from(container.querySelectorAll("button")).find((item) => item.textContent === label)?.disabled;
}

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  unmounts.forEach((unmount) => unmount());
  unmounts = [];
  openUrl.mockClear();
  archiveAndRemove.mockReset();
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

  it("affiche « rapport indisponible » pour une correction illisible sans retirer le détail", () => {
    const container = render({ ...ACTION, correctionUnreadable: true });

    expect(container.querySelector('[role="status"]')?.textContent).toBe("rapport indisponible");
    expect(container.querySelector(".dashboard-action-detail__counts")).not.toBeNull();
  });

  it("n'affiche pas « rapport indisponible » pendant une review en cours", () => {
    const container = render(ACTION);

    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it("affiche « rapport indisponible » pour une action terminée sans rapport", () => {
    const container = render({ ...ACTION, status: "terminée", step: "Merge fait" });

    expect(container.querySelector('[role="status"]')?.textContent).toBe("rapport indisponible");
  });

  it("affiche « rapport indisponible » pour une PR fermée sans rapport", () => {
    const container = render({ ...ACTION, status: "PR fermée" });

    expect(container.querySelector('[role="status"]')?.textContent).toBe("rapport indisponible");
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

  it("ouvre la PR dans le navigateur par le bouton « Voir la PR »", () => {
    const container = render(ACTION);

    clickButton(container, "Voir la PR");
    expect(openUrl).toHaveBeenCalledWith(ACTION.github.prUrl);
  });

  it("ouvre les commentaires dans le navigateur par le bouton « Voir les commentaires »", () => {
    const container = render(ACTION);

    clickButton(container, "Voir les commentaires");
    expect(openUrl).toHaveBeenCalledWith(ACTION.github.commentsUrl);
  });

  it("affiche la fin et la durée d'une action terminée dans le calendrier", () => {
    const container = render({
      ...ACTION,
      status: "terminée",
      step: "Merge fait",
      endedAt: ACTION.startedAt + 600_000,
      durationMs: 600_000,
    });

    const lignes = calendrierLignes(container);
    expect(lignes.some((ligne) => ligne.startsWith("Fin "))).toBe(true);
    expect(lignes).toContain("Durée 600 s");
  });

  it("affiche l'étape courante de l'action", () => {
    const container = render({ ...ACTION, step: "En attente de démarrage" });

    expect(calendrierLignes(container)).toContain("Étape : En attente de démarrage");
  });

  it("affiche « Durée — » sans ligne de fin pour une action en cours", () => {
    const container = render(ACTION);

    const lignes = calendrierLignes(container);
    expect(lignes).toContain("Durée —");
    expect(lignes.some((ligne) => ligne.startsWith("Fin "))).toBe(false);
  });

  it("affiche la progression des fils de la PR avec la date de dernière lecture", () => {
    const lectureAt = "2026-12-08T10:15:00.000Z";
    const container = render(ACTION, { commentaires: 5, reponses: 3, resolus: 2, enAttente: 3, lectureAt });

    const lignes = progressionLignes(container);
    expect(lignes.slice(0, 4)).toEqual([
      "Commentaires publiés : 5",
      "Réponses : 3",
      "Fils résolus : 2",
      "Fils en attente (estimation) : 3",
    ]);
    expect(lignes[4]).toBe(`Dernière lecture : ${formatDateHeure(Date.parse(lectureAt))}`);
  });

  it("affiche « Progression non lue » sans ligne de progression si aucune lecture n'existe", () => {
    const container = render(ACTION);

    expect(progressionLignes(container)).toEqual(["Progression non lue"]);
  });

  it("affiche le rapport complet en markdown quand il est disponible", () => {
    const container = render(
      { ...ACTION, reportAvailable: true },
      undefined,
      { kind: "text", raw: "# Titre du rapport\n\nCorps." },
    );

    expect(container.querySelector("h1")?.textContent).toBe("Titre du rapport");
    expect(sectionTitres(container)).toContain("Rapport complet");
  });

  it("affiche « Chargement du rapport… » tant que le rapport complet n'est pas lu", () => {
    const container = render({ ...ACTION, reportAvailable: true });

    expect(container.textContent).toContain("Chargement du rapport…");
  });

  it("affiche « rapport indisponible » si la lecture détaillée du rapport échoue", () => {
    const container = render(
      { ...ACTION, reportAvailable: true },
      undefined,
      { kind: "missing", expectedPath: "reports/x.md" },
    );

    expect(container.querySelector('[role="status"]')?.textContent).toBe("rapport indisponible");
    expect(sectionTitres(container)).not.toContain("Rapport complet");
  });
});

describe("ActionDetail — archivage", () => {
  const ARCHIVABLE: DashboardAction = { ...ACTION, status: "terminée", step: "Merge fait", archivable: true };

  it("n'affiche le bouton « Archiver » que si l'action est archivable", () => {
    expect(hasButton(render(ACTION), "Archiver")).toBe(false);
    expect(hasButton(render(ARCHIVABLE), "Archiver")).toBe(true);
  });

  it("ouvre la confirmation sans appel IPC, et « Annuler » la referme sans appel", () => {
    const container = render(ARCHIVABLE);

    clickButton(container, "Archiver");
    expect(container.textContent).toContain("Archiver cette correction ?");
    expect(archiveAndRemove).not.toHaveBeenCalled();

    clickButton(container, "Annuler");
    expect(container.textContent).not.toContain("Archiver cette correction ?");
    expect(hasButton(container, "Archiver")).toBe(true);
    expect(archiveAndRemove).not.toHaveBeenCalled();
  });

  it("« Confirmer » archive l'action puis demande un rafraîchissement du tableau", async () => {
    archiveAndRemove.mockResolvedValueOnce("/archives/correction-42");
    const container = render(ARCHIVABLE);
    const refreshBefore = useDashboardStore.getState().refreshToken;

    clickButton(container, "Archiver");
    await clickButtonAsync(container, "Confirmer");

    expect(archiveAndRemove).toHaveBeenCalledWith("ws", "correction-42");
    expect(useDashboardStore.getState().lastArchivePath).toBe("/archives/correction-42");
    expect(useDashboardStore.getState().refreshToken).toBe(refreshBefore + 1);
    expect(container.textContent).not.toContain("Archiver cette correction ?");
  });

  it("un échec affiche le message, garde l'action visible et ne demande pas de rafraîchissement", async () => {
    archiveAndRemove.mockRejectedValueOnce(new Error("archive refusée par le backend"));
    const container = render(ARCHIVABLE);
    const refreshBefore = useDashboardStore.getState().refreshToken;
    useDashboardStore.getState().setLastArchivePath("/archives/ancienne");

    clickButton(container, "Archiver");
    await clickButtonAsync(container, "Confirmer");

    expect(container.querySelector('[role="alert"]')?.textContent).toBe("archive refusée par le backend");
    expect(useDashboardStore.getState().lastArchivePath).toBeNull();
    expect(useDashboardStore.getState().refreshToken).toBe(refreshBefore);
    expect(container.querySelector(".dashboard-action-detail__pr")).not.toBeNull();
    expect(buttonDisabled(container, "Confirmer")).toBe(false);
    expect(buttonDisabled(container, "Annuler")).toBe(false);
  });
});

describe("ActionDetail — arrêter d'abord", () => {
  it("affiche « arrêter d'abord » à la place de « Archiver » pour une correction en cours", () => {
    const container = render({ ...ACTION, correctionActive: true });

    expect(container.textContent).toContain("arrêter d'abord");
    expect(hasButton(container, "Archiver")).toBe(false);
  });

  it("affiche « arrêter d'abord » pour une correction en cours sur PR fermée", () => {
    const container = render({ ...ACTION, status: "PR fermée", correctionActive: true });

    expect(container.textContent).toContain("arrêter d'abord");
    expect(hasButton(container, "Archiver")).toBe(false);
  });

  it("n'affiche pas « arrêter d'abord » pour une correction terminée archivable", () => {
    const container = render({ ...ACTION, status: "terminée", step: "Merge fait", archivable: true });

    expect(hasButton(container, "Archiver")).toBe(true);
    expect(container.textContent).not.toContain("arrêter d'abord");
  });

  it("n'affiche pas « arrêter d'abord » pour une revue en cours", () => {
    const container = render({ ...ACTION, kind: "review", step: "Review en cours" });

    expect(container.textContent).not.toContain("arrêter d'abord");
  });
});

function sectionTitres(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("h4"), (item) => item.textContent ?? "");
}

function calendrierLignes(container: HTMLElement): string[] {
  return sectionLignes(container, "Calendrier");
}

function progressionLignes(container: HTMLElement): string[] {
  return sectionLignes(container, "Progression PR");
}

function sectionLignes(container: HTMLElement, titre: string): string[] {
  const heading = Array.from(container.querySelectorAll("h4")).find((item) => item.textContent === titre);
  if (!heading?.parentElement) throw new Error(`section ${titre} introuvable`);
  return Array.from(heading.parentElement.querySelectorAll("p"), (item) => item.textContent ?? "");
}
