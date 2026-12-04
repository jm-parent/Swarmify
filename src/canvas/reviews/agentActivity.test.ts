import { describe, expect, it } from "vitest";
import type { CardSignal } from "../boardStore";
import type { BoardNode, CardData, ReviewData } from "../types";
import { reviewActivities, toolVerb } from "./agentActivity";

function node(id: string, data: Partial<CardData>): BoardNode {
  return { id, type: "agent", position: { x: 0, y: 0 }, data: data as CardData } as unknown as BoardNode;
}

const review = { reviewId: "r1", failedReviewers: [] } as unknown as Pick<ReviewData, "reviewId" | "failedReviewers">;
const orchestrator = node("orch", { orchestrator: { reviewId: "r1" } as CardData["orchestrator"] });
const tests = node("tests", { reviewId: "r1", reviewer: "tests", spawnedAt: 100 });
const security = node("security", { reviewId: "r1", reviewer: "security", spawnedAt: 100 });

describe("toolVerb", () => {
  it("ramène les noms d'outils Copilot et Claude à une action", () => {
    expect(toolVerb("view")).toBe("lit");
    expect(toolVerb("Grep")).toBe("lit");
    expect(toolVerb("apply_patch")).toBe("écrit");
    expect(toolVerb("Write")).toBe("écrit");
    expect(toolVerb("bash")).toBe("exécute");
    expect(toolVerb(null)).toBe("réfléchit");
  });
});

describe("reviewActivities", () => {
  it("affiche l'action en cours de l'orchestrateur et attend les reviewers pendant qu'ils tournent", () => {
    const signals: Record<string, CardSignal> = {
      orch: { state: "idle", at: 200 },
      tests: { state: "running", at: 150, tool: "view" },
    };
    const activities = reviewActivities(review, [orchestrator, tests, security], signals);
    expect(activities.find((a) => a.id === "orch")?.label).toBe("attend les reviewers");
    expect(activities.find((a) => a.id === "tests")?.label).toBe("lit");
    expect(activities.find((a) => a.id === "security")?.label).toBe("démarrage…");
  });

  it("marque ✅ un reviewer terminé et ⚠ un reviewer en erreur", () => {
    const signals: Record<string, CardSignal> = {
      orch: { state: "running", at: 300, tool: "edit" },
      tests: { state: "idle", at: 200 },
      security: { state: "idle", at: 210 },
    };
    const failing = { ...review, failedReviewers: [{ name: "security", reason: "findings absents" }] } as typeof review;
    const activities = reviewActivities(failing, [orchestrator, tests, security], signals);
    expect(activities.find((a) => a.id === "orch")?.label).toBe("écrit");
    expect(activities.find((a) => a.id === "tests")).toMatchObject({ label: "terminé ✅", tone: "done" });
    expect(activities.find((a) => a.id === "security")).toMatchObject({ label: "erreur ⚠", tone: "error" });
  });
});
