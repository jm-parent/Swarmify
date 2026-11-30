import { describe, expect, it, vi } from "vitest";
import { createBoardStore } from "../canvas/boardStore";
import type { ChatContext } from "./commands";
import "./commands";
import { messagesFor } from "./chatStore";

function contextFor() {
  const store = createBoardStore("ws-chat", "C:\\projet", []);
  const ctx: ChatContext = {
    store,
    screenCenter: () => ({ x: 0, y: 0 }),
    fitView: vi.fn(),
    resetZoom: vi.fn(),
  };
  return { store, ctx };
}

describe("messagesFor", () => {
  it("exécute les actions de la réponse et affiche leur résultat dans le fil", () => {
    const { store, ctx } = contextFor();
    const text = JSON.stringify({
      reply: "Je crée l'agent et la note.",
      actions: [
        { name: "create_agent", args: { provider: "claude", name: "Revue" } },
        { name: "create_card", args: { kind: "note" } },
      ],
    });

    const messages = messagesFor({ requestId: "r1", ok: true, text }, ctx);

    expect(messages[0]).toMatchObject({ role: "assistant", text: "Je crée l'agent et la note." });
    expect(messages.filter((m) => m.role === "system")).toHaveLength(2);
    const agent = store.getState().nodes.find((n) => n.type === "agent");
    expect(agent?.data.title).toBe("Revue");
    expect(agent?.data.terminal?.preset).toBe("claude");
    expect(store.getState().nodes.some((n) => n.type === "note")).toBe(true);
  });

  it("refuse une réponse illisible sans toucher au board", () => {
    const { store, ctx } = contextFor();

    const messages = messagesFor({ requestId: "r2", ok: true, text: "pas du JSON" }, ctx);

    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe("system");
    expect(store.getState().nodes).toHaveLength(0);
  });
});
