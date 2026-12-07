// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listenCorrectionUpdated, readCorrection, resumeCorrection } from "./correctionApi";
import { DECISION_REOPEN_EVENT } from "./DecisionPopup";
import { CorrectionReport } from "./CorrectionReport";
import type { CorrectionRecord } from "./types";

vi.mock("./correctionApi", () => ({
  readCorrection: vi.fn(),
  listenCorrectionUpdated: vi.fn(),
  resumeCorrection: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function record(overrides: Partial<CorrectionRecord> = {}): CorrectionRecord {
  return {
    version: 1,
    reviewId: "rev-1",
    headSha: "abc123",
    state: "en cours",
    cycles: 1,
    triage: [],
    tasks: [],
    rejected: [],
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("CorrectionReport", () => {
  let container: HTMLDivElement;
  let root: Root;
  let emit: (next: CorrectionRecord) => void;
  const unlisten = vi.fn<() => void>();

  beforeEach(() => {
    vi.mocked(readCorrection).mockReset();
    vi.mocked(resumeCorrection).mockReset();
    vi.mocked(listenCorrectionUpdated).mockReset();
    unlisten.mockClear();
    vi.mocked(listenCorrectionUpdated).mockImplementation(async (handler) => {
      emit = handler;
      return unlisten;
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function render() {
    await act(async () => root.render(createElement(CorrectionReport, { workspaceId: "ws-1", reviewId: "rev-1" })));
  }

  it("ne rend rien quand aucune correction n'existe pour la review", async () => {
    vi.mocked(readCorrection).mockResolvedValue(null);

    await render();

    expect(readCorrection).toHaveBeenCalledWith("ws-1", "rev-1");
    expect(container.innerHTML).toBe("");
  });

  it("affiche un texte de chargement tant que la lecture est en cours", async () => {
    const lecture = deferred<CorrectionRecord | null>();
    vi.mocked(readCorrection).mockReturnValue(lecture.promise);

    await render();

    expect(container.querySelector('[role="status"]')?.textContent).toBe("Chargement de la correction…");

    await act(async () => lecture.resolve(null));
    expect(container.innerHTML).toBe("");
  });

  it("affiche le triage par statut et une tâche avec son agent", async () => {
    vi.mocked(readCorrection).mockResolvedValue(
      record({
        triage: [
          { id: "c1", severity: "majeur", path: "src/a.ts", line: 3, status: "a_traiter" },
          { id: "c2", path: "src/b.ts", line: 9, status: "corrige" },
          { id: "c3", path: "src/c.ts", line: 1, status: "corrige" },
        ],
        tasks: [{ id: "t1", constatIds: ["c1"], agent: "dev-1", state: "terminée", commitSha: "deadbeef" }],
      }),
    );

    await render();

    const items = Array.from(container.querySelectorAll("li")).map((li) => li.textContent);
    expect(items).toContain("à traiter : 1");
    expect(items).toContain("corrigé : 2");
    expect(items).toContain("écarté : 0");
    expect(container.textContent).toContain("src/a.ts:3 (majeur) : à traiter");
    expect(container.textContent).toContain("dev-1");
    expect(container.textContent).toContain("deadbeef");
  });

  it("affiche un blocage de fil avec son message en role alert", async () => {
    vi.mocked(readCorrection).mockResolvedValue(
      record({
        state: "alerte",
        alertes: [{ kind: "blocage", message: "Fil 42 : échec après 3 tentatives" }],
      }),
    );

    await render();

    const alerts = container.querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].textContent).toContain("Fil 42 : échec après 3 tentatives");
  });

  it("n'expose aucune alerte pour une correction réussie", async () => {
    vi.mocked(readCorrection).mockResolvedValue(
      record({
        state: "terminée",
        tasks: [{ id: "t1", constatIds: ["c1"], agent: "dev-1", state: "terminée" }],
      }),
    );

    await render();

    expect(container.textContent).toContain("Correction : terminée");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("annonce « rien à corriger » pour une correction terminée sans tâche", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ state: "terminée", tasks: [] }));

    await render();

    expect(container.querySelector('[role="status"]')?.textContent).toContain("Rien à corriger");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("affiche la question, les options et l'attente d'une décision sans réponse", async () => {
    vi.mocked(readCorrection).mockResolvedValue(
      record({
        state: "alerte",
        alertes: [
          {
            kind: "decision",
            message: "Choix de l'approche",
            question: "Faut-il migrer la base ?",
            options: [
              { id: "oui", libelle: "Oui, migrer" },
              { id: "non", libelle: "Non, garder" },
            ],
          },
        ],
      }),
    );

    await render();

    expect(container.textContent).toContain("Faut-il migrer la base ?");
    expect(container.textContent).toContain("Oui, migrer");
    expect(container.textContent).toContain("Non, garder");
    expect(container.textContent).toContain("En attente de réponse : voir la bannière de supervision");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("le bouton Répondre émet l'évènement de réouverture pour cette review", async () => {
    vi.mocked(readCorrection).mockResolvedValue(
      record({
        state: "alerte",
        alertes: [{ kind: "decision", message: "Choix", question: "Migrer ?" }],
      }),
    );
    const dispatch = vi.spyOn(window, "dispatchEvent");

    await render();
    const answer = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Répondre");
    expect(answer?.type).toBe("button");
    await act(async () => answer!.click());

    const event = dispatch.mock.calls.map(([evt]) => evt).find((evt) => evt.type === DECISION_REOPEN_EVENT);
    expect((event as CustomEvent<{ reviewId: string }> | undefined)?.detail).toEqual({ reviewId: "rev-1" });
    dispatch.mockRestore();
  });

  it("affiche la réponse d'une décision", async () => {
    vi.mocked(readCorrection).mockResolvedValue(
      record({
        state: "en cours",
        alertes: [{ kind: "decision", message: "Choix", question: "Migrer ?", reponse: "Oui" }],
      }),
    );

    await render();

    expect(container.textContent).toContain("Réponse : Oui");
    expect(container.textContent).not.toContain("En attente de réponse");
  });

  it("affiche le libellé de l'option choisie et non son identifiant", async () => {
    vi.mocked(readCorrection).mockResolvedValue(
      record({
        state: "en cours",
        alertes: [
          {
            kind: "decision",
            message: "Choix",
            question: "Migrer ?",
            options: [{ id: "oui-migrer", libelle: "Oui, migrer" }],
            reponse: "oui-migrer",
          },
        ],
      }),
    );

    await render();

    expect(container.textContent).toContain("Réponse : Oui, migrer");
    expect(container.textContent).not.toContain("oui-migrer");
  });

  it("affiche un message de lecture illisible en role alert", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(readCorrection).mockRejectedValue(new Error("json invalide"));

    await render();

    const alerts = container.querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].textContent).toContain("Correction illisible");
    expect(alerts[0].textContent).toContain("Le fichier de correction ne peut pas être lu.");
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("relance la lecture avec Réessayer après une erreur", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(readCorrection)
      .mockRejectedValueOnce(new Error("json invalide"))
      .mockResolvedValueOnce(record({ state: "en cours" }));

    await render();
    const bouton = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Réessayer");
    await act(async () => {
      bouton?.click();
    });

    expect(readCorrection).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Correction : en cours");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    consoleError.mockRestore();
  });

  it("affiche le verdict de contrôle en français", async () => {
    vi.mocked(readCorrection).mockResolvedValue(
      record({
        state: "alerte",
        controlReview: {
          status: "done",
          outcome: { verdict: "red", blockingFindings: 2, reviewFolder: "reviews/controle-1" },
        },
      }),
    );

    await render();

    expect(container.textContent).toContain("Verdict : rouge · constats à corriger : 2");
    expect(container.textContent).not.toContain("red");
  });

  function relanceButton(): HTMLButtonElement | undefined {
    return Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Relancer");
  }

  it("affiche Relancer pour une correction arrêtée et relance avec les identifiants", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ state: "arrêtée" }));
    vi.mocked(resumeCorrection).mockResolvedValue(record({ state: "en cours", cycles: 2 }));

    await render();
    const button = relanceButton();
    expect(button).toBeDefined();
    await act(async () => button!.click());

    expect(resumeCorrection).toHaveBeenCalledWith("ws-1", "rev-1");
    expect(container.textContent).toContain("Correction : en cours");
  });

  it("masque Relancer tant qu'une décision attend une réponse", async () => {
    vi.mocked(readCorrection).mockResolvedValue(
      record({
        state: "alerte",
        alertes: [{ kind: "decision", message: "Choix", question: "Migrer ?" }],
      }),
    );

    await render();

    expect(relanceButton()).toBeUndefined();
  });

  it("masque Relancer pour une correction en attente", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ state: "en attente" }));

    await render();

    expect(relanceButton()).toBeUndefined();
  });

  it("affiche le refus de reprise dans un role alert", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ state: "interrompue" }));
    vi.mocked(resumeCorrection).mockRejectedValue("Reprise refusée : une décision attend une réponse");

    await render();
    await act(async () => relanceButton()!.click());

    const alerts = container.querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].className).toContain("report-error");
    expect(alerts[0].textContent).toContain("Reprise refusée : une décision attend une réponse");
  });

  it("ignore la reprise périmée quand la review change pendant la reprise", async () => {
    vi.mocked(readCorrection).mockImplementation(async (_workspaceId, id) =>
      id === "rev-1" ? record({ state: "arrêtée" }) : record({ reviewId: "rev-2", state: "interrompue" }),
    );
    const pending = deferred<CorrectionRecord>();
    vi.mocked(resumeCorrection).mockReturnValue(pending.promise);

    await render();
    await act(async () => relanceButton()!.click());
    await act(async () =>
      root.render(createElement(CorrectionReport, { workspaceId: "ws-1", reviewId: "rev-2" })),
    );
    await act(async () => pending.resolve(record({ state: "en cours" })));

    expect(container.textContent).toContain("Correction : interrompue");
    expect(container.textContent).not.toContain("Correction : en cours");
    expect(relanceButton()?.disabled).toBe(false);
  });

  it("ignore la reprise périmée quand une mise à jour arrive pendant la reprise", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ state: "arrêtée" }));
    const pending = deferred<CorrectionRecord>();
    vi.mocked(resumeCorrection).mockReturnValue(pending.promise);

    await render();
    await act(async () => relanceButton()!.click());
    await act(async () => emit(record({ state: "en cours", cycles: 3 })));
    await act(async () => pending.resolve(record({ state: "alerte", cycles: 2 })));

    expect(container.textContent).toContain("Correction : en cours");
    expect(container.textContent).toContain("Cycles : 3");
    expect(container.textContent).not.toContain("Correction : alerte");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("affiche Relance… et désactive le bouton pendant la reprise", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ state: "arrêtée" }));
    const pending = deferred<CorrectionRecord>();
    vi.mocked(resumeCorrection).mockReturnValue(pending.promise);

    await render();
    await act(async () => relanceButton()!.click());

    expect(relanceButton()).toBeUndefined();
    const busy = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Relance…");
    expect(busy?.disabled).toBe(true);

    await act(async () => pending.resolve(record({ state: "arrêtée" })));
    expect(relanceButton()?.disabled).toBe(false);
  });

  it("ignore les mises à jour d'une autre review et se désabonne au démontage", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ state: "en cours" }));
    await render();

    await act(async () => emit(record({ reviewId: "autre", state: "arrêtée" })));
    expect(container.textContent).toContain("Correction : en cours");

    await act(async () => emit(record({ state: "terminée" })));
    expect(container.textContent).toContain("Correction : terminée");

    act(() => root.unmount());
    expect(unlisten).toHaveBeenCalledTimes(1);
    root = createRoot(container);
  });
});
