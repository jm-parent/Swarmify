import { describe, expect, it } from "vitest";
import type { CardData } from "./types";
import type { EquipeCarte } from "./reviews/reviewDispatch";
import { deriveEquipePR } from "./reviews/reviewDispatch";
import { groupesPieuvre, type PieuvreMember } from "./groups/groupOps";
import { cleAlerte, type Alerte, type CorrectionRecord } from "./reviews/correction/types";
import { disposerPieuvre, reviewIdsOrchestrateurs, statutRecrue } from "./PieuvreView";

const REVIEW = "r1";

function carte(id: string, data: Partial<CardData>): EquipeCarte {
  return { id, data: { title: id, status: "idle", collapsed: false, ...data } as CardData };
}

const orchestrateur = carte("orch", { orchestrator: { reviewId: REVIEW, reviewFolder: "", assignedAt: 0 } });

function disposer(cartes: EquipeCarte[], correction?: CorrectionRecord, enAttente?: ReadonlySet<string>) {
  const equipe = deriveEquipePR(cartes, REVIEW);
  return disposerPieuvre(equipe.orchestrateur, groupesPieuvre(equipe.recrues), correction, enAttente);
}

function membre(data: Partial<CardData>): PieuvreMember {
  return { id: "dev1", data: { title: "dev1", status: "idle", collapsed: false, personId: "p-dev1", ...data } as CardData };
}

function correction(alertes: Partial<Alerte>[], alertesAcquittees: string[] = []): CorrectionRecord {
  return { reviewId: REVIEW, alertes, alertesAcquittees } as CorrectionRecord;
}

describe("reviewIdsOrchestrateurs", () => {
  it("liste une fois chaque PR qui a un orchestrateur, en ignorant les cartes sans orchestrateur", () => {
    const autre = carte("orch2", { orchestrator: { reviewId: "r2", reviewFolder: "", assignedAt: 0 } });
    const doublon = carte("orch3", { orchestrator: { reviewId: REVIEW, reviewFolder: "", assignedAt: 0 } });
    const dev = carte("dev1", { reviewId: "r3", role: "dev" });
    expect(reviewIdsOrchestrateurs([orchestrateur, dev, autre, doublon])).toEqual([REVIEW, "r2"]);
  });

  it("donne une liste vide sans orchestrateur", () => {
    expect(reviewIdsOrchestrateurs([carte("dev1", { reviewId: REVIEW, role: "dev" })])).toEqual([]);
  });
});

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
    expect(nodes.find((n) => n.id === "pieuvre-recrue-rev1")?.data.nom).toBe("Rev 1");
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

  it("relie l'architecte de correction à l'orchestrateur, même seul", () => {
    const { nodes, edges } = disposer([
      orchestrateur,
      carte("arch1", { reviewId: REVIEW, role: "dev", correction: { reviewId: REVIEW, role: "architecte" } }),
    ]);
    expect(nodes.map((n) => n.id)).toContain("pieuvre-role-architecte");
    expect(edges).toEqual([expect.objectContaining({ source: "pieuvre-orchestrateur", target: "pieuvre-recrue-arch1" })]);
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

  it("donne à chaque nœud recrue son statut et sa ligne d'état", () => {
    const { nodes } = disposer(
      [
        orchestrateur,
        carte("dev1", { reviewId: REVIEW, role: "dev", personId: "p-dev1", statusLine: "Lance les tests" }),
      ],
      correction([{ kind: "blocage", agent: "p-dev1", message: "bloqué" } as Alerte]),
    );
    expect(nodes.find((n) => n.id === "pieuvre-recrue-dev1")?.data).toEqual({
      nom: "dev1",
      statut: "bloquée",
      ligne: "Lance les tests",
    });
  });
  it("ne montre pas la ligne d'état d'une recrue libre", () => {
    const { nodes } = disposer([
      orchestrateur,
      carte("dev2", { reviewId: REVIEW, role: "dev", personId: "p-dev2", assignment: "libre", statusLine: "Ancienne ligne" }),
    ]);
    expect(nodes.find((n) => n.id === "pieuvre-recrue-dev2")?.data).toEqual({
      nom: "dev2",
      statut: "libre",
      ligne: "",
    });
  });
});

describe("statutRecrue", () => {
  const alerte = (data: Partial<Alerte>) => ({ kind: "blocage", agent: "p-dev1", message: "m", ...data }) as Alerte;

  it("un blocage ouvert prime sur une décision en attente", () => {
    const c = correction([
      { kind: "decision", agent: "p-dev1", message: "q" },
      alerte({ kind: "blocage" }),
    ]);
    expect(statutRecrue(membre({}), c, new Set(["dev1"]))).toBe("bloquée");
  });

  it("une décision non répondue ou une carte listée en attente donne en attente", () => {
    const c = correction([{ kind: "decision", agent: "p-dev1", message: "q" }]);
    expect(statutRecrue(membre({ assignment: "en mission" }), c, new Set())).toBe("en attente");
    expect(statutRecrue(membre({}), undefined, new Set(["dev1"]))).toBe("en attente");
  });

  it("ignore un blocage acquitté, un blocage d'un autre agent, une décision répondue et un blocage sans agent", () => {
    const acquitte = alerte({ occurrence: "3" });
    const c = correction(
      [
        acquitte,
        alerte({ agent: "p-autre" }),
        { kind: "decision", agent: "p-dev1", message: "q", reponse: "oui" },
        { kind: "blocage", message: "sans agent" },
      ],
      [cleAlerte(acquitte, REVIEW)],
    );
    expect(statutRecrue(membre({ assignment: "en mission" }), c, new Set())).toBe("en mission");
    expect(statutRecrue(membre({}), c, new Set())).toBe("libre");
  });

  it("une recrue sans personId ne reçoit aucune alerte", () => {
    const c = correction([{ kind: "blocage", message: "sans agent" }]);
    expect(statutRecrue(membre({ personId: undefined }), c, new Set())).toBe("libre");
  });
});
