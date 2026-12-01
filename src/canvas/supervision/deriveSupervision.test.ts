import { describe, expect, it } from "vitest";
import type { CardSignal } from "../boardStore";
import type { BoardNode, CardStatus } from "../types";
import { deriveSupervision } from "./deriveSupervision";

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
      agent("a1", "Actif", "running"),
      agent("b1", "Fond", "running"),
      agent("w2", "Attente statut", "waiting"),
    ];
    const signals: Record<string, CardSignal> = { w1: { state: "waiting", at } };

    const result = deriveSupervision(cards, "a1", signals);

    const ids = result.entries.map((entry) => entry.cardId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(result.counts).toEqual({ active: 1, background: 1, waiting: 2 });
    expect(result.entries.filter((entry) => entry.group === "waiting")).toHaveLength(2);
    expect(result.entries.filter((entry) => entry.group === "active")).toHaveLength(1);
    expect(result.entries.filter((entry) => entry.group === "background")).toHaveLength(1);
  });

  it("applique la priorité attente > actif > arrière-plan", () => {
    const cards = [
      agent("focus-waiting", "Focus en attente", "running"),
      agent("focus-status-waiting", "Focus statut attente", "waiting"),
      agent("bg-waiting", "Fond en attente", "running"),
    ];
    const signals: Record<string, CardSignal> = {
      "focus-waiting": { state: "waiting", at },
      "bg-waiting": { state: "waiting", at },
    };

    const result = deriveSupervision(cards, "focus-waiting", signals);

    expect(result.counts).toEqual({ active: 0, background: 0, waiting: 3 });
    expect(result.entries.every((entry) => entry.group === "waiting")).toBe(true);
  });

  it("ignore l'attente quand les hooks sont désactivés, même avec un état résiduel", () => {
    const cards = [agent("res", "Résiduel", "running"), agent("stale", "Statut attente", "waiting")];
    const signals: Record<string, CardSignal> = { res: { state: "waiting", at } };

    const result = deriveSupervision(cards, "res", signals, undefined, false);

    expect(result.counts).toEqual({ active: 1, background: 0, waiting: 0 });
    expect(result.entries).toEqual([{ cardId: "res", title: "Résiduel", group: "active" }]);
  });

  it("ne compte un agent idle dans aucun groupe", () => {
    const cards = [agent("idle-focus", "Inactif focus", "idle"), agent("idle", "Inactif", "idle")];
    const signals: Record<string, CardSignal> = { idle: { state: "idle", at } };

    const result = deriveSupervision(cards, "idle-focus", signals);

    expect(result.counts).toEqual({ active: 0, background: 0, waiting: 0 });
    expect(result.entries).toEqual([]);
  });

  it("liste une carte en erreur sans la compter", () => {
    const cards = [agent("err", "Erreur", "error")];

    const result = deriveSupervision(cards, null, {});

    expect(result.entries).toEqual([{ cardId: "err", title: "Erreur", group: "error" }]);
    expect(result.counts).toEqual({ active: 0, background: 0, waiting: 0 });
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

    const result = deriveSupervision(cards, "act", signals);

    expect(result.entries.map((entry) => [entry.group, entry.title])).toEqual([
      ["waiting", "Echo"],
      ["waiting", "Zulu"],
      ["active", "Delta"],
      ["background", "Bravo"],
      ["background", "Charlie"],
      ["error", "Alpha"],
    ]);
  });

  it("ne garde que le dernier état quand un agent change plusieurs fois", () => {
    const cards = [agent("c1", "Agent", "running")];

    const duringWaiting = deriveSupervision(cards, "c1", { c1: { state: "waiting", at } });
    expect(duringWaiting.counts.waiting).toBe(1);

    const afterRunning = deriveSupervision(cards, "c1", { c1: { state: "running", at: at + 500 } });

    expect(afterRunning.counts).toEqual({ active: 1, background: 0, waiting: 0 });
    expect(afterRunning.entries).toEqual([{ cardId: "c1", title: "Agent", group: "active" }]);
  });

  it("ignore les cartes qui ne sont pas des agents", () => {
    const cards = [note("n1", "Note", "running")];

    const result = deriveSupervision(cards, null, { n1: { state: "waiting", at } });

    expect(result.entries).toEqual([]);
    expect(result.counts).toEqual({ active: 0, background: 0, waiting: 0 });
  });

  it("ignore un signal dont la carte n'existe pas", () => {
    const cards = [agent("a1", "Agent", "idle")];

    const result = deriveSupervision(cards, null, { ghost: { state: "waiting", at } });

    expect(result.entries).toEqual([]);
    expect(result.counts).toEqual({ active: 0, background: 0, waiting: 0 });
  });
});
