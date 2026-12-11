import { describe, expect, it } from "vitest";
import type { CardData } from "./types";
import type { EquipeCarte } from "./reviews/reviewDispatch";
import { deriveEquipePR } from "./reviews/reviewDispatch";
import { groupesPieuvre } from "./groups/groupOps";
import { disposerPieuvre } from "./PieuvreView";

const REVIEW = "r1";

function carte(id: string, data: Partial<CardData>): EquipeCarte {
  return { id, data: { title: id, status: "idle", collapsed: false, ...data } as CardData };
}

const orchestrateur = carte("orch", { orchestrator: { reviewId: REVIEW, reviewFolder: "", assignedAt: 0 } });

function disposer(cartes: EquipeCarte[]) {
  const equipe = deriveEquipePR(cartes, REVIEW);
  return disposerPieuvre(equipe.orchestrateur, groupesPieuvre(equipe.recrues));
}

describe("disposerPieuvre", () => {
  it("un orchestrateur seul donne un nœud central et aucune arête", () => {
    const { nodes, edges } = disposer([orchestrateur]);
    expect(nodes.map((n) => n.id)).toEqual(["pieuvre-orchestrateur"]);
    expect(edges).toEqual([]);
  });

  it("aucun orchestrateur donne une disposition vide", () => {
    const { nodes, edges } = disposer([carte("dev1", { reviewId: REVIEW, role: "dev" })]);
    expect(nodes).toEqual([]);
    expect(edges).toEqual([]);
  });

  it("groupe les recrues par rôle présent, dans l'ordre PIEUVRE_ROLES, sans groupe vide", () => {
    const { nodes, edges } = disposer([
      orchestrateur,
      carte("dev1", { reviewId: REVIEW, role: "dev" }),
      carte("dev2", { reviewId: REVIEW, role: "dev" }),
      carte("rev1", {
        reviewId: REVIEW,
        reviewer: "p-rev1",
        personId: "p-rev1",
        displayName: "Rev 1",
        assignment: "en mission",
      }),
    ]);
    const roles = nodes.map((n) => n.id).filter((id) => id.startsWith("pieuvre-role-"));
    expect(roles).toEqual(["pieuvre-role-reviewer", "pieuvre-role-dev"]);
    expect(edges.map((e) => e.target)).toEqual(["pieuvre-recrue-rev1", "pieuvre-recrue-dev1", "pieuvre-recrue-dev2"]);
  });

  it("place un reviewer ajouté par add_reviewer dans le groupe reviewer, relié à l'orchestrateur", () => {
    const { nodes, edges } = disposer([
      orchestrateur,
      carte("rev1", {
        reviewId: REVIEW,
        reviewer: "p-rev1",
        personId: "p-rev1",
        displayName: "Rev 1",
        assignment: "en mission",
      }),
    ]);
    expect(nodes.map((n) => n.id)).toContain("pieuvre-role-reviewer");
    expect(nodes.find((n) => n.id === "pieuvre-recrue-rev1")?.data.label).toBe("Rev 1");
    expect(edges).toEqual([expect.objectContaining({ source: "pieuvre-orchestrateur", target: "pieuvre-recrue-rev1" })]);
  });

  it("anime le lien vers une recrue en mission et seulement celui-là", () => {
    const { edges } = disposer([
      orchestrateur,
      carte("rev1", { reviewId: REVIEW, reviewer: "p-rev1", personId: "p-rev1", assignment: "en mission" }),
      carte("rev2", { reviewId: REVIEW, reviewer: "p-rev2", personId: "p-rev2", assignment: "libre" }),
    ]);
    expect(edges.find((e) => e.target === "pieuvre-recrue-rev1")?.animated).toBe(true);
    expect(edges.find((e) => e.target === "pieuvre-recrue-rev2")?.animated).toBe(false);
  });

  it("place une recrue de correction.role testeur dans le groupe testeur", () => {
    const { nodes } = disposer([
      orchestrateur,
      carte("t1", { reviewId: REVIEW, role: "dev", correction: { reviewId: REVIEW, role: "testeur" } }),
    ]);
    const ids = nodes.map((n) => n.id);
    expect(ids).toContain("pieuvre-role-testeur");
    expect(ids).not.toContain("pieuvre-role-dev");
    expect(ids).toContain("pieuvre-recrue-t1");
  });
});
