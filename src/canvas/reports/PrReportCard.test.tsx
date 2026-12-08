// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { NodeProps } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { BoardNode } from "../types";
import { PrReportCard } from "./PrReportCard";
import { closeReview } from "./reportOps";
import { readCorrection } from "../reviews/correction/correctionApi";
import type { CorrectionRecord } from "../reviews/correction/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../cards/CardFrame", () => ({ CardFrame: ({ children }: { children: unknown }) => children }));
vi.mock("../reviews/correction/correctionApi", () => ({
  readCorrection: vi.fn(async () => null),
  listenCorrectionUpdated: vi.fn(async () => () => {}),
  listenCorrectionAlerts: vi.fn(async () => () => {}),
  answerDecision: vi.fn(),
}));
vi.mock("./reportOps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./reportOps")>()),
  closeReview: vi.fn(),
}));

const { updateCard, store } = vi.hoisted(() => {
  const updateCard = vi.fn();
  return { updateCard, store: { getState: () => ({ workspaceId: "ws-1", updateCard, nodes: [] }) } };
});
vi.mock("../boardStore", () => ({
  useBoardApi: () => store,
  useBoardStore: (selector: (s: { signals: Record<string, unknown>; nodes: unknown[] }) => unknown) =>
    selector({ signals: {}, nodes: [] }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function cardProps(state: "running" | "done") {
  return {
    id: "card-1",
    selected: false,
    data: {
      title: "Rapport de revue",
      status: "idle",
      collapsed: false,
      review: {
        reviewId: "rev-1",
        groupId: "group-1",
        prRef: { owner: "o", repo: "r", number: 1 },
        state,
        failedReviewers: [],
        dismissed: false,
        report: { kind: "missing", expectedPath: "x" },
      },
    },
  } as unknown as NodeProps<BoardNode>;
}

describe("PrReportCard : clore une review", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.mocked(closeReview).mockReset();
    updateCard.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(createElement(PrReportCard, cardProps("running"))));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("n'appelle closeReview qu'après confirmation dans le dialogue", async () => {
    vi.mocked(closeReview).mockResolvedValue({ state: "error" } as Awaited<ReturnType<typeof closeReview>>);

    act(() => container.querySelector<HTMLButtonElement>(".report-close")!.click());
    expect(closeReview).not.toHaveBeenCalled();
    const dialog = document.querySelector<HTMLElement>(".confirm-card");
    expect(dialog?.getAttribute("role")).toBe("alertdialog");
    expect(document.activeElement).toBe(dialog?.querySelector(".confirm-cancel"));

    await act(async () => document.querySelector<HTMLButtonElement>(".confirm-danger")!.click());
    expect(closeReview).toHaveBeenCalledWith("ws-1", "rev-1");
    expect(updateCard).toHaveBeenCalledWith("card-1", { review: expect.objectContaining({ state: "error" }) });
  });

  it("Annuler ferme le dialogue sans clore la review", () => {
    act(() => container.querySelector<HTMLButtonElement>(".report-close")!.click());
    act(() => document.querySelector<HTMLButtonElement>(".confirm-cancel")!.click());

    expect(closeReview).not.toHaveBeenCalled();
    expect(document.querySelector(".confirm-card")).toBeNull();
  });

  it("ferme le dialogue si la review n'est plus running avant confirmation", () => {
    act(() => container.querySelector<HTMLButtonElement>(".report-close")!.click());
    expect(document.querySelector(".confirm-card")).not.toBeNull();

    act(() => root.render(createElement(PrReportCard, cardProps("done"))));

    expect(document.querySelector(".confirm-card")).toBeNull();
    expect(closeReview).not.toHaveBeenCalled();
  });

  it("pendant la clôture, le bouton affiche « Annulation… » et est désactivé", async () => {
    let resolveClose!: (value: Awaited<ReturnType<typeof closeReview>>) => void;
    vi.mocked(closeReview).mockReturnValue(new Promise((resolve) => (resolveClose = resolve)));

    try {
      act(() => container.querySelector<HTMLButtonElement>(".report-close")!.click());
      await act(async () => document.querySelector<HTMLButtonElement>(".confirm-danger")!.click());

      const button = container.querySelector<HTMLButtonElement>(".report-close")!;
      expect(button.textContent).toBe("Annulation…");
      expect(button.disabled).toBe(true);
      expect(button.getAttribute("aria-busy")).toBe("true");
    } finally {
      await act(async () => resolveClose({ state: "error" } as Awaited<ReturnType<typeof closeReview>>));
    }
  });

  it("n'affiche pas le bouton Clore une fois la review terminée", () => {
    act(() => root.render(createElement(PrReportCard, cardProps("done"))));

    expect(container.querySelector(".report-close")).toBeNull();
  });
});

describe("PrReportCard : rapport de correction", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(readCorrection).mockResolvedValue(null);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("monte le rapport de correction de la review terminée", async () => {
    vi.mocked(invoke).mockResolvedValue(null);
    vi.mocked(readCorrection).mockResolvedValue({
      version: 1,
      reviewId: "rev-1",
      headSha: "abc",
      state: "terminée",
      cycles: 2,
      triage: [],
      tasks: [{ id: "t1", constatIds: [], agent: "dev-1", state: "terminée" }],
      rejected: [],
      createdAt: 1,
      updatedAt: 2,
    } satisfies CorrectionRecord);

    await act(async () => root.render(createElement(PrReportCard, cardProps("done"))));

    expect(readCorrection).toHaveBeenCalledWith("ws-1", "rev-1");
    expect(container.querySelector(".correction-report")?.textContent).toContain("dev-1");
  });
});

describe("PrReportCard : propositions de commentaires", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("charge le plan validé puis affiche les propositions quand la review est terminée", async () => {
    const plan = JSON.stringify({
      version: 1,
      actions: [{ name: "add_reviewer", args: { reviewer: "security", title: "Sécurité", cli: "copilot", brief: "briefs/security.md" } }],
    });
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "read_review_plan") return plan;
      if (command === "read_review_comments") {
        return {
          status: "ok",
          proposals: [
            { id: "p1", reviewer: "security", path: "src/a.ts", line: 3, body: "Corrige ceci", placement: "inline", state: "rejetée", reason: "Hors périmètre", reviewedCommit: "abc" },
          ],
          rejected: [],
          warnings: [],
        };
      }
      throw new Error(`commande inattendue : ${command}`);
    });

    await act(async () => root.render(createElement(PrReportCard, cardProps("done"))));

    expect(invoke).toHaveBeenCalledWith("read_review_comments", {
      workspaceId: "ws-1",
      reviewId: "rev-1",
      knownReviewers: ["security"],
    });
    expect(container.querySelector(".publication-list")?.textContent).toContain("Hors périmètre");
    expect(invoke).not.toHaveBeenCalledWith("publish_review_comment", expect.anything());
  });

  it("n'affiche pas les propositions pendant que la review tourne", async () => {
    vi.mocked(invoke).mockResolvedValue(null);

    await act(async () => root.render(createElement(PrReportCard, cardProps("running"))));

    expect(invoke).not.toHaveBeenCalledWith("read_review_comments", expect.anything());
    expect(container.querySelector(".publication-list")).toBeNull();
  });

  it("signale un plan de review illisible au lieu de masquer les propositions sans explication", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "read_review_plan") return "{ pas du json";
      throw new Error(`commande inattendue : ${command}`);
    });

    await act(async () => root.render(createElement(PrReportCard, cardProps("done"))));

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Plan de review illisible : propositions non affichées",
    );
    expect(invoke).not.toHaveBeenCalledWith("read_review_comments", expect.anything());
  });
});
