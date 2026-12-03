import { describe, expect, it, vi } from "vitest";
import { createBoardStore } from "../canvas/boardStore";
import type { ChatContext } from "./commands";
import "./commands";
import { getCommand } from "./registry";
import { confirmationText, interpret, keepRecent } from "./chatStore";

function contextFor() {
  const store = createBoardStore("ws-chat", "C:\\projet", []);
  const ctx: ChatContext = {
    store,
    screenCenter: () => ({ x: 0, y: 0 }),
    fitView: vi.fn(),
    resetZoom: vi.fn(),
    reorganize: vi.fn(() => true),
    openImagePicker: vi.fn(),
    centerOn: vi.fn(),
    setZoom: vi.fn(),
  };
  return { store, ctx };
}

function messagesFor(payload: Parameters<typeof interpret>[0], ctx: ChatContext) {
  return interpret(payload, ctx).messages;
}

describe("commande reorganize", () => {
  it("annonce le workspace réorganisé quand le board a changé", () => {
    const { ctx } = contextFor();
    const result = getCommand("reorganize")!.run({}, ctx);
    expect(ctx.reorganize).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ name: "reorganize", message: "Workspace réorganisé." });
  });

  it("annonce qu'il n'y a rien à réorganiser quand la disposition est déjà identique", () => {
    const { ctx } = contextFor();
    vi.mocked(ctx.reorganize).mockReturnValueOnce(false);
    const result = getCommand("reorganize")!.run({}, ctx);
    expect(result).toMatchObject({ name: "reorganize", message: "Rien à réorganiser." });
  });
});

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

  it("crée un groupe avec ses agents, puis ajoute des agents à ce groupe par son nom", () => {
    const { store, ctx } = contextFor();
    const create = JSON.stringify({
      reply: "Groupe créé.",
      actions: [{ name: "create_group", args: { name: "Les Testeurs", role: "testers", copilot: 2 } }],
    });
    messagesFor({ requestId: "r3", ok: true, text: create }, ctx);
    const add = JSON.stringify({
      reply: "Un agent de plus.",
      actions: [{ name: "add_agents_to_group", args: { group: "les testeurs", claude: 1 } }],
    });
    messagesFor({ requestId: "r4", ok: true, text: add }, ctx);

    const group = store.getState().nodes.find((n) => n.type === "group");
    const members = store.getState().nodes.filter((n) => n.parentId === group?.id);
    expect(group?.data.title).toBe("Les Testeurs");
    expect(members).toHaveLength(3);
    expect(members.some((m) => m.data.terminal?.preset === "claude")).toBe(true);
  });

  it("nomme le groupe « Nouveau groupe » quand la demande n'en donne pas", () => {
    const { store, ctx } = contextFor();
    const text = JSON.stringify({
      reply: "Groupe créé.",
      actions: [{ name: "create_group", args: { copilot: 1 } }],
    });

    messagesFor({ requestId: "r5", ok: true, text }, ctx);

    const group = store.getState().nodes.find((n) => n.type === "group");
    expect(group?.data.title).toBe("Nouveau groupe");
  });

  it("crée un groupe mixte avec un agent par CLI demandé", () => {
    const { store, ctx } = contextFor();
    const text = JSON.stringify({
      reply: "Groupe mixte créé.",
      actions: [{ name: "create_group", args: { name: "Mixte", copilot: 1, claude: 1, codex: 1 } }],
    });

    messagesFor({ requestId: "r6", ok: true, text }, ctx);

    const group = store.getState().nodes.find((n) => n.type === "group");
    const presets = store
      .getState()
      .nodes.filter((n) => n.parentId === group?.id)
      .map((m) => m.data.terminal?.preset)
      .sort();
    expect(presets).toEqual(["claude", "codex", "copilot"]);
  });

  it("garde un lot qui demande confirmation sans l'exécuter", () => {
    const { store, ctx } = contextFor();
    messagesFor(
      {
        requestId: "r7",
        ok: true,
        text: JSON.stringify({ reply: "Agent créé.", actions: [{ name: "create_agent", args: { provider: "claude", name: "Revue" } }] }),
      },
      ctx,
    );
    const agentId = store.getState().nodes.find((n) => n.type === "agent")!.id;
    const text = JSON.stringify({ reply: "Je ferme l'agent.", actions: [{ name: "close_agent", args: { agent_id: agentId } }] });

    const result = interpret({ requestId: "r8", ok: true, text }, ctx);

    expect(result.messages).toHaveLength(1);
    expect(result.confirmation?.targets[0]).toMatchObject({ id: agentId, kind: "agent" });
    expect(store.getState().nodes.some((n) => n.type === "agent")).toBe(true);
  });
});

describe("confirmationText", () => {
  it("nomme les cibles et leur nombre", () => {
    expect(
      confirmationText([
        { id: "a", label: "Revue", kind: "agent" },
        { id: "b", label: "Idées", kind: "note" },
      ]),
    ).toBe("2 cibles : « Revue », « Idées ».");
  });

  it("signale un lot sans cible identifiée", () => {
    expect(confirmationText([])).toBe("Aucune cible identifiée.");
  });
});

describe("keepRecent", () => {
  it("ne garde que les 200 messages les plus récents", () => {
    const messages = Array.from({ length: 210 }, (_, i) => ({ id: `m${i}`, role: "user" as const, text: `${i}` }));

    const kept = keepRecent(messages);

    expect(kept).toHaveLength(200);
    expect(kept[0].id).toBe("m10");
    expect(kept[199].id).toBe("m209");
  });
});
