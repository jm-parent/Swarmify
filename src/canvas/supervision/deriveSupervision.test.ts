import { describe, expect, it } from "vitest";
import type { CardSignal } from "../boardStore";
import type { BoardNode, CardStatus } from "../types";
import { cleAlerte, type Alerte, type CorrectionRecord, type CorrectionState } from "../reviews/correction/types";
import { agentSupervisionState, deriveSupervision } from "./deriveSupervision";

function agent(id: string, title: string, status: CardStatus): BoardNode {
  return {
    id,
    type: "agent",
    position: { x: 0, y: 0 },
    data: {
      title,
      status,
      collapsed: false,
      terminal: { shell: "powershell", preset: "copilot", cwd: "", sessionId: `session-${id}` },
    },
  };
}

function note(id: string, title: string, status: CardStatus): BoardNode {
  return {
    id,
    type: "note",
    position: { x: 0, y: 0 },
    data: { title, status, collapsed: false, body: "" },
  };
}

const at = 1_733_059_200_000;

describe("deriveSupervision", () => {
  it("place chaque carte dans un seul groupe disjoint", () => {
    const cards = [
      agent("w1", "Attente", "running"),
      agent("a1", "En cours", "running"),
      agent("w2", "Attente statut", "waiting"),
    ];
    const signals: Record<string, CardSignal> = { w1: { state: "waiting", at } };

    const result = deriveSupervision(cards, signals);

    const ids = result.entries.map((entry) => entry.cardId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(result.counts).toEqual({ active: 1, waiting: 2, error: 0 });
    expect(result.entries.filter((entry) => entry.group === "waiting")).toHaveLength(2);
    expect(result.entries.filter((entry) => entry.group === "active")).toHaveLength(1);
  });

  it("applique la priorité attente > actif", () => {
    const cards = [
      agent("run-waiting", "Running en attente", "running"),
      agent("status-waiting", "Statut attente", "waiting"),
      agent("other-waiting", "Autre en attente", "running"),
      agent("plain", "Sans signal", "running"),
    ];
    const signals: Record<string, CardSignal> = {
      "run-waiting": { state: "waiting", at },
      "other-waiting": { state: "waiting", at },
    };

    const result = deriveSupervision(cards, signals);

    expect(result.counts).toEqual({ active: 1, waiting: 3, error: 0 });
    expect(result.entries.find((entry) => entry.cardId === "plain")?.group).toBe("active");
  });

  it("ignore l'attente quand les hooks sont désactivés, même avec un état résiduel", () => {
    const cards = [agent("res", "Résiduel", "running"), agent("stale", "Statut attente", "waiting")];
    const signals: Record<string, CardSignal> = { res: { state: "waiting", at } };

    const result = deriveSupervision(cards, signals, undefined, false);

    expect(result.counts).toEqual({ active: 1, waiting: 0, error: 0 });
    expect(result.entries).toEqual([
      { cardId: "res", title: "Résiduel", group: "active", groupId: null, groupTitle: null },
    ]);
  });

  it("ne compte pas en attente une carte arrêtée avec un signal résiduel", () => {
    const cards = [agent("stopped", "Arrêté", "idle"), agent("errored", "Erreur", "error")];
    const signals: Record<string, CardSignal> = {
      stopped: { state: "waiting", at },
      errored: { state: "waiting", at },
    };

    const result = deriveSupervision(cards, signals);

    expect(result.counts).toEqual({ active: 0, waiting: 0, error: 1 });
    expect(result.entries.some((entry) => entry.group === "waiting")).toBe(false);
    expect(result.entries.find((entry) => entry.cardId === "stopped")).toBeUndefined();
  });

  it("ne compte un agent idle dans aucun groupe", () => {
    const cards = [agent("idle", "Inactif", "idle")];
    const signals: Record<string, CardSignal> = { idle: { state: "idle", at } };

    const result = deriveSupervision(cards, signals);

    expect(result.counts).toEqual({ active: 0, waiting: 0, error: 0 });
    expect(result.entries).toEqual([]);
  });

  it("liste une carte en erreur et la compte", () => {
    const cards = [agent("err", "Erreur", "error")];

    const result = deriveSupervision(cards, {});

    expect(result.entries).toEqual([
      { cardId: "err", title: "Erreur", group: "error", groupId: null, groupTitle: null },
    ]);
    expect(result.counts).toEqual({ active: 0, waiting: 0, error: 1 });
  });

  it("trie par groupe puis par titre", () => {
    const cards = [
      agent("e", "Alpha", "error"),
      agent("bg2", "Charlie", "running"),
      agent("w2", "Zulu", "waiting"),
      agent("bg1", "Bravo", "running"),
      agent("act", "Delta", "running"),
      agent("w1", "Echo", "running"),
    ];
    const signals: Record<string, CardSignal> = { w1: { state: "waiting", at } };

    const result = deriveSupervision(cards, signals);

    expect(result.entries.map((entry) => [entry.group, entry.title])).toEqual([
      ["waiting", "Echo"],
      ["waiting", "Zulu"],
      ["active", "Bravo"],
      ["active", "Charlie"],
      ["active", "Delta"],
      ["error", "Alpha"],
    ]);
  });

  it("ne garde que le dernier état quand un agent change plusieurs fois", () => {
    const cards = [agent("c1", "Agent", "running")];

    const duringWaiting = deriveSupervision(cards, { c1: { state: "waiting", at } });
    expect(duringWaiting.counts.waiting).toBe(1);

    const afterRunning = deriveSupervision(cards, { c1: { state: "running", at: at + 500 } });

    expect(afterRunning.counts).toEqual({ active: 1, waiting: 0, error: 0 });
    expect(afterRunning.entries).toEqual([
      { cardId: "c1", title: "Agent", group: "active", groupId: null, groupTitle: null },
    ]);
  });

  it("rattache chaque entrée à son groupe de canevas", () => {
    const group: BoardNode = {
      id: "g1",
      type: "group",
      position: { x: 0, y: 0 },
      data: { title: "Backend", status: "idle", collapsed: false },
    };
    const inGroup = { ...agent("a1", "Dans le groupe", "running"), parentId: "g1" };
    const loose = agent("a2", "Hors groupe", "running");

    const result = deriveSupervision([group, inGroup, loose], {});

    expect(result.entries).toEqual([
      { cardId: "a1", title: "Dans le groupe", group: "active", groupId: "g1", groupTitle: "Backend" },
      { cardId: "a2", title: "Hors groupe", group: "active", groupId: null, groupTitle: null },
    ]);
  });

  it("ignore les cartes qui ne sont pas des agents", () => {
    const cards = [note("n1", "Note", "running")];

    const result = deriveSupervision(cards, { n1: { state: "waiting", at } });

    expect(result.entries).toEqual([]);
    expect(result.counts).toEqual({ active: 0, waiting: 0, error: 0 });
  });

  it("ignore un signal dont la carte n'existe pas", () => {
    const cards = [agent("a1", "Agent", "idle")];

    const result = deriveSupervision(cards, { ghost: { state: "waiting", at } });

    expect(result.entries).toEqual([]);
    expect(result.counts).toEqual({ active: 0, waiting: 0, error: 0 });
  });
});

function correction(reviewId: string, state: CorrectionState, alertes?: Alerte[]): CorrectionRecord {
  return {
    version: 1,
    reviewId,
    headSha: "abc123",
    state,
    cycles: 1,
    triage: [],
    tasks: [],
    rejected: [],
    alertes,
    createdAt: at,
    updatedAt: at,
  };
}

describe("deriveSupervision, alertes de correction", () => {
  it("produit une entrée en attente pour une alerte blocage", () => {
    const corrections = [
      correction("rev-1", "arrêtée", [{ kind: "blocage", message: "Terminal perdu", agent: "orchestrateur" }]),
    ];

    const result = deriveSupervision([], {}, undefined, true, corrections);

    expect(result.counts).toEqual({ active: 0, waiting: 1, error: 0 });
    expect(result.entries).toEqual([
      {
        cardId: null,
        title: "Terminal perdu",
        group: "waiting",
        groupId: null,
        groupTitle: null,
        alerte: { reviewId: "rev-1", kind: "blocage", agent: "orchestrateur" },
      },
    ]);
  });

  it("produit une entrée en attente pour une alerte decision ouverte", () => {
    const corrections = [
      correction("rev-2", "alerte", [
        {
          kind: "decision",
          message: "Style du bouton",
          agent: "dev-1",
          question: "Quelle variante ?",
          options: [{ id: "a", libelle: "Plein" }],
        },
      ]),
    ];

    const result = deriveSupervision([], {}, undefined, true, corrections);

    expect(result.counts).toEqual({ active: 0, waiting: 1, error: 0 });
    expect(result.entries[0]).toMatchObject({
      group: "waiting",
      title: "Style du bouton",
      alerte: { reviewId: "rev-2", kind: "decision", agent: "dev-1" },
    });
  });

  it("ne garde pas en attente une décision déjà répondue", () => {
    const corrections = [
      correction("rev-2", "alerte", [
        {
          kind: "decision",
          message: "Style du bouton",
          question: "Quelle variante ?",
          options: [{ id: "a", libelle: "Plein" }],
          reponse: "a",
        },
      ]),
    ];

    const result = deriveSupervision([], {}, undefined, true, corrections);

    expect(result.entries).toEqual([]);
    expect(result.counts).toEqual({ active: 0, waiting: 0, error: 0 });
  });

  it("ne produit aucune entrée pour un succès", () => {
    const corrections = [correction("rev-3", "terminée")];

    const result = deriveSupervision([], {}, undefined, true, corrections);

    expect(result.entries).toEqual([]);
    expect(result.counts).toEqual({ active: 0, waiting: 0, error: 0 });
  });

  it("ne compte plus une alerte acquittée, même si elle reste dans la correction", () => {
    const alerte: Alerte = { kind: "blocage", message: "Identifiant de review invalide", agent: "orchestrateur" };
    const acquittee = { ...correction("rev-1", "arrêtée", [alerte]), alertesAcquittees: [cleAlerte(alerte, "rev-1")] };

    const result = deriveSupervision([], {}, undefined, true, [acquittee]);

    expect(result.counts.waiting).toBe(0);
    expect(result.entries).toEqual([]);
  });

  it("garde en attente un blocage sans occurrence distinct de celui acquitté", () => {
    const blocageA: Alerte = { kind: "blocage", message: "A" };
    const blocageB: Alerte = { kind: "blocage", message: "B" };
    const acquittee = { ...correction("rev-1", "arrêtée", [blocageA, blocageB]), alertesAcquittees: [cleAlerte(blocageA, "rev-1")] };

    const result = deriveSupervision([], {}, undefined, true, [acquittee]);

    expect(result.counts.waiting).toBe(1);
    expect(result.entries).toHaveLength(1);
  });

  it("masque un blocage de contrôle acquitté par occurrence, mais réaffiche une nouvelle occurrence au même message", () => {
    const blocage = (occurrence: string): Alerte => ({ kind: "blocage", message: "Revue bloquée", occurrence });
    const acquittee = { ...correction("rev-1", "arrêtée", [blocage("o1")]), alertesAcquittees: [cleAlerte(blocage("o1"), "rev-1")] };
    const nouvelle = { ...correction("rev-1", "arrêtée", [blocage("o2")]), alertesAcquittees: [cleAlerte(blocage("o1"), "rev-1")] };

    expect(deriveSupervision([], {}, undefined, true, [acquittee]).counts.waiting).toBe(0);
    expect(deriveSupervision([], {}, undefined, true, [nouvelle]).counts.waiting).toBe(1);
  });

  it("distingue les blocages de revue de contrôle par leur occurrence, et garde l'ancienne clé des décisions", () => {
    const blocage = (occurrence: string): Alerte => ({ kind: "blocage", message: "Revue bloquée", occurrence });
    const decision = (id: string): Alerte => ({ kind: "decision", id, message: "Choisir", agent: "orchestrateur" });

    expect(cleAlerte(blocage("A"), "rev-1")).not.toBe(cleAlerte(blocage("B"), "rev-1"));
    expect(cleAlerte(blocage("A"), "rev-1")).toBe("rev-1:blocage:A");
    expect(cleAlerte(decision("d1"), "rev-1")).toBe(["decision", "orchestrateur", "d1", "Choisir"].join("\u001f"));
    expect(cleAlerte(decision("d1"), "rev-1")).toBe(cleAlerte(decision("d1"), "rev-2"));
  });

  it("garde l'alerte en attente même quand les hooks sont désactivés", () => {
    const corrections = [correction("rev-1", "arrêtée", [{ kind: "blocage", message: "Échec persistant" }])];

    const result = deriveSupervision([], {}, undefined, false, corrections);

    expect(result.counts.waiting).toBe(1);
  });
});

describe("agentSupervisionState", () => {
  it("renvoie idle pour un agent sans signal utilisable", () => {
    expect(agentSupervisionState(agent("i", "Inactif", "idle"), undefined, true)).toBe("idle");
  });

  it("ne renvoie jamais waiting quand les hooks sont désactivés", () => {
    const signal: CardSignal = { state: "waiting", at };

    expect(agentSupervisionState(agent("r", "Résiduel", "running"), signal, false)).toBe("active");
    expect(agentSupervisionState(agent("w", "Statut attente", "waiting"), signal, false)).toBe("idle");
  });
});
