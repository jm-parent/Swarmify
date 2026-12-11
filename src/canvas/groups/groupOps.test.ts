import { describe, expect, it } from "vitest";
import type { BoardNode } from "../types";
import {
  absolutePosition,
  addAgentToGroup,
  arrangeGroup,
  countMembers,
  createGroup,
  deleteGroup,
  dropPreview,
  fitGroup,
  GroupError,
  groupOf,
  groupesPieuvre,
  type PieuvreMember,
  removeAgentFromGroup,
  renameGroup,
  settleMembership,
  listGroups,
  resizeGroup,
  teamTypeOf,
} from "./groupOps";

const terminal = { shell: "powershell", preset: "copilot", cwd: "", sessionId: "s" } as const;

function agent(
  id: string,
  position = { x: 0, y: 0 },
  status: BoardNode["data"]["status"] = "idle",
  parentId?: string,
): BoardNode {
  return {
    id,
    type: "agent",
    position,
    width: 560,
    height: 380,
    ...(parentId ? { parentId } : {}),
    data: { title: id, status, terminal: { ...terminal } },
  } as BoardNode;
}

function group(id: string, position: { x: number; y: number }, width = 600, height = 440): BoardNode {
  return {
    id,
    type: "group",
    position,
    width,
    height,
    data: { title: id, status: "idle", group: { role: "general", minSize: { width: 600, height: 440 } } },
  } as BoardNode;
}

function note(id: string): BoardNode {
  return {
    id,
    type: "note",
    position: { x: 0, y: 0 },
    width: 280,
    height: 200,
    data: { title: "Note", status: "idle", body: "" },
  } as BoardNode;
}

function reportCard(id: string, groupId: string): BoardNode {
  return {
    id,
    type: "pr-report",
    position: { x: 0, y: 0 },
    width: 360,
    height: 320,
    data: {
      title: "Rapport de revue",
      status: "idle",
      collapsed: false,
      review: {
        reviewId: id,
        groupId,
        prRef: { owner: "o", repo: "r", number: 1 },
        state: "done",
        failedReviewers: [],
        dismissed: false,
        report: { kind: "missing", expectedPath: "x" },
      },
    },
  } as BoardNode;
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    return err instanceof GroupError ? err.code : undefined;
  }
  return undefined;
}

describe("groupOps", () => {
  it("place le groupe créé en tête du tableau, avec les valeurs par défaut", () => {
    const { nodes, id } = createGroup([agent("a1")]);
    expect(nodes[0].id).toBe(id);
    expect(nodes[0].data.title).toBe("Nouveau groupe");
    expect(nodes[0].data.group).toEqual({ role: "general", teamType: "standard", minSize: { width: 600, height: 440 } });
  });

  it("crée une équipe Review et la traite comme standard par défaut", () => {
    const review = createGroup([], { role: "reviewers", teamType: "review" });
    expect(teamTypeOf(review.nodes[0])).toBe("review");
    expect(teamTypeOf(createGroup([]).nodes[0])).toBe("standard");
  });

  it("traite un board ancien sans teamType comme standard", () => {
    expect(teamTypeOf(group("g1", { x: 0, y: 0 }))).toBe("standard");
  });

  it("conserve le teamType lors d'un redimensionnement", () => {
    const { nodes, id } = createGroup([], { teamType: "review" });
    const resized = resizeGroup(nodes, id, { width: 700, height: 500 });
    expect(resized[0].data.group?.teamType).toBe("review");
  });

  it("refuse un renommage vide sans modifier le tableau", () => {
    const nodes = [group("g1", { x: 0, y: 0 })];
    expect(codeOf(() => renameGroup(nodes, "g1", "   "))).toBe("EMPTY_NAME");
    expect(nodes[0].data.title).toBe("g1");
  });

  it("refuse d'ajouter une note à un groupe", () => {
    const nodes = [group("g1", { x: 0, y: 0 }), note("n1")];
    expect(codeOf(() => addAgentToGroup(nodes, "n1", "g1"))).toBe("NOT_AN_AGENT");
    expect(nodes[1].parentId).toBeUndefined();
  });

  it("fait passer un agent d'un groupe à un autre", () => {
    const nodes = [
      group("gA", { x: 0, y: 0 }),
      group("gB", { x: 1000, y: 0 }),
      agent("a1", { x: 100, y: 100 }, "idle", "gA"),
    ];
    const moved = addAgentToGroup(nodes, "a1", "gB");
    expect(groupOf(moved, "a1")?.id).toBe("gB");
    expect(countMembers(moved, "gA").total).toBe(0);
    expect(countMembers(moved, "gB").total).toBe(1);
  });

  it("libère les membres d'un groupe supprimé à leur position absolue", () => {
    const nodes = [group("gA", { x: 500, y: 300 }), agent("a1", { x: 100, y: 100 }, "idle", "gA")];
    const after = deleteGroup(nodes, "gA");
    const freed = after.find((n) => n.id === "a1");
    expect(after.some((n) => n.id === "gA")).toBe(false);
    expect(freed?.parentId).toBeUndefined();
    expect(freed?.position).toEqual({ x: 600, y: 400 });
  });

  it("supprime les membres d'un groupe supprimé avec ses agents", () => {
    const nodes = [
      group("gA", { x: 500, y: 300 }),
      agent("a1", { x: 100, y: 100 }, "idle", "gA"),
      agent("a2", { x: 200, y: 100 }, "idle"),
    ];
    const after = deleteGroup(nodes, "gA", true);
    expect(after.map((n) => n.id)).toEqual(["a2"]);
  });

  it("compte les membres et les membres actifs", () => {
    const members = Array.from({ length: 7 }, (_, i) =>
      agent(`a${i}`, { x: 10 * i, y: 0 }, i < 3 ? "running" : "idle", "gA"),
    );
    const nodes = [group("gA", { x: 0, y: 0 }), ...members];
    expect(countMembers(nodes, "gA")).toEqual({ total: 7, active: 3 });
  });

  it("choisit le plus petit cadre quand deux cadres se recouvrent", () => {
    const nodes = [
      group("gBig", { x: 0, y: 0 }, 1000, 800),
      group("gSmall", { x: 200, y: 200 }, 400, 300),
      agent("a1", { x: 300, y: 300 }),
    ];
    const settled = settleMembership(nodes, ["a1"]);
    expect(groupOf(settled, "a1")?.id).toBe("gSmall");
  });

  it("retire un agent dont le centre est hors de tout cadre", () => {
    const nodes = [group("gA", { x: 0, y: 0 }), agent("a1", { x: 2000, y: 2000 }, "idle", "gA")];
    const settled = settleMembership(nodes, ["a1"]);
    expect(settled.find((n) => n.id === "a1")?.parentId).toBeUndefined();
    expect(countMembers(settled, "gA").total).toBe(0);
  });

  it("ne fait pas entrer une note déposée dans un cadre", () => {
    const nodes = [group("gA", { x: 0, y: 0 }), note("n1")];
    const settled = settleMembership(nodes, ["n1"]);
    expect(settled.find((n) => n.id === "n1")?.parentId).toBeUndefined();
    expect(listGroups(settled)).toHaveLength(1);
  });

  it("ne rattache pas un agent hors groupe recouvert par un cadre qui grandit", () => {
    const nodes = [
      group("gA", { x: 0, y: 0 }),
      agent("a1", { x: 100, y: 100 }, "idle", "gA"),
      agent("a2", { x: 100, y: 300 }),
      agent("f1", { x: 650, y: 100 }),
    ];
    const grown = addAgentToGroup(nodes, "a2", "gA");
    expect(grown.find((n) => n.id === "f1")?.parentId).toBeUndefined();
  });

  it("agrandit le cadre pour englober un membre ajouté, avec la marge", () => {
    const nodes = [
      group("gA", { x: 0, y: 0 }),
      agent("a1", { x: 100, y: 100 }, "idle", "gA"),
      agent("a2", { x: 900, y: 100 }),
    ];
    const grown = addAgentToGroup(nodes, "a2", "gA").find((n) => n.id === "gA");
    expect(grown?.width).toBe(1408);
    expect(grown?.position.x).toBe(76);
  });

  it("réduit le cadre au retrait d'un membre sans descendre sous la taille minimale", () => {
    const nodes = [
      group("gA", { x: 0, y: 0 }),
      agent("a1", { x: 100, y: 100 }, "idle", "gA"),
      agent("a2", { x: 900, y: 100 }, "idle", "gA"),
    ];
    const shrunk = removeAgentFromGroup(nodes, "a2").find((n) => n.id === "gA");
    expect(shrunk?.width).toBe(608);
    expect(shrunk?.height).toBe(440);
  });

  it("garde une taille choisie à la main comme minimum après le départ d'un membre", () => {
    const nodes = [
      group("gA", { x: 0, y: 0 }),
      agent("a1", { x: 100, y: 100 }, "idle", "gA"),
      agent("a2", { x: 900, y: 100 }),
    ];
    const resized = resizeGroup(nodes, "gA", { width: 900, height: 700 });
    const withSecond = addAgentToGroup(resized, "a2", "gA");
    const shrunk = removeAgentFromGroup(withSecond, "a2").find((n) => n.id === "gA");
    expect(shrunk?.data.group?.minSize).toEqual({ width: 900, height: 700 });
    expect(shrunk?.width).toBe(900);
    expect(shrunk?.height).toBe(700);
  });

  it("borne le redimensionnement à la boîte des membres", () => {
    const nodes = [group("gA", { x: 0, y: 0 }), agent("a1", { x: 100, y: 100 }, "idle", "gA")];
    const bounded = resizeGroup(nodes, "gA", { width: 100, height: 100 }).find((n) => n.id === "gA");
    expect(bounded?.width).toBe(608);
    expect(bounded?.height).toBe(440);
  });

  it("déplace le cadre quand un membre déborde en haut et à gauche, sans bouger le membre", () => {
    const nodes = [
      group("gA", { x: 500, y: 500 }),
      agent("a1", { x: -100, y: -100 }, "idle", "gA"),
      agent("a2", { x: 2000, y: 2000 }),
    ];
    const fitted = addAgentToGroup(nodes, "a2", "gA");
    const frame = fitted.find((n) => n.id === "gA");
    const member = fitted.find((n) => n.id === "a1");
    expect(frame?.position).toEqual({ x: 376, y: 376 });
    expect(frame!.position.x + member!.position.x).toBe(400);
    expect(frame!.position.y + member!.position.y).toBe(400);
  });

  it("un redimensionnement sans changement ne fixe pas la taille minimale", () => {
    const fitted = fitGroup([group("gA", { x: 0, y: 0 }), agent("a1", { x: 100, y: 100 }, "idle", "gA")], "gA");
    const current = fitted.find((n) => n.id === "gA");
    const unchanged = resizeGroup(fitted, "gA", { width: current!.width!, height: current!.height! });
    expect(unchanged.find((n) => n.id === "gA")?.data.group?.minSize).toEqual({ width: 600, height: 440 });
  });

  it("transférer un agent recalcule aussi l'ancien cadre", () => {
    const nodes = [
      group("gA", { x: 0, y: 0 }),
      group("gB", { x: 2000, y: 0 }),
      agent("a1", { x: 100, y: 100 }, "idle", "gA"),
      agent("a2", { x: 900, y: 100 }),
    ];
    const withTwo = addAgentToGroup(nodes, "a2", "gA");
    const moved = addAgentToGroup(withTwo, "a2", "gB");
    expect(moved.find((n) => n.id === "gA")?.width).toBe(608);
  });

  it("retire un agent avec removeAgentFromGroup et garde sa position absolue", () => {
    const nodes = [group("gA", { x: 500, y: 300 }), agent("a1", { x: 100, y: 100 }, "idle", "gA")];
    const freed = removeAgentFromGroup(nodes, "a1").find((n) => n.id === "a1");
    expect(freed?.parentId).toBeUndefined();
    expect(freed?.position).toEqual({ x: 600, y: 400 });
  });

  it("range les agents d'un groupe en grille sans toucher aux autres nœuds", () => {
    const nodes = [
      group("gA", { x: 500, y: 300 }),
      agent("a1", { x: 10, y: 10 }, "idle", "gA"),
      agent("a2", { x: 50, y: 50 }, "idle", "gA"),
      agent("a3", { x: 90, y: 20 }, "idle", "gA"),
      agent("free", { x: 0, y: 0 }),
    ];
    const arranged = arrangeGroup(nodes, "gA");
    const boxes = arranged
      .filter((n) => n.parentId === "gA")
      .map((m) => ({ ...absolutePosition(arranged, m), w: m.width ?? 0, h: m.height ?? 0 }));
    expect(boxes).toHaveLength(3);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const disjoint = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(disjoint).toBe(true);
      }
    }
    expect(arranged.find((n) => n.id === "free")).toEqual(nodes.find((n) => n.id === "free"));
  });

  it("range cinq agents d'un groupe en grille de ceil(√n) colonnes, 3 × 2", () => {
    const nodes = [
      group("gA", { x: 500, y: 300 }),
      ...[1, 2, 3, 4, 5].map((i) => agent(`a${i}`, { x: i * 10, y: 0 }, "idle", "gA")),
    ];
    const members = arrangeGroup(nodes, "gA").filter((n) => n.parentId === "gA");
    expect(new Set(members.map((m) => m.position.x)).size).toBe(3);
    expect(new Set(members.map((m) => m.position.y)).size).toBe(2);
  });

  it("prévisualise l'emplacement d'un agent qui entre dans un groupe, et rien pour un membre déjà présent", () => {
    const entering = [group("gA", { x: 500, y: 300 }), agent("a1", { x: 600, y: 350 })];
    expect(dropPreview(entering, "a1")).toEqual({
      groupId: "gA",
      rect: { x: 24, y: 24, width: 560, height: 380 },
    });
    const member = [group("gA", { x: 500, y: 300 }), agent("a1", { x: 100, y: 100 }, "idle", "gA")];
    expect(dropPreview(member, "a1")).toBeNull();
  });

  it("supprimer le groupe retire ses cartes de rapport et garde les autres", () => {
    const nodes = [
      group("gA", { x: 0, y: 0 }),
      group("gB", { x: 1000, y: 0 }),
      reportCard("r1", "gA"),
      reportCard("r2", "gA"),
      reportCard("r3", "gB"),
    ];
    const after = deleteGroup(nodes, "gA");
    expect(after.map((n) => n.id)).toEqual(["gB", "r3"]);
    expect(after.find((n) => n.id === "r3")?.data.review?.dismissed).toBe(false);
    expect(nodes.find((n) => n.id === "r1")?.data.review?.dismissed).toBe(false);
  });
});

describe("groupesPieuvre", () => {
  const recrue = (id: string, role?: BoardNode["data"]["role"]): PieuvreMember => ({
    id,
    data: { title: id, status: "idle", collapsed: false, role },
  });

  it("produit un groupe par rôle présent, dans l'ordre reviewer, dev, testeur, sans groupe vide", () => {
    const groupes = groupesPieuvre([recrue("d1", "dev"), recrue("r1", "reviewer"), recrue("t1", "testeur")]);
    expect(groupes.map((g) => g.role)).toEqual(["reviewer", "dev", "testeur"]);
    expect(groupes.every((g) => g.membres.length > 0)).toBe(true);
  });

  it("sans recrue, ne produit aucun groupe (un orchestrateur seul)", () => {
    expect(groupesPieuvre([])).toEqual([]);
  });

  it("ignore un membre au rôle inconnu ou absent, sans créer de groupe", () => {
    expect(groupesPieuvre([recrue("o1", "orchestrateur"), recrue("n1")])).toEqual([]);
  });

  it("range deux dev dans un seul groupe, dans l'ordre d'entrée", () => {
    const groupes = groupesPieuvre([recrue("d1", "dev"), recrue("r1", "reviewer"), recrue("d2", "dev")]);
    expect(groupes.find((g) => g.role === "dev")?.membres.map((m) => m.id)).toEqual(["d1", "d2"]);
  });

  it("place un reviewer ajouté par add_reviewer (reviewer renseigné, sans role ni correction) dans le groupe reviewer", () => {
    const reviewer: PieuvreMember = {
      id: "rev1",
      data: {
        title: "rev1",
        status: "idle",
        collapsed: false,
        reviewId: "r1",
        reviewer: "p-rev1",
        personId: "p-rev1",
        displayName: "Rev 1",
        assignment: "en mission",
      },
    };
    const groupes = groupesPieuvre([reviewer]);
    expect(groupes.map((g) => g.role)).toEqual(["reviewer"]);
    expect(groupes[0].membres.map((m) => m.id)).toEqual(["rev1"]);
  });

  it("place une recrue de correction architecte dans le groupe architecte", () => {
    const groupes = groupesPieuvre([
      { id: "a1", data: { title: "a1", status: "idle", collapsed: false, correction: { reviewId: "r1", role: "architecte" } } },
    ]);
    expect(groupes.map((g) => g.role)).toEqual(["architecte"]);
  });

  it("range un orchestrateur de correction dans le groupe autre", () => {
    const groupes = groupesPieuvre([
      { id: "o1", data: { title: "o1", status: "idle", collapsed: false, correction: { reviewId: "r1", role: "orchestrateur" } } },
    ]);
    expect(groupes.map((g) => g.role)).toEqual(["autre"]);
  });
});
