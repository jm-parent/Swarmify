import { describe, expect, it } from "vitest";
import type { CardSignal } from "../boardStore";
import type { BoardNode, CardStatus, CardType } from "../types";
import {
  type AgentFilter,
  agentFilterCounts,
  agentRows,
  agentSections,
  filterAgentSections,
  initialsOf,
} from "./agentsPanelModel";

function agent(id: string, title: string, status: CardStatus, parentId?: string): BoardNode {
  return {
    id,
    type: "agent",
    position: { x: 0, y: 0 },
    parentId,
    data: {
      title,
      status,
      collapsed: false,
      terminal: { shell: "powershell", preset: "claude", cwd: "", sessionId: `session-${id}` },
    },
  };
}

function group(id: string, title: string): BoardNode {
  return { id, type: "group", position: { x: 0, y: 0 }, data: { title, status: "idle", collapsed: false } };
}

function other(id: string, type: CardType): BoardNode {
  return { id, type, position: { x: 0, y: 0 }, data: { title: id, status: "idle", collapsed: false, body: "" } };
}

const at = 1_733_059_200_000;
const waiting: CardSignal = { state: "waiting", at };

describe("initialsOf", () => {
  it.each([
    ["Jean-Marie Parent", "JP"],
    ["Jean Marie Dupont", "JM"],
    ["alice", "AL"],
    ["élodie martin", "ÉM"],
    ["  ", "?"],
    ["", "?"],
  ])("calcule les initiales de « %s » en « %s »", (name, expected) => {
    expect(initialsOf(name)).toBe(expected);
  });
});

describe("agentRows", () => {
  it("trie en attente, actif, erreur, inactif, puis nom sans tenir compte de la casse", () => {
    const cards = [
      agent("idle", "zoé", "idle"),
      agent("err", "Alpha", "error"),
      agent("run-b", "bravo", "running"),
      agent("run-c", "Charlie", "running"),
      agent("wait", "delta", "running"),
    ];

    const rows = agentRows(cards, { wait: waiting }, true);

    expect(rows.map((row) => row.cardId)).toEqual(["wait", "run-b", "run-c", "err", "idle"]);
  });

  it("copie le rôle et l'affectation de la carte, et les laisse absents quand la carte n'en a pas", () => {
    const staffed: BoardNode = {
      ...agent("p1", "Léo", "idle"),
      data: { ...agent("p1", "Léo", "idle").data, role: "reviewer", assignment: "en mission" },
    };
    const rows = agentRows([staffed, agent("p2", "Zoé", "idle")], {}, true);

    expect(rows.find((row) => row.cardId === "p1")).toMatchObject({ role: "reviewer", assignment: "en mission" });
    const bare = rows.find((row) => row.cardId === "p2");
    expect(bare?.role).toBeUndefined();
    expect(bare?.assignment).toBeUndefined();
  });
});

describe("agentSections", () => {
  it("regroupe par groupe dans l'ordre du canevas, « Sans groupe » en dernier", () => {
    const cards = [
      group("g1", "Backend"),
      group("g2", "Frontend"),
      agent("f1", "Front", "waiting", "g2"),
      agent("b1", "Back idle", "idle", "g1"),
      agent("b2", "Back attente", "waiting", "g1"),
      agent("loose", "Libre", "running"),
    ];

    const sections = agentSections(agentRows(cards, {}, true));

    expect(sections.map((section) => [section.key, section.title])).toEqual([
      ["g1", "Backend"],
      ["g2", "Frontend"],
      ["none", "Sans groupe"],
    ]);
    expect(sections.map((section) => section.rows.map((row) => row.cardId))).toEqual([
      ["b2", "b1"],
      ["f1"],
      ["loose"],
    ]);
  });

  it("range un agent dont le groupe n'existe pas dans « Sans groupe »", () => {
    const cards = [
      group("g1", "Backend"),
      other("note", "note"),
      agent("ghost", "Fantôme", "idle", "supprimé"),
      agent("on-note", "Sur note", "idle", "note"),
    ];

    const sections = agentSections(agentRows(cards, {}, true));

    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatchObject({ key: "none", title: "Sans groupe" });
    expect(sections[0].rows.map((row) => row.cardId)).toEqual(["ghost", "on-note"]);
  });

  it("met waiting à zéro dans les compteurs quand les hooks sont désactivés", () => {
    const cards = [
      group("g1", "Backend"),
      agent("a", "A", "running", "g1"),
      agent("b", "B", "waiting", "g1"),
      agent("c", "C", "running", "g1"),
    ];
    const signals: Record<string, CardSignal> = { a: waiting, c: { state: "running", at } };

    const disabled = agentSections(agentRows(cards, signals, false));
    expect(disabled[0].counts).toEqual({ total: 3, active: 2, waiting: 0 });

    const enabled = agentSections(agentRows(cards, signals, true));
    expect(enabled[0].counts).toEqual({ total: 3, active: 1, waiting: 2 });
  });
});

describe("filtres des agents", () => {
  const cards = [
    group("g1", "Backend"),
    group("g2", "Frontend"),
    agent("b-run", "Back actif", "running", "g1"),
    agent("b-wait", "Back attente", "running", "g1"),
    agent("b-idle", "Back inactif", "idle", "g1"),
    agent("f-run", "Front actif", "running", "g2"),
    agent("f-err", "Front erreur", "error", "g2"),
    agent("loose-run", "Libre actif", "running"),
    agent("loose-idle", "Libre inactif", "idle"),
  ];
  const signals: Record<string, CardSignal> = { "b-wait": waiting };
  const sections = agentSections(agentRows(cards, signals, true));
  const shape = (filtered: ReturnType<typeof filterAgentSections>) =>
    filtered.map((section) => [section.title, section.rows.map((row) => row.cardId)]);

  it("compte les lignes de chaque filtre avant filtrage, l'erreur ne compte dans aucun filtre", () => {
    expect(agentFilterCounts(agentRows(cards, signals, true))).toEqual({ all: 7, active: 3, waiting: 1 });
    expect(agentFilterCounts(agentRows([agent("e", "Erreur", "error")], {}, true))).toEqual({
      all: 1,
      active: 0,
      waiting: 0,
    });
  });

  it("filtre all garde toutes les sections et toutes les lignes", () => {
    expect(shape(filterAgentSections(sections, "all"))).toEqual(shape(sections));
  });

  it("filtre active ne garde que les agents actifs, et masque les sections vides", () => {
    expect(shape(filterAgentSections(sections, "active"))).toEqual([
      ["Backend", ["b-run"]],
      ["Frontend", ["f-run"]],
      ["Sans groupe", ["loose-run"]],
    ]);
  });

  it("filtre waiting ne garde que les agents en attente, et masque les autres sections", () => {
    expect(shape(filterAgentSections(sections, "waiting"))).toEqual([["Backend", ["b-wait"]]]);
  });

  it("masque l'agent en erreur sous active et waiting, et le garde sous all", () => {
    const rowIds = (filter: AgentFilter) =>
      filterAgentSections(sections, filter).flatMap((section) => section.rows.map((row) => row.cardId));

    expect(rowIds("all")).toContain("f-err");
    expect(rowIds("active")).not.toContain("f-err");
    expect(rowIds("waiting")).not.toContain("f-err");
  });

  it("recalcule les compteurs de section sur les lignes affichées (SC-004)", () => {
    const [backend] = filterAgentSections(sections, "waiting");
    expect(backend.counts).toEqual({ total: 1, active: 0, waiting: 1 });

    const [activeBackend, activeFront, activeNone] = filterAgentSections(sections, "active");
    expect(activeBackend.counts).toEqual({ total: 1, active: 1, waiting: 0 });
    expect(activeFront.counts).toEqual({ total: 1, active: 1, waiting: 0 });
    expect(activeNone.counts).toEqual({ total: 1, active: 1, waiting: 0 });
  });

  it.each(["all", "active", "waiting"] as const)(
    "sous %s, le total de chaque section égale le nombre de lignes affichées",
    (filter) => {
      for (const section of filterAgentSections(sections, filter)) {
        expect(section.counts.total).toBe(section.rows.length);
      }
    },
  );

  it("met le filtre en attente à zéro quand les hooks sont désactivés, sans section visible", () => {
    const disabledRows = agentRows(cards, signals, false);

    expect(agentFilterCounts(disabledRows)).toEqual({ all: 7, active: 4, waiting: 0 });
    expect(filterAgentSections(agentSections(disabledRows), "waiting")).toEqual([]);
  });
});
