// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Proposal, ReviewCommentsView, ReviewTarget } from "../reviews/commentsApi";
import { PublicationList } from "./PublicationList";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("../boardStore", () => {
  const store = { getState: () => ({ workspaceId: "ws-1" }) };
  return { useBoardApi: () => store };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: "p1",
    reviewer: "security",
    path: "src/a.ts",
    line: 3,
    body: "Corrige ceci",
    placement: "inline",
    state: "en attente",
    reviewedCommit: "abc123",
    ...overrides,
  };
}

function view(proposals: Proposal[]): ReviewCommentsView {
  return { status: "ok", proposals, rejected: [], warnings: [] };
}

function target(overrides: Partial<ReviewTarget> = {}): ReviewTarget {
  return {
    state: "OPEN",
    isCrossRepository: false,
    headRefOid: "abc123",
    reviewedCommit: "abc123",
    headMoved: false,
    ...overrides,
  };
}

function publishCalls() {
  return vi.mocked(invoke).mock.calls.filter(([command]) => command === "publish_review_comment");
}

describe("PublicationList", () => {
  let container: HTMLDivElement;
  let root: Root;

  async function render(
    proposals: Proposal[],
    check: () => Promise<ReviewTarget> = async () => target(),
  ) {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "read_review_comments") return view(proposals);
      if (command === "check_review_target") return check();
      throw new Error(`commande inattendue : ${command}`);
    });
    await act(async () => root.render(createElement(PublicationList, { reviewId: "rev-1", knownReviewers: ["security"], canPublish: true })));
  }

  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(openUrl).mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("n'affiche ni les propositions en attente ni les publiées, sans appel de publication", async () => {
    await render([proposal({ id: "p1" }), proposal({ id: "p2", state: "publiée", link: "https://github.com/o/r/pull/1#discussion_r0" })]);

    expect(container.querySelector("li")).toBeNull();
    expect(container.querySelector(".publication-button")).toBeNull();
    expect(publishCalls()).toHaveLength(0);
  });

  it("ne lance qu'une publication quand on clique deux fois avant la réponse", async () => {
    await render([proposal({ state: "échec", reason: "refusé par GitHub" })]);
    let resolvePublish!: (value: Proposal) => void;
    vi.mocked(invoke).mockImplementation((command: string) => {
      if (command === "publish_review_comment") {
        return new Promise<Proposal>((resolve) => (resolvePublish = resolve));
      }
      throw new Error(`commande inattendue : ${command}`);
    });

    const button = container.querySelector<HTMLButtonElement>(".publication-button")!;
    act(() => {
      button.click();
      button.click();
    });
    expect(publishCalls()).toHaveLength(1);
    expect(container.querySelector("li")?.dataset.state).toBe("en cours");
    const publishButton = container.querySelector<HTMLButtonElement>(".publication-button")!;
    expect(publishButton.disabled).toBe(true);
    expect(publishButton.getAttribute("aria-busy")).toBe("true");

    await act(async () => resolvePublish(proposal({ state: "échec", reason: "refusé par GitHub" })));
    expect(container.querySelector("li")?.dataset.state).toBe("échec");
    expect(container.textContent).toContain("refusé par GitHub");
  });

  it("réessaie une publication en échec, bouton désactivé pendant l'appel", async () => {
    await render([proposal({ state: "échec", reason: "refusé par GitHub" })]);
    let resolveRetry!: (value: Proposal) => void;
    vi.mocked(invoke).mockImplementation((command: string) => {
      if (command === "publish_review_comment") {
        return new Promise<Proposal>((resolve) => (resolveRetry = resolve));
      }
      throw new Error(`commande inattendue : ${command}`);
    });

    const retry = () => Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent === "Réessayer",
    );
    expect(container.textContent).toContain("refusé par GitHub");
    act(() => retry()!.click());

    expect(publishCalls()).toHaveLength(1);
    expect(retry()!.disabled).toBe(true);
    expect(container.querySelector("li")?.dataset.state).toBe("en cours");

    await act(async () => resolveRetry(proposal({ state: "publiée", link: "https://github.com/o/r/pull/1#discussion_r2" })));
    expect(container.querySelector("li")).toBeNull();
    expect(retry()).toBeUndefined();
  });

  it("affiche une proposition rejetée sans bouton d'action", async () => {
    await render([proposal({ state: "rejetée", reason: "Hors périmètre" })]);

    expect(container.querySelector("li")?.dataset.state).toBe("rejetée");
    expect(container.textContent).toContain("Hors périmètre");
    expect(container.querySelector("button")).toBeNull();
  });

  it("affiche un avertissement publié sans la classe d'erreur ni bouton d'action", async () => {
    await render([
      proposal({
        state: "publiée",
        reason: "diff de la PR illisible, commentaire général : introuvable",
        placement: "general",
        link: "https://github.com/o/r/pull/1#issuecomment-1",
      }),
    ]);

    const warning = Array.from(container.querySelectorAll("li")).find((li) => li.textContent?.includes("Avertissement"));
    expect(warning?.textContent).toBe(
      "Avertissement : security sur src/a.ts:3 : diff de la PR illisible, commentaire général : introuvable",
    );
    expect(container.querySelector(".report-error-reason")).toBeNull();
    expect(container.querySelector(".publication-button")).toBeNull();
    expect(container.querySelector(".publication-title")?.textContent).toBe("Avertissements");
    expect(warning?.classList.contains("state-color-warn")).toBe(true);
  });

  it("affiche l'erreur quand GitHub refuse la nouvelle tentative", async () => {
    await render([proposal({ state: "échec", reason: "refusé par GitHub" })]);
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "publish_review_comment") throw "La PR est fermée.";
      if (command === "read_review_comments") return view([proposal({ state: "échec", reason: "refusé par GitHub" })]);
      throw new Error(`commande inattendue : ${command}`);
    });

    await act(async () => container.querySelector<HTMLButtonElement>(".publication-button")!.click());

    expect(container.querySelector("li")?.dataset.state).toBe("échec");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Publication impossible : La PR est fermée.");
  });

  it("affiche l'état relu et n'offre plus Réessayer quand l'écriture locale échoue après un POST réussi", async () => {
    await render([proposal({ state: "échec", reason: "refusé par GitHub" })]);
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "publish_review_comment") throw "écriture de publications.json impossible";
      if (command === "read_review_comments") {
        return view([proposal({ state: "publiée", link: "https://github.com/o/r/pull/1#discussion_r3" })]);
      }
      throw new Error(`commande inattendue : ${command}`);
    });

    await act(async () => container.querySelector<HTMLButtonElement>(".publication-button")!.click());

    expect(container.querySelector("li")).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Publication impossible : écriture de publications.json impossible",
    );
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it("explique une publication interrompue au lieu d'afficher la raison brute", async () => {
    await render([proposal({ state: "échec", reason: "interrompue" })]);

    const paragraphs = Array.from(container.querySelectorAll("p")).map((p) => p.textContent);
    expect(paragraphs).toContain(
      "Publication interrompue : elle a peut-être déjà été envoyée sur GitHub. Vérifiez la PR avant de réessayer.",
    );
    expect(paragraphs).not.toContain("interrompue");
  });

  it("n'affiche Réessayer qu'après la vérification de la PR", async () => {
    let resolveTarget!: (value: ReviewTarget) => void;
    await render([proposal({ state: "échec", reason: "refusé par GitHub" })], () => new Promise<ReviewTarget>((resolve) => (resolveTarget = resolve)));

    expect(container.textContent).toContain("Vérification de la PR…");
    expect(container.querySelector(".publication-button")).toBeNull();

    await act(async () => resolveTarget(target()));
    expect(container.textContent).not.toContain("Vérification de la PR…");
    expect(container.querySelector(".publication-button")?.textContent).toBe("Réessayer");
  });

  it("n'offre pas Réessayer tant que la review n'est pas terminée", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "read_review_comments") return view([proposal({ state: "échec", reason: "refusé par GitHub" })]);
      throw new Error(`commande inattendue : ${command}`);
    });
    await act(async () =>
      root.render(createElement(PublicationList, { reviewId: "rev-1", knownReviewers: ["security"], canPublish: false })),
    );

    expect(container.querySelector("li")?.dataset.state).toBe("échec");
    expect(container.querySelector(".publication-button")).toBeNull();
    expect(vi.mocked(invoke).mock.calls.some(([command]) => command === "check_review_target")).toBe(false);
  });

  it("affiche les entrées ignorées avec reviewer, index et raison, sans bouton", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "read_review_comments") {
        return {
          status: "ok",
          proposals: [],
          rejected: [
            { index: 0, reviewer: "intrus", reason: "reviewer inconnu : intrus" },
            { index: 2, reason: "line doit être un entier supérieur ou égal à 1" },
          ],
          warnings: [],
        } satisfies ReviewCommentsView;
      }
      throw new Error(`commande inattendue : ${command}`);
    });
    await act(async () => root.render(createElement(PublicationList, { reviewId: "rev-1", knownReviewers: ["security"], canPublish: true })));

    expect(container.querySelector(".publication-title")?.textContent).toBe("Entrées ignorées");
    const items = container.querySelectorAll("ul.report-failed-reviewers li");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toBe("intrus entrée 1 : reviewer inconnu : intrus");
    expect(items[1].textContent).toContain("entrée 3 : line doit être");
    expect(container.querySelector("button")).toBeNull();
  });

  it("affiche la raison quand commentaires.json est illisible ou de version inconnue", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "read_review_comments") {
        return {
          status: "illisible",
          statusReason: "version de commentaires.json non prise en charge : 2",
          proposals: [],
          rejected: [],
          warnings: [],
        } satisfies ReviewCommentsView;
      }
      throw new Error(`commande inattendue : ${command}`);
    });
    await act(async () => root.render(createElement(PublicationList, { reviewId: "rev-1", knownReviewers: ["security"], canPublish: true })));

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "version de commentaires.json non prise en charge : 2",
    );
    expect(container.querySelector("button")).toBeNull();
  });

  it("affiche un avertissement si la tête de la PR a bougé, sans bloquer la publication", async () => {
    await render([proposal({ state: "échec", reason: "refusé par GitHub" })], async () => target({ headRefOid: "def456", headMoved: true }));

    expect(container.querySelector(".report-message")?.textContent).toContain("La tête de la PR a changé");
    expect(container.querySelector('[role="status"]')?.classList.contains("state-color-warn")).toBe(true);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector(".publication-button")?.textContent).toBe("Réessayer");
  });

  it("refuse la publication avec le motif quand la PR est fermée, sans appel de publication", async () => {
    await render([proposal({ state: "échec", reason: "refusé par GitHub" })], () => Promise.reject("La PR est fermée."));

    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Publication bloquée : La PR est fermée.");
    expect(container.querySelector("li")?.dataset.state).toBe("échec");
    expect(container.querySelectorAll("button")).toHaveLength(0);
    expect(publishCalls()).toHaveLength(0);
  });

  it("ne vérifie la cible de la PR que s'il existe une proposition publiable", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "read_review_comments") {
        return { status: "ok", proposals: [], rejected: [{ index: 0, reason: "reviewer inconnu" }], warnings: [] } satisfies ReviewCommentsView;
      }
      throw new Error(`commande inattendue : ${command}`);
    });
    await act(async () => root.render(createElement(PublicationList, { reviewId: "rev-1", knownReviewers: ["security"], canPublish: true })));

    expect(vi.mocked(invoke).mock.calls.some(([command]) => command === "check_review_target")).toBe(false);
  });
});
