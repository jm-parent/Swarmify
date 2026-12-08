// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerDecision, listenCorrectionAlerts, listenCorrectionUpdated, readCorrection } from "./correctionApi";
import { DECISION_REOPEN_EVENT, DecisionPopup } from "./DecisionPopup";
import type { CorrectionAlertPayload, CorrectionRecord } from "./types";

vi.mock("./correctionApi", () => ({
  readCorrection: vi.fn(),
  listenCorrectionAlerts: vi.fn(),
  listenCorrectionUpdated: vi.fn(),
  answerDecision: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DECISION = {
  kind: "decision" as const,
  id: "decision-2-0",
  message: "Choix d'architecture",
  question: "Migrer la base ?",
  options: [
    { id: "oui", libelle: "Oui, migrer" },
    { id: "non", libelle: "Non" },
  ],
};

function record(overrides: Partial<CorrectionRecord> = {}): CorrectionRecord {
  return {
    version: 1,
    reviewId: "rev-1",
    headSha: "abc123",
    state: "alerte",
    cycles: 1,
    triage: [],
    tasks: [],
    rejected: [],
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

describe("DecisionPopup", () => {
  let container: HTMLDivElement;
  let root: Root;
  let emitAlert: (payload: CorrectionAlertPayload) => void;
  const unlisten = vi.fn<() => void>();

  beforeEach(() => {
    vi.mocked(readCorrection).mockReset();
    vi.mocked(answerDecision).mockReset();
    vi.mocked(listenCorrectionAlerts).mockReset();
    vi.mocked(listenCorrectionUpdated).mockReset();
    vi.mocked(listenCorrectionAlerts).mockImplementation(async (handler) => {
      emitAlert = handler;
      return unlisten;
    });
    vi.mocked(listenCorrectionUpdated).mockImplementation(async () => unlisten);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function render() {
    await act(async () =>
      root.render(createElement(DecisionPopup, { workspaceId: "ws-1", reviewId: "rev-1" })),
    );
  }

  function dialog(): HTMLElement | null {
    return document.body.querySelector<HTMLElement>('[role="alertdialog"]');
  }

  function buttonLabelled(label: string): HTMLButtonElement {
    const found = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent === label,
    );
    if (!found) throw new Error(`bouton « ${label} » introuvable`);
    return found;
  }

  it("ouvre au montage la décision ouverte avec sa question et un bouton par option", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ alertes: [DECISION] }));

    await render();

    expect(readCorrection).toHaveBeenCalledWith("ws-1", "rev-1");
    expect(dialog()?.textContent).toContain("Migrer la base ?");
    expect(buttonLabelled("Oui, migrer")).toBeTruthy();
    expect(buttonLabelled("Non")).toBeTruthy();
  });

  it("appelle answerDecision avec l'option cliquée", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ alertes: [DECISION] }));
    vi.mocked(answerDecision).mockResolvedValue(record());
    await render();

    await act(async () => buttonLabelled("Oui, migrer").click());

    expect(answerDecision).toHaveBeenCalledWith("ws-1", "rev-1", "decision-2-0", "oui");
    expect(dialog()).toBeNull();
  });

  it("ferme sans répondre : masque la popup sans appeler answerDecision", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ alertes: [DECISION] }));
    await render();

    await act(async () => buttonLabelled("Fermer").click());

    expect(dialog()).toBeNull();
    expect(answerDecision).not.toHaveBeenCalled();
  });

  it("ferme avec Échap sans répondre et réapparaît à la prochaine alerte reçue", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ alertes: [DECISION] }));
    await render();

    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(dialog()).toBeNull();

    await act(async () => emitAlert({ ...DECISION, reviewId: "rev-1" }));

    expect(dialog()?.textContent).toContain("Migrer la base ?");
    expect(answerDecision).not.toHaveBeenCalled();
  });

  it("affiche l'échec de answerDecision en role alert et garde la popup avec les boutons réactivés", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ alertes: [DECISION] }));
    vi.mocked(answerDecision).mockRejectedValue(new Error("Décision déjà tranchée"));
    await render();

    await act(async () => buttonLabelled("Non").click());

    const alert = document.body.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("Réponse impossible : Décision déjà tranchée");
    expect(dialog()).not.toBeNull();
    expect(buttonLabelled("Oui, migrer").disabled).toBe(false);
    expect(buttonLabelled("Non").disabled).toBe(false);
  });

  it("n'ouvre pas la popup pour une décision déjà répondue", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ alertes: [{ ...DECISION, reponse: "oui" }] }));

    await render();

    expect(dialog()).toBeNull();
  });

  it("pendant un envoi, Échap ne ferme pas la popup et les boutons sont désactivés", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ alertes: [DECISION] }));
    let resolveAnswer: (value: CorrectionRecord) => void = () => {};
    vi.mocked(answerDecision).mockReturnValue(
      new Promise<CorrectionRecord>((resolve) => {
        resolveAnswer = resolve;
      }),
    );
    await render();

    await act(async () => buttonLabelled("Oui, migrer").click());
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));

    const card = dialog();
    expect(card).not.toBeNull();
    const buttons = Array.from(card?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((button) => button.disabled)).toBe(true);

    await act(async () => resolveAnswer(record()));
  });

  it("rouvre la décision après fermeture, et ignore l'évènement d'une autre review", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ alertes: [DECISION] }));
    await render();
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(dialog()).toBeNull();

    await act(async () =>
      window.dispatchEvent(new CustomEvent(DECISION_REOPEN_EVENT, { detail: { reviewId: "autre" } })),
    );
    expect(dialog()).toBeNull();

    await act(async () =>
      window.dispatchEvent(new CustomEvent(DECISION_REOPEN_EVENT, { detail: { reviewId: "rev-1" } })),
    );
    expect(dialog()?.textContent).toContain("Migrer la base ?");
    expect(answerDecision).not.toHaveBeenCalled();
  });

  it("n'écrase pas une popup reçue pendant la relecture", async () => {
    vi.mocked(readCorrection).mockResolvedValueOnce(record());
    let resolveReopen: (value: CorrectionRecord) => void = () => {};
    vi.mocked(readCorrection).mockReturnValueOnce(
      new Promise<CorrectionRecord>((resolve) => {
        resolveReopen = resolve;
      }),
    );
    await render();

    await act(async () =>
      window.dispatchEvent(new CustomEvent(DECISION_REOPEN_EVENT, { detail: { reviewId: "rev-1" } })),
    );
    expect(readCorrection).toHaveBeenCalledTimes(2);

    await act(async () =>
      emitAlert({ ...DECISION, message: "Alerte A", reviewId: "rev-1" }),
    );
    expect(dialog()?.textContent).toContain("Alerte A");

    await act(async () =>
      resolveReopen(
        record({ alertes: [{ ...DECISION, message: "Décision B", question: "Autre question ?" }] }),
      ),
    );

    expect(dialog()?.textContent).toContain("Alerte A");
    expect(dialog()?.textContent).not.toContain("Décision B");
    expect(dialog()?.textContent).not.toContain("Autre question ?");
  });

  it("donne le focus à la première option à l'ouverture, pas au bouton Fermer", async () => {
    vi.mocked(readCorrection).mockResolvedValue(record({ alertes: [DECISION] }));

    await render();

    expect(document.activeElement).toBe(buttonLabelled("Oui, migrer"));
  });
});
