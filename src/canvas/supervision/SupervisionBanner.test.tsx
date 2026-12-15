// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardContext, createBoardStore, type BoardStore } from "../boardStore";
import {
  acknowledgeAlert,
  listenCorrectionUpdated,
  readCorrection,
  resumeCorrection,
} from "../reviews/correction/correctionApi";
import { DECISION_REOPEN_EVENT } from "../reviews/correction/DecisionPopup";
import { cleAlerte, type Alerte, type CorrectionRecord } from "../reviews/correction/types";
import type { BoardNode, CardStatus, ReviewData } from "../types";
import { hooksStatus } from "./hookConfig";
import { SupervisionBanner } from "./SupervisionBanner";
import { useCorrectionRecords } from "./useCorrectionRecords";

vi.mock("./hookConfig", () => ({ hooksStatus: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));
vi.mock("../reviews/correction/correctionApi", () => ({
  readCorrection: vi.fn(async () => null),
  resumeCorrection: vi.fn(async () => null),
  acknowledgeAlert: vi.fn(async () => null),
  listenCorrectionUpdated: vi.fn(async () => () => {}),
  listenCorrectionAlerts: vi.fn(async () => () => {}),
}));

function report(id: string, reviewId: string): BoardNode {
  return {
    id,
    type: "pr-report",
    position: { x: 0, y: 0 },
    data: { title: "PR", status: "idle", collapsed: false, review: { reviewId } as ReviewData },
  };
}

function correction(reviewId: string, alertes: Alerte[]): CorrectionRecord {
  return { version: 1, reviewId, alertes } as CorrectionRecord;
}

function agent(id: string, title: string, status: CardStatus): BoardNode {
  return {
    id,
    type: "agent",
    position: { x: 0, y: 0 },
    data: {
      title,
      status,
      collapsed: false,
      terminal: { shell: "powershell", preset: "copilot", cwd: "", sessionId: `session-${id}` },
    },
  };
}

let unmounts: Array<() => void> = [];

// Comme Board : le hook est lu une fois, puis passé à la bannière.
function BannerWithRecords() {
  return createElement(SupervisionBanner, { correctionRecords: useCorrectionRecords() });
}

function render(store: BoardStore): HTMLDivElement {
  const container = document.createElement("div");
  const root: Root = createRoot(container);
  act(() => {
    root.render(createElement(BoardContext.Provider, { value: store }, createElement(BannerWithRecords)));
  });
  unmounts.push(() => act(() => root.unmount()));
  return container;
}

describe("SupervisionBanner", () => {
  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
  });

  beforeEach(() => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: true });
    vi.mocked(readCorrection).mockResolvedValue(null);
  });

  afterEach(() => {
    unmounts.forEach((unmount) => unmount());
    unmounts = [];
  });

  it("affiche les trois compteurs à zéro quand aucun groupe n'a d'entrée", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("idle", "Repos", "idle")]);
    const container = render(store);

    const counts = Array.from(container.querySelectorAll(".supervision-banner__count"), (el) => el.textContent);
    expect(counts).toEqual(["En attente 0", "Actif 0", "Erreur 0"]);
    expect(
      Array.from(container.querySelectorAll(".supervision-banner__count"), (el) => el.getAttribute("title")),
    ).toEqual([
      "En attente : agents ou corrections en attente de votre réponse ou d'une relance",
      "Actif : agents en cours d'exécution",
      "Erreur : agents en erreur",
    ]);
    expect(container.querySelector(".supervision-banner__entries")).toBeNull();
  });

  it("relie chaque compteur à son indice via aria-describedby", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("idle", "Repos", "idle")]);
    const container = render(store);

    const waitingCount = container.querySelector(".supervision-banner__count");
    const hintId = waitingCount?.getAttribute("aria-describedby");
    expect(hintId).toBe("supervision-hint-waiting");
    expect(container.querySelector(`#${hintId}`)?.textContent).toBe(
      "agents ou corrections en attente de votre réponse ou d'une relance",
    );
  });

  it("affiche le compteur en attente quand une carte attend une réponse", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);

    const waitingCount = container.querySelector(".supervision-banner__count");
    expect(waitingCount?.textContent).toBe("En attente 1");
    expect(waitingCount?.getAttribute("aria-label")).toBe("En attente : 1");
    expect(container.querySelector(".supervision-banner__entries")).toBeNull();
  });

  it("hooks désactivés : lien vers les réglages, sans entrée en attente", async () => {
    vi.mocked(hooksStatus).mockResolvedValue({ enabled: false });
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);
    await act(async () => {});

    expect(container.querySelector(".supervision-banner__count")?.textContent).toBe("En attente 0");

    const link = container.querySelector<HTMLButtonElement>(".supervision-banner__settings");
    expect(link?.textContent).toBe("Hooks désactivés — ouvrir les réglages");
    link?.click();
    expect(store.getState().settingsOpen).toBe(true);
  });

  it("hooks activés : aucun lien vers les réglages", async () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);
    await act(async () => {});

    expect(container.querySelector(".supervision-banner__count")?.textContent).toBe("En attente 1");
  });

  it("expose une région nommée", () => {
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    store.setState({ signals: { w1: { state: "waiting", at: 1 } } });
    const container = render(store);

    expect(container.querySelector('[role="region"]')?.getAttribute("aria-label")).toBe("Supervision des agents");
  });

  it("liste les alertes de décision et de blocage ouvertes avec leur libellé, leur agent et leur message", async () => {
    vi.mocked(readCorrection).mockResolvedValue(
      correction("rev-1", [
        { kind: "decision", message: "Choisir A ou B ?", agent: "reviewer-1" },
        { kind: "blocage", message: "Tests rouges", agent: "fixer" },
      ]),
    );
    const store = createBoardStore("ws-1", "C:\\projet", [report("pr-1", "rev-1")]);
    const container = render(store);
    await act(async () => {});

    expect(container.querySelector(".supervision-banner__count")?.textContent).toBe("En attente 2");
    const rows = Array.from(container.querySelectorAll(".supervision-banner__entry"), (row) =>
      Array.from(row.querySelectorAll("span"), (span) => span.textContent),
    );
    expect(rows).toEqual([
      ["Blocage", "fixer", "Tests rouges"],
      ["Décision", "reviewer-1", "Choisir A ou B ?"],
    ]);
  });

  it("n'affiche pas une décision déjà répondue, mais affiche la décision ouverte de la même revue", async () => {
    vi.mocked(readCorrection).mockResolvedValue(
      correction("rev-1", [
        { kind: "decision", message: "Déjà tranché", agent: "reviewer-1", reponse: "A" },
        { kind: "decision", message: "Reste à trancher", agent: "reviewer-2" },
      ]),
    );
    const store = createBoardStore("ws-1", "C:\\projet", [report("pr-1", "rev-1")]);
    const container = render(store);
    await act(async () => {});

    expect(container.querySelector(".supervision-banner__count")?.textContent).toBe("En attente 1");
    const messages = Array.from(container.querySelectorAll(".supervision-banner__entry-message"), (el) => el.textContent);
    expect(messages).toEqual(["Reste à trancher"]);
  });

  it("affiche un blocage sans agent avec son message", async () => {
    vi.mocked(readCorrection).mockResolvedValue(correction("rev-1", [{ kind: "blocage", message: "Build cassé" }]));
    const store = createBoardStore("ws-1", "C:\\projet", [report("pr-1", "rev-1")]);
    const container = render(store);
    await act(async () => {});

    const rows = container.querySelectorAll(".supervision-banner__entry");
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector(".supervision-banner__entry-kind")?.textContent).toBe("Blocage");
    expect(rows[0].querySelector(".supervision-banner__entry-agent")).toBeNull();
    expect(rows[0].querySelector(".supervision-banner__entry-message")?.textContent).toBe("Build cassé");
  });

  it("affiche les blocages avant les décisions", async () => {
    vi.mocked(readCorrection).mockResolvedValue(
      correction("rev-1", [
        { kind: "decision", message: "Choisir A ou B ?", agent: "reviewer-1" },
        { kind: "blocage", message: "Build cassé" },
      ]),
    );
    const store = createBoardStore("ws-1", "C:\\projet", [report("pr-1", "rev-1")]);
    const container = render(store);
    await act(async () => {});

    const rows = Array.from(container.querySelectorAll(".supervision-banner__entry"));
    expect(rows.map((row) => row.querySelector(".supervision-banner__entry-kind")?.textContent)).toEqual([
      "Blocage",
      "Décision",
    ]);
    expect(rows[0].classList.contains("supervision-banner__entry--blocage")).toBe(true);
    expect(rows[1].classList.contains("supervision-banner__entry--blocage")).toBe(false);
  });

  it("relance l'orchestrateur depuis un blocage d'une correction arrêtée", async () => {
    const arretee = { ...correction("rev-1", [{ kind: "blocage", message: "Plan dev refusé : tâche sans dev", agent: "orchestrateur" }]), state: "arrêtée" } as CorrectionRecord;
    vi.mocked(readCorrection).mockResolvedValue(arretee);
    const store = createBoardStore("ws-1", "C:\\projet", [report("pr-1", "rev-1")]);
    const container = render(store);
    await act(async () => {});

    const bouton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Relancer l'orchestrateur",
    );
    expect(bouton).toBeDefined();
    await act(async () => bouton?.click());
    expect(resumeCorrection).toHaveBeenCalledWith("ws-1", "rev-1");
  });

  it("n'affiche pas la relance pendant une correction en cours", async () => {
    const enCours = { ...correction("rev-1", [{ kind: "blocage", message: "Build cassé" }]), state: "en cours" } as CorrectionRecord;
    vi.mocked(readCorrection).mockResolvedValue(enCours);
    const store = createBoardStore("ws-1", "C:\\projet", [report("pr-1", "rev-1")]);
    const container = render(store);
    await act(async () => {});

    expect(container.querySelector(".supervision-banner__entry")).not.toBeNull();
    expect(Array.from(container.querySelectorAll("button")).some((button) => button.textContent?.startsWith("Relancer"))).toBe(false);
  });

  it("nomme la liste des alertes", async () => {
    vi.mocked(readCorrection).mockResolvedValue(correction("rev-1", [{ kind: "blocage", message: "Build cassé" }]));
    const store = createBoardStore("ws-1", "C:\\projet", [report("pr-1", "rev-1")]);
    const container = render(store);
    await act(async () => {});

    expect(container.querySelector(".supervision-banner__entries")?.getAttribute("aria-label")).toBe(
      "Alertes de correction",
    );
  });

  it("affiche une ligne d'état quand la lecture des corrections échoue", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(readCorrection).mockRejectedValue(new Error("illisible"));
    const store = createBoardStore("ws-1", "C:\\projet", [report("pr-1", "rev-1")]);
    const container = render(store);
    await act(async () => {});

    const status = container.querySelector('[role="status"]');
    expect(status?.textContent).toBe("Lecture des alertes de correction impossible");
    expect(container.querySelector(".supervision-banner__entries")).toBeNull();
    consoleError.mockRestore();
  });

  it("garde la ligne d'état tant qu'une lecture échoue, même si une autre lecture réussit", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(readCorrection).mockImplementation(async (_workspaceId, reviewId) => {
      if (reviewId === "rev-a") throw new Error("illisible");
      return correction("rev-b", [{ kind: "blocage", message: "Build cassé" }]);
    });
    const store = createBoardStore("ws-1", "C:\\projet", [report("pr-a", "rev-a"), report("pr-b", "rev-b")]);
    const container = render(store);
    await act(async () => {});

    expect(container.querySelector(".supervision-banner__entry-message")?.textContent).toBe("Build cassé");
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Lecture des alertes de correction impossible");
    consoleError.mockRestore();
  });

  it("affiche la ligne d'état quand l'écoute des corrections échoue", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(listenCorrectionUpdated).mockRejectedValueOnce(new Error("écoute refusée"));
    const store = createBoardStore("ws-1", "C:\\projet", [agent("w1", "Relecture", "running")]);
    const container = render(store);
    await act(async () => {});

    expect(container.querySelector('[role="status"]')?.textContent).toBe("Lecture des alertes de correction impossible");
    consoleError.mockRestore();
  });

  it("ouvre la popup de décision depuis le bandeau, sans passer par la carte", async () => {
    vi.mocked(readCorrection).mockImplementation(async (_workspaceId, reviewId) =>
      correction(reviewId, [
        {
          kind: "decision",
          message: "Choisir A ou B ?",
          agent: "reviewer-1",
          question: "Quelle option ?",
          options: [
            { id: "a", libelle: "A" },
            { id: "b", libelle: "B" },
          ],
        },
      ]),
    );
    const store = createBoardStore("ws-1", "C:\\projet", [report("pr-1", "rev-1")]);
    render(store);
    await act(async () => {});
    await act(async () => {});

    const dialog = document.body.querySelector('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector(".decision-question")?.textContent).toBe("Quelle option ?");
  });

  it("« Répondre » émet DECISION_REOPEN_EVENT avec la revue de la décision", async () => {
    vi.mocked(readCorrection).mockImplementation(async (_workspaceId, reviewId) =>
      correction(reviewId, [{ kind: "decision", message: "Choisir A ou B ?", agent: "reviewer-1" }]),
    );
    const store = createBoardStore("ws-1", "C:\\projet", [report("pr-1", "rev-1")]);
    const container = render(store);
    await act(async () => {});

    const received: string[] = [];
    const onReopen = (e: Event) => received.push((e as CustomEvent<{ reviewId: string }>).detail.reviewId);
    window.addEventListener(DECISION_REOPEN_EVENT, onReopen);
    act(() => container.querySelector<HTMLButtonElement>(".supervision-banner__reply")!.click());
    window.removeEventListener(DECISION_REOPEN_EVENT, onReopen);

    expect(received).toEqual(["rev-1"]);
  });

  it("acquitte une alerte au clic sur sa croix et la retire quand le backend renvoie la correction", async () => {
    const blocage: Alerte = { kind: "blocage", message: "Build cassé" };
    const choix: Alerte = { kind: "decision", message: "Choisir A ou B ?", agent: "reviewer-1" };
    vi.mocked(readCorrection).mockResolvedValue(correction("rev-1", [blocage, choix]));
    const listeners: Array<(next: CorrectionRecord) => void> = [];
    vi.mocked(listenCorrectionUpdated).mockImplementation(async (cb) => {
      listeners.push(cb);
      return () => {};
    });
    const store = createBoardStore("ws-1", "C:\\projet", [report("pr-1", "rev-1")]);
    const container = render(store);
    await act(async () => {});

    act(() => container.querySelector<HTMLButtonElement>(".supervision-banner__dismiss")!.click());
    expect(acknowledgeAlert).toHaveBeenCalledWith("ws-1", "rev-1", cleAlerte(blocage, "rev-1"));

    const emitUpdated = (next: CorrectionRecord) => listeners.forEach((cb) => cb(next));
    act(() => emitUpdated({ ...correction("rev-1", [blocage, choix]), alertesAcquittees: [cleAlerte(blocage, "rev-1")] }));

    const messages = Array.from(container.querySelectorAll(".supervision-banner__entry-message"), (el) => el.textContent);
    expect(messages).toEqual(["Choisir A ou B ?"]);
    expect(container.querySelector(".supervision-banner__count")?.textContent).toBe("En attente 1");
  });
});
