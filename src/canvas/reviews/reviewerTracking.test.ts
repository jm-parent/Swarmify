import { describe, expect, it } from "vitest";
import type { CardSignal } from "../boardStore";
import { reviewerStatus } from "./reviewerTracking";

const spawnedAt = 1_733_059_200_000;

function reviewer(id: string) {
  return {
    id,
    data: { title: "Sécurité", status: "running" as const, collapsed: false, spawnedAt },
  };
}

describe("reviewerStatus", () => {
  it("ignore un signal idle antérieur à spawnedAt, même avec des findings", () => {
    const signals: Record<string, CardSignal> = {
      rev: { state: "idle", at: spawnedAt - 1 },
    };

    expect(reviewerStatus(reviewer("rev"), signals, true)).toBe("running");
  });

  it("passe en erreur quand l'agent est idle sans findings", () => {
    const signals: Record<string, CardSignal> = {
      rev: { state: "idle", at: spawnedAt + 500 },
    };

    expect(reviewerStatus(reviewer("rev"), signals, false)).toBe("error");
  });

  it("reste running sans signal, même avec des findings", () => {
    expect(reviewerStatus(reviewer("rev"), {}, true)).toBe("running");
  });

  it("passe en finished quand idle à l'instant de spawnedAt avec findings", () => {
    const signals: Record<string, CardSignal> = {
      rev: { state: "idle", at: spawnedAt },
    };

    expect(reviewerStatus(reviewer("rev"), signals, true)).toBe("finished");
  });

  it("passe en erreur à la fin sans erreur sans findings, même si le dernier signal n'est pas idle", () => {
    const card = { id: "rev", data: { ...reviewer("rev").data, exitedAt: spawnedAt + 500 } };
    const signals: Record<string, CardSignal> = { rev: { state: "running", at: spawnedAt + 100 } };

    expect(reviewerStatus(card, signals, false)).toBe("error");
  });

  it("passe en finished à la fin sans erreur avec findings", () => {
    const card = { id: "rev", data: { ...reviewer("rev").data, exitedAt: spawnedAt + 500 } };

    expect(reviewerStatus(card, {}, true)).toBe("finished");
  });

  it("ignore une fin antérieure à spawnedAt, celle d'un lancement précédent", () => {
    const card = { id: "rev", data: { ...reviewer("rev").data, exitedAt: spawnedAt - 1 } };

    expect(reviewerStatus(card, {}, false)).toBe("running");
  });
});
