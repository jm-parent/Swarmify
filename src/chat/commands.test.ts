import { describe, expect, it, vi } from "vitest";
import { createBoardStore } from "../canvas/boardStore";
import type { BoardNode } from "../canvas/types";
import type { ChatContext } from "./commands";
import "./commands";
import { getCommand } from "./registry";

function agentNode(id: string, title: string): BoardNode {
  return {
    id,
    type: "agent",
    position: { x: 0, y: 0 },
    data: {
      title,
      status: "idle",
      collapsed: false,
      terminal: { shell: "powershell", preset: "copilot", cwd: "", sessionId: `session-${id}` },
    },
  } as BoardNode;
}

function noteNode(id: string, title: string): BoardNode {
  return { id, type: "note", position: { x: 0, y: 0 }, data: { title, body: "" } } as unknown as BoardNode;
}

function contextFor(nodes: BoardNode[]) {
  const store = createBoardStore("ws-commands", "C:\\projet", nodes);
  const ctx: ChatContext = {
    store,
    screenCenter: () => ({ x: 0, y: 0 }),
    fitView: vi.fn(),
    resetZoom: vi.fn(),
    reorganize: vi.fn(() => true),
  };
  return { store, ctx };
}

describe("commande close_agent", () => {
  it("demande confirmation avec l'agent visé", () => {
    const { ctx } = contextFor([agentNode("a1", "Relecture")]);
    const close = getCommand<{ agent_id: string }, ChatContext>("close_agent")!;
    expect(close.requiresConfirmation!({ agent_id: "a1" }, ctx)).toEqual([
      { id: "a1", label: "Relecture", kind: "agent" },
    ]);
  });

  it("ne demande pas confirmation quand l'agent n'existe pas, pour signaler target_missing", () => {
    const { ctx } = contextFor([]);
    const close = getCommand<{ agent_id: string }, ChatContext>("close_agent")!;
    expect(close.requiresConfirmation!({ agent_id: "absent" }, ctx)).toBeNull();
    expect(close.run({ agent_id: "absent" }, ctx)).toMatchObject({ name: "close_agent", status: "target_missing" });
  });

  it("retire la carte agent du board", () => {
    const { store, ctx } = contextFor([agentNode("a1", "Relecture")]);
    const result = getCommand<{ agent_id: string }, ChatContext>("close_agent")!.run({ agent_id: "a1" }, ctx);
    expect(result).toMatchObject({ name: "close_agent", status: "done" });
    expect(store.getState().nodes.map((n) => n.id)).not.toContain("a1");
  });

  it("refuse une carte qui n'est pas un agent, sans la retirer", () => {
    const { store, ctx } = contextFor([noteNode("n1", "Notes")]);
    const close = getCommand<{ agent_id: string }, ChatContext>("close_agent")!;
    expect(close.requiresConfirmation!({ agent_id: "n1" }, ctx)).toBeNull();
    expect(close.run({ agent_id: "n1" }, ctx)).toMatchObject({ status: "target_missing" });
    expect(store.getState().nodes.map((n) => n.id)).toContain("n1");
  });
});
