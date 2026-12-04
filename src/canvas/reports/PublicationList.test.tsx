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

  it("n'appelle publish_review_comment qu'après un clic sur Publier", async () => {
    await render([proposal({ id: "p1" }), proposal({ id: "p2", body: "Autre point", line: 9 })]);

    expect(container.textContent).toContain("Corrige ceci");
    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(container.querySelector("li")?.dataset.state).toBe("en attente");
    expect(container.querySelector('button[aria-label="Publier le commentaire de security sur src/a.ts:3"]')).not.toBeNull();
    expect(publishCalls()).toHaveLength(0);
  });

  it("publie la proposition cliquée et affiche le lien du commentaire publié", async () => {
    await render([proposal()]);
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "publish_review_comment") {
        return proposal({ state: "publiée", link: "https://github.com/o/r/pull/1#discussion_r1" });
      }
      throw new Error(`commande inattendue : ${command}`);
    });

    await act(async () => container.querySelector<HTMLButtonElement>(".publication-button")!.click());

    expect(invoke).toHaveBeenCalledWith("publish_review_comment", {
      workspaceId: "ws-1",
      reviewId: "rev-1",
      knownReviewers: ["security"],
      id: "p1",
    });
    expect(container.querySelector("li")?.dataset.state).toBe("publiée");
    expect(container.querySelector(".publication-button")?.textContent).toBe("Voir le commentaire");

    await act(async () => container.querySelector<HTMLButtonElement>(".publication-button")!.click());
    expect(openUrl).toHaveBeenCalledWith("https://github.com/o/r/pull/1#discussion_r1");
  });

  it("ne lance qu'une publication quand on clique deux fois avant la réponse", async () => {
    await render([proposal()]);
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
    expect(container.querySelector("li")?.dataset.state).toBe("publiée");
    expect(retry()).toBeUndefined();
  });

  it("rejette la proposition puis recharge la liste sans bouton d'action", async () => {
    await render([proposal()]);
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "reject_review_comment") return proposal({ state: "rejetée" });
      if (command === "read_review_comments") return view([proposal({ state: "rejetée" })]);
      throw new Error(`commande inattendue : ${command}`);
    });

    const reject = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent === "Rejeter",
    )!;
    await act(async () => reject.click());

    expect(invoke).toHaveBeenCalledWith("reject_review_comment", {
      workspaceId: "ws-1",
      reviewId: "rev-1",
      knownReviewers: ["security"],
      id: "p1",
    });
    expect(container.querySelector("li")?.dataset.state).toBe("rejetée");
    expect(container.querySelector("button")).toBeNull();
  });

  it("garde la proposition en attente et affiche l'erreur quand la publication est refusée avant appel", async () => {
    await render([proposal()]);
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "publish_review_comment") throw "La PR est fermée.";
      throw new Error(`commande inattendue : ${command}`);
    });

    await act(async () => container.querySelector<HTMLButtonElement>(".publication-button")!.click());

    expect(container.querySelector("li")?.dataset.state).toBe("en attente");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("La PR est fermée.");
  });

  it("affiche l'état relu et n'offre plus Publier quand l'écriture locale échoue après un POST réussi", async () => {
    await render([proposal()]);
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "publish_review_comment") throw "écriture de publications.json impossible";
      if (command === "read_review_comments") {
        return view([proposal({ state: "publiée", link: "https://github.com/o/r/pull/1#discussion_r3" })]);
      }
      throw new Error(`commande inattendue : ${command}`);
    });

    await act(async () => container.querySelector<HTMLButtonElement>(".publication-button")!.click());

    expect(container.querySelector("li")?.dataset.state).toBe("publiée");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Publication impossible : écriture de publications.json impossible",
    );
    const labels = Array.from(container.querySelectorAll("button")).map((button) => button.textContent);
    expect(labels).toEqual(["Voir le commentaire"]);
  });

  it("ne lance qu'un rejet quand on clique deux fois, bouton désactivé pendant l'appel", async () => {
    await render([proposal()]);
    let resolveReject!: (value: Proposal) => void;
    vi.mocked(invoke).mockImplementation((command: string) => {
      if (command === "reject_review_comment") return new Promise<Proposal>((resolve) => (resolveReject = resolve));
      if (command === "read_review_comments") return Promise.resolve(view([proposal({ state: "rejetée" })]));
      throw new Error(`commande inattendue : ${command}`);
    });
    const reject = () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === "Rejeter")!;

    act(() => {
      reject().click();
      reject().click();
    });
    expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "reject_review_comment")).toHaveLength(1);
    expect(reject().disabled).toBe(true);

    await act(async () => resolveReject(proposal({ state: "rejetée" })));
    expect(container.querySelector("li")?.dataset.state).toBe("rejetée");
  });

  it("explique une publication interrompue au lieu d'afficher la raison brute", async () => {
    await render([proposal({ state: "échec", reason: "interrompue" })]);

    const paragraphs = Array.from(container.querySelectorAll("p")).map((p) => p.textContent);
    expect(paragraphs).toContain(
      "Publication interrompue : elle a peut-être déjà été envoyée sur GitHub. Vérifiez la PR avant de réessayer.",
    );
    expect(paragraphs).not.toContain("interrompue");
  });

  it("n'active pas Publier tant que la cible de la PR n'est pas vérifiée", async () => {
    let resolveTarget!: (value: ReviewTarget) => void;
    await render([proposal()], () => new Promise<ReviewTarget>((resolve) => (resolveTarget = resolve)));

    expect(container.textContent).toContain("Vérification de la PR…");
    expect(container.querySelector('button[aria-label^="Publier"]')).toBeNull();

    await act(async () => resolveTarget(target()));
    expect(container.textContent).not.toContain("Vérification de la PR…");
    expect(container.querySelector(".publication-button")?.textContent).toBe("Publier");
  });

  it("indique pourquoi rien n'est publiable quand la review n'est pas terminée", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "read_review_comments") return view([proposal()]);
      if (command === "check_review_target") return target();
      throw new Error(`commande inattendue : ${command}`);
    });
    await act(async () =>
      root.render(createElement(PublicationList, { reviewId: "rev-1", knownReviewers: ["security"], canPublish: false })),
    );

    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "Publication indisponible : la review n'est pas terminée.",
    );
    expect(container.querySelector(".publication-button")?.textContent).toBe("Rejeter");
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
    await render([proposal()], async () => target({ headRefOid: "def456", headMoved: true }));

    expect(container.querySelector(".report-message")?.textContent).toContain("La tête de la PR a changé");
    expect(container.querySelector('[role="status"]')?.classList.contains("state-color-warn")).toBe(true);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector(".publication-button")?.textContent).toBe("Publier");
  });

  it("refuse la publication avec le motif quand la PR est fermée, sans appel de publication", async () => {
    await render([proposal()], () => Promise.reject("La PR est fermée."));

    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Publication bloquée : La PR est fermée.");
    expect(container.querySelector("li")?.dataset.state).toBe("en attente");
    const labels = Array.from(container.querySelectorAll("button")).map((button) => button.textContent);
    expect(labels).toEqual(["Rejeter"]);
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
