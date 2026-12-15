import { describe, expect, it } from "vitest";
import type { BoardNode } from "../types";
import { liensOrchestrateurs } from "./orchestratorLinks";

function noeud(partial: Record<string, unknown> & { id: string; type: "agent" | "group" }): BoardNode {
  const { id, type, position, parentId, ...data } = partial;
  return {
    id,
    type,
    position: (position as { x: number; y: number } | undefined) ?? { x: 0, y: 0 },
    parentId,
    data: { title: id, status: "idle", ...data },
  } as unknown as BoardNode;
}

const orchestrateur = noeud({
  id: "orch",
  type: "agent",
  position: { x: 500, y: 0 },
  orchestrator: { reviewId: "r1" },
});
const groupeReview = noeud({ id: "g-review", type: "group", position: { x: 0, y: 0 }, reviewId: "r1" });
const recrueReview = noeud({ id: "julie", type: "agent", parentId: "g-review", reviewId: "r1" });
const groupeDev = noeud({ id: "g-dev", type: "group", position: { x: 1000, y: 0 } });
const dev = noeud({ id: "marc", type: "agent", parentId: "g-dev", correction: { reviewId: "r1" } });

describe("liensOrchestrateurs", () => {
  it("n'expose aucun lien sans orchestrateur", () => {
    expect(liensOrchestrateurs([groupeReview, recrueReview])).toEqual([]);
  });

  it("relie l'orchestrateur à chaque groupe d'équipe, du côté qui fait face au groupe", () => {
    const liens = liensOrchestrateurs([orchestrateur, groupeReview, recrueReview, groupeDev, dev]);
    expect(liens.map((l) => [l.target, l.sourceHandle, l.targetHandle])).toEqual([
      ["g-review", "gauche", "droite"],
      ["g-dev", "droite", "gauche"],
    ]);
    expect(liens.every((l) => l.source === "orch")).toBe(true);
  });

  it("n'ajoute pas de lien pour une recrue sans groupe", () => {
    const sansGroupe = noeud({ id: "paul", type: "agent", reviewId: "r1" });
    expect(liensOrchestrateurs([orchestrateur, sansGroupe])).toEqual([]);
  });

  it("anime le lien quand une recrue du groupe est en mission", () => {
    const enMission = { ...recrueReview, data: { ...recrueReview.data, assignment: "en mission" } } as BoardNode;
    const [lien] = liensOrchestrateurs([orchestrateur, groupeReview, enMission]);
    expect(lien.animated).toBe(true);
  });
});
