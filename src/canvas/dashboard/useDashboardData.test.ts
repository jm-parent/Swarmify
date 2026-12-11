// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadProgress } from "./actionModel";
import { useDashboardStore } from "./dashboardStore";
import { REVIEW_POLL_MS } from "../persistence";
import { useDashboardData } from "./useDashboardData";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

const REVIEW = {
  reviewId: "rev-1",
  groupId: "g-1",
  prRef: { owner: "acme", repo: "app", number: 7 },
  state: "done",
  errorReason: null,
  failedReviewers: [],
  dismissed: false,
  startedAt: 1000,
};

const PREVIOUS: ThreadProgress = {
  commentaires: 4,
  reponses: 1,
  resolus: 2,
  enAttente: 2,
  lectureAt: "2026-12-08T09:00:00.000Z",
};

let root: Root | undefined;
let container: HTMLElement | undefined;
// Correction renvoyée par read_correction : nulle (review non lancée) sauf dans les tests qui en ont besoin.
let storedCorrection: unknown = null;

function Probe({ workspaceId }: { workspaceId: string }): null {
  useDashboardData(workspaceId);
  return null;
}

// Simule le serveur : la liste des reviews sélectionne l'action au premier appel quand selectOnList est vrai.
function mockBackend(
  readThreads: () => Promise<unknown>,
  selectOnList: boolean,
  readPrStates: () => Promise<unknown> = async () => [],
): void {
  invokeMock.mockImplementation(async (command: string) => {
    switch (command) {
      case "list_review_reports":
        if (selectOnList) useDashboardStore.getState().select(REVIEW.reviewId);
        return [REVIEW];
      case "read_correction":
        return storedCorrection;
      case "read_review_report":
        return { report: { kind: "missing" } };
      case "read_review_thread_counts":
        return readThreads();
      case "read_pr_states":
        return readPrStates();
      default:
        throw new Error(`commande inattendue : ${command}`);
    }
  });
}

async function mountAndSettle(): Promise<void> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(Probe, { workspaceId: "ws" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function threadCallCount(): number {
  return invokeMock.mock.calls.filter(([command]) => command === "read_review_thread_counts").length;
}

function listCallCount(): number {
  return invokeMock.mock.calls.filter(([command]) => command === "list_review_reports").length;
}

// Variante pour les tests à horloge simulée : mountAndSettle attend un setTimeout réel.
async function mountWithFakeTimers(): Promise<void> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(Probe, { workspaceId: "ws" }));
    await vi.advanceTimersByTimeAsync(0);
  });
}

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

beforeEach(() => {
  invokeMock.mockReset();
  useDashboardStore.setState({ open: true, selectedKey: null, actions: [], threads: {} });
  storedCorrection = null;
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  useDashboardStore.setState({ open: false });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useDashboardData : fils de discussion", () => {
  it("lit les fils d'une action non sélectionnée et les range sous sa clé", async () => {
    mockBackend(async () => ({ comments: 1, replies: 0, resolved: 0 }), false);

    await mountAndSettle();

    expect(threadCallCount()).toBe(1);
    expect(useDashboardStore.getState().threads["rev-1"]).toEqual({
      commentaires: 1,
      reponses: 0,
      resolus: 0,
      enAttente: 1,
      lectureAt: expect.any(String),
    });
  });

  it("relit les fils toutes les 10 s et non à chaque tick de la liste", async () => {
    vi.useFakeTimers();
    mockBackend(async () => ({ comments: 1, replies: 0, resolved: 0 }), false);

    await mountWithFakeTimers();
    expect(threadCallCount()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(REVIEW_POLL_MS);
    });
    expect(threadCallCount()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000 - REVIEW_POLL_MS);
    });
    expect(threadCallCount()).toBe(2);
  });

  it("lit les fils de l'action sélectionnée et les range sous sa clé", async () => {
    mockBackend(async () => ({ comments: 5, replies: 2, resolved: 3 }), true);

    await mountAndSettle();

    expect(invokeMock).toHaveBeenCalledWith("read_review_thread_counts", { workspaceId: "ws", reviewId: "rev-1" });
    expect(useDashboardStore.getState().threads["rev-1"]).toEqual({
      commentaires: 5,
      reponses: 2,
      resolus: 3,
      enAttente: 2,
      lectureAt: expect.any(String),
    });
  });

  it("garde la valeur précédente quand la lecture des fils échoue", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    useDashboardStore.getState().setThreads("rev-1", PREVIOUS);
    mockBackend(async () => {
      throw new Error("gh indisponible");
    }, true);

    await mountAndSettle();

    expect(threadCallCount()).toBe(1);
    expect(useDashboardStore.getState().threads["rev-1"]).toEqual(PREVIOUS);
  });

  it("ne fait pas attendre le rafraîchissement de la liste à la lecture des fils", async () => {
    vi.useFakeTimers();
    mockBackend(() => new Promise(() => undefined), true);

    await mountWithFakeTimers();
    expect(listCallCount()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(REVIEW_POLL_MS);
    });

    expect(listCallCount()).toBe(2);
  });

  it("ne relance pas une lecture de fils encore en cours pour la même action", async () => {
    vi.useFakeTimers();
    mockBackend(() => new Promise(() => undefined), true);

    await mountWithFakeTimers();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(REVIEW_POLL_MS);
    });

    expect(listCallCount()).toBe(2);
    expect(threadCallCount()).toBe(1);
  });

  it("n'applique pas un résultat tardif après la fermeture du panneau", async () => {
    let resolveThreads: (value: unknown) => void = () => undefined;
    mockBackend(() => new Promise((resolve) => (resolveThreads = resolve)), true);

    await mountAndSettle();
    act(() => useDashboardStore.getState().setOpen(false));
    await act(async () => {
      resolveThreads({ comments: 5, replies: 2, resolved: 3 });
      await Promise.resolve();
    });

    expect(useDashboardStore.getState().threads).toEqual({});
  });

  it("lit au plus 4 fils à la fois, même avec davantage d'actions", async () => {
    const reviews = Array.from({ length: 6 }, (_, i) => ({ ...REVIEW, reviewId: `rev-${i}` }));
    const finishers: Array<() => void> = [];
    let inFlight = 0;
    let maxInFlight = 0;
    invokeMock.mockImplementation(async (command: string) => {
      switch (command) {
        case "list_review_reports":
          return reviews;
        case "read_correction":
          return null;
        case "read_review_report":
          return { report: { kind: "missing" } };
        case "read_review_thread_counts":
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          return new Promise((resolve) => {
            finishers.push(() => {
              inFlight -= 1;
              resolve({ comments: 0, replies: 0, resolved: 0 });
            });
          });
        case "read_pr_states":
          return [];
        default:
          throw new Error(`commande inattendue : ${command}`);
      }
    });

    await mountAndSettle();
    expect(threadCallCount()).toBe(4);

    for (let round = 0; round < 3; round++) {
      await act(async () => {
        finishers.splice(0).forEach((finish) => finish());
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    expect(threadCallCount()).toBe(6);
    expect(maxInFlight).toBe(4);
  });
});

describe("useDashboardData : état des PR", () => {
  it("affiche PR fermée pour une action non terminée dont la PR est fermée", async () => {
    vi.useFakeTimers();
    storedCorrection = {
      version: 1,
      reviewId: "rev-1",
      headSha: "abc123",
      state: "en cours",
      cycles: 0,
      triage: [],
      tasks: [],
      rejected: [],
      createdAt: 0,
      updatedAt: 0,
    };
    mockBackend(
      async () => ({ comments: 0, replies: 0, resolved: 0 }),
      false,
      async () => [{ pr: REVIEW.prRef, state: "CLOSED" }],
    );

    await mountWithFakeTimers();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(REVIEW_POLL_MS);
    });

    expect(invokeMock).toHaveBeenCalledWith("read_pr_states", { prs: [REVIEW.prRef] });
    expect(useDashboardStore.getState().actions[0].status).toBe("PR fermée");
  });
});

describe("useDashboardData : revues de contrôle", () => {
  it("ne crée pas de carte à part pour la revue de contrôle d'une PR", async () => {
    invokeMock.mockImplementation(async (command: string) => {
      switch (command) {
        case "list_review_reports":
          return [REVIEW, { ...REVIEW, reviewId: "rev-1-control-1", startedAt: 2000 }];
        case "read_correction":
          return null;
        case "read_review_report":
          return { report: { kind: "missing" } };
        case "read_pr_states":
          return [];
        default:
          throw new Error(`commande inattendue : ${command}`);
      }
    });

    await mountAndSettle();

    expect(useDashboardStore.getState().actions.map((action) => action.key)).toEqual(["rev-1"]);
  });
});

describe("useDashboardData : changement d'espace de travail", () => {
  it("efface le chemin de la dernière archive quand l'espace de travail change", async () => {
    mockBackend(async () => ({ comments: 0, replies: 0, resolved: 0 }), false);
    await mountAndSettle();
    useDashboardStore.getState().setLastArchivePath("C:\\archives\\rev-1");

    await act(async () => {
      root!.render(createElement(Probe, { workspaceId: "autre" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(useDashboardStore.getState().lastArchivePath).toBeNull();
  });
});

describe("useDashboardData : rafraîchissement sur demande", () => {
  it("relit la liste tout de suite après requestRefresh, sans attendre le sondage, et remplace la boucle précédente", async () => {
    vi.useFakeTimers();
    mockBackend(async () => ({ comments: 0, replies: 0, resolved: 0 }), false);

    await mountWithFakeTimers();
    expect(listCallCount()).toBe(1);

    act(() => useDashboardStore.getState().requestRefresh());
    expect(listCallCount()).toBe(2);
    expect(useDashboardStore.getState().refreshToken).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(REVIEW_POLL_MS);
    });
    expect(listCallCount()).toBe(3);
  });
});
