import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createBoardStore } from "../canvas/boardStore";
import type { BoardNode } from "../canvas/types";
import type { ChatContext } from "./commands";
import "./commands";
import { planLot, runLot } from "./executor";
import { getCommand, listCommands } from "./registry";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));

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

function groupNode(id: string, title: string): BoardNode {
  return { id, type: "group", position: { x: 0, y: 0 }, data: { title, role: "general" } } as unknown as BoardNode;
}

function contextFor(nodes: BoardNode[]) {
  const store = createBoardStore("ws-commands", "C:\\projet", nodes);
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

describe("commande add_agent_to_group", () => {
  it("rattache un agent existant au groupe", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe"), agentNode("a1", "Relecture")]);
    const result = getCommand<{ agent_id: string; group_id: string }, ChatContext>("add_agent_to_group")!.run(
      { agent_id: "a1", group_id: "g1" },
      ctx,
    );
    expect(result.status).toBe("done");
    expect(store.getState().nodes.find((n) => n.id === "a1")?.parentId).toBe("g1");
  });

  it("signale un agent ou un groupe introuvable sans rien modifier", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe"), agentNode("a1", "Relecture")]);
    const before = store.getState().nodes;
    const add = getCommand<{ agent_id: string; group_id: string }, ChatContext>("add_agent_to_group")!;
    expect(add.run({ agent_id: "absent", group_id: "g1" }, ctx).status).toBe("target_missing");
    expect(add.run({ agent_id: "a1", group_id: "absent" }, ctx).status).toBe("target_missing");
    expect(store.getState().nodes).toBe(before);
  });
});

describe("designation d'un groupe par rang", () => {
  const addToGroup = () => getCommand<{ group: string; copilot: number }, ChatContext>("add_agents_to_group")!;

  it("resout le rang 2 vers le deuxième groupe du board", () => {
    const { ctx } = contextFor([groupNode("g1", "Alpha"), groupNode("g2", "Beta")]);
    const cmd = addToGroup();
    expect(cmd.resolve!({ group: "2", copilot: 1 }, ctx)).toEqual({ ok: true });
    expect(cmd.run({ group: "2", copilot: 1 }, ctx).message).toContain("« Beta »");
  });

  it("rejette un rang hors liste comme cible inconnue", () => {
    const { ctx } = contextFor([groupNode("g1", "Alpha")]);
    expect(() => addToGroup().resolve!({ group: "3", copilot: 1 }, ctx)).toThrow("Groupe introuvable");
  });

  it("privilegie le nom sur le rang", () => {
    const { ctx } = contextFor([groupNode("g1", "Alpha"), groupNode("g2", "2")]);
    const cmd = addToGroup();
    expect(cmd.resolve!({ group: "2", copilot: 1 }, ctx)).toEqual({ ok: true });
    expect(cmd.run({ group: "2", copilot: 1 }, ctx).message).toContain("« 2 »");
  });
});

describe("commande create_agent avec group", () => {
  const createAgent = () => getCommand<{ provider: string; group?: string }, ChatContext>("create_agent")!;

  it("ajoute le nouvel agent au groupe désigné par son rang", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Alpha"), groupNode("g2", "Beta")]);
    const result = createAgent().run({ provider: "claude", group: "2" }, ctx);
    const created = store.getState().nodes.find((n) => n.id === result.cardId);
    expect(created?.parentId).toBe("g2");
  });

  it("crée l'agent sans groupe quand group est absent", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Alpha")]);
    const result = createAgent().run({ provider: "claude" }, ctx);
    expect(store.getState().nodes.find((n) => n.id === result.cardId)?.parentId).toBeUndefined();
  });

  it("rejette le lot si le groupe demandé n'existe pas, sans créer d'agent", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Alpha")]);
    const before = store.getState().nodes;
    expect(() => createAgent().resolve!({ provider: "claude", group: "9" }, ctx)).toThrow("Groupe introuvable");
    expect(store.getState().nodes).toBe(before);
  });
});

describe("commande create_agent avec name", () => {
  it("garde le nom accentué comme displayName et dérive le personId sans accent", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Alpha")]);
    const create = getCommand<{ provider: string; name?: string }, ChatContext>("create_agent")!;
    const result = create.run({ provider: "claude", name: "Léo" }, ctx);
    const card = store.getState().nodes.find((n) => n.id === result.cardId);
    expect(card?.data.displayName).toBe("Léo");
    expect(card?.data.title).toBe("Léo");
    expect(card?.data.personId).toBe("leo");
  });
});

describe("commande move_camera avec zoom", () => {
  it("refuse un zoom hors de 0,22 à 1 sans toucher aux cartes ni à la vue", () => {
    const { store, ctx } = contextFor([noteNode("n1", "Notes")]);
    const before = store.getState().nodes;
    const move = getCommand<{ zoom: number }, ChatContext>("move_camera")!;
    expect(move.run({ zoom: 0.1 }, ctx).status).toBe("failed");
    expect(move.run({ zoom: 1.5 }, ctx).status).toBe("failed");
    expect(ctx.setZoom).not.toHaveBeenCalled();
    expect(store.getState().nodes).toBe(before);
  });

  it("transmet un zoom valide à la carte visée", () => {
    const { ctx } = contextFor([noteNode("n1", "Notes")]);
    const result = getCommand<{ target_id: string; zoom: number }, ChatContext>("move_camera")!.run(
      { target_id: "n1", zoom: 0.5 },
      ctx,
    );
    expect(result.status).toBe("done");
    expect(ctx.centerOn).toHaveBeenCalledWith("n1", 0.5);
  });

  it("règle seul le zoom quand aucune carte n'est visée", () => {
    const { ctx } = contextFor([]);
    getCommand<{ zoom: number }, ChatContext>("move_camera")!.run({ zoom: 0.5 }, ctx);
    expect(ctx.setZoom).toHaveBeenCalledWith(0.5);
  });
});

describe("commande move_camera avec target_id", () => {
  it("centre la vue sur la carte visée sans modifier le board", () => {
    const { store, ctx } = contextFor([noteNode("n1", "Notes")]);
    const before = store.getState().nodes;
    const result = getCommand<{ target_id: string }, ChatContext>("move_camera")!.run({ target_id: "n1" }, ctx);
    expect(result.status).toBe("done");
    expect(ctx.centerOn).toHaveBeenCalledWith("n1", undefined);
    expect(store.getState().nodes).toBe(before);
  });

  it("signale une carte introuvable sans bouger la vue", () => {
    const { ctx } = contextFor([]);
    const result = getCommand<{ target_id: string }, ChatContext>("move_camera")!.run({ target_id: "absente" }, ctx);
    expect(result.status).toBe("target_missing");
    expect(ctx.centerOn).not.toHaveBeenCalled();
  });
});

describe("commande create_card avec kind image", () => {
  it("ouvre le sélecteur d'image sans créer de carte", () => {
    const { store, ctx } = contextFor([]);
    const result = getCommand<{ kind: string }, ChatContext>("create_card")!.run({ kind: "image" }, ctx);
    expect(ctx.openImagePicker).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ name: "create_card", status: "done" });
    expect(store.getState().nodes).toHaveLength(0);
  });
});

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

describe("commande delete_card", () => {
  it("demande confirmation avec la carte visée et son type", () => {
    const { ctx } = contextFor([noteNode("n1", "Notes"), agentNode("a1", "Relecture")]);
    const del = getCommand<{ card_id: string }, ChatContext>("delete_card")!;
    expect(del.requiresConfirmation!({ card_id: "n1" }, ctx)).toEqual([{ id: "n1", label: "Notes", kind: "note" }]);
    expect(del.requiresConfirmation!({ card_id: "a1" }, ctx)).toEqual([
      { id: "a1", label: "Relecture", kind: "agent" },
    ]);
  });

  it("retire la carte du board", () => {
    const { store, ctx } = contextFor([noteNode("n1", "Notes")]);
    const result = getCommand<{ card_id: string }, ChatContext>("delete_card")!.run({ card_id: "n1" }, ctx);
    expect(result).toMatchObject({ name: "delete_card", status: "done" });
    expect(store.getState().nodes.map((n) => n.id)).not.toContain("n1");
  });

  it("signale une carte absente sans demander confirmation", () => {
    const { ctx } = contextFor([]);
    const del = getCommand<{ card_id: string }, ChatContext>("delete_card")!;
    expect(del.requiresConfirmation!({ card_id: "absent" }, ctx)).toBeNull();
    expect(del.run({ card_id: "absent" }, ctx)).toMatchObject({ status: "target_missing" });
  });

  it("ne supprime pas le panneau d'agents, qui n'est pas une carte utilisateur", () => {
    const { store, ctx } = contextFor([{ id: "p1", type: "agents-panel", position: { x: 0, y: 0 }, data: {} } as unknown as BoardNode]);
    const del = getCommand<{ card_id: string }, ChatContext>("delete_card")!;
    expect(del.requiresConfirmation!({ card_id: "p1" }, ctx)).toBeNull();
    expect(del.run({ card_id: "p1" }, ctx)).toMatchObject({ status: "target_missing" });
    expect(store.getState().nodes.map((n) => n.id)).toContain("p1");
  });
});

describe("commande add_reviewer, chemin du brief", () => {
  it("accepte une apostrophe dans le chemin : elle reste littérale dans la chaîne entre guillemets", () => {
    const { ctx } = contextFor([groupNode("g1", "Revue")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    const briefPath = "C:/Users/L'Oréal/reviews/r1/briefs/alice.md";
    const args = { reviewer: "alice", title: "Alice", cli: "copilot", brief: "b", reviewId: "r1", groupId: "g1", briefPath };
    expect(() => add.resolve!(args, ctx)).not.toThrow();
  });

  it("rejette un guillemet typographique dans briefPath, qui PowerShell lit comme un guillemet", () => {
    const { ctx } = contextFor([groupNode("g1", "Revue")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    const reviewer = "Alice”; Write-Output INJECTED; ”";
    const briefPath = `C:/projet/reviews/r1/briefs/${reviewer}.md`;
    const args = { reviewer, title: "Alice", cli: "copilot", brief: "b", reviewId: "r1", groupId: "g1", briefPath };
    expect(() => add.resolve!(args, ctx)).toThrow("Chemin de brief invalide");
  });

  it("indique le fichier de statut du reviewer, frère de briefs/", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Revue")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    const { cardId } = add.run(reviewerArgs({ reviewer: "sec", briefPath: "C:/projet/reviews/r1/briefs/sec.md" }), ctx);
    expect(store.getState().nodes.find((n) => n.id === cardId)?.data.startCommand).toContain('"C:/projet/reviews/r1/status/sec.md"');
  });
});

describe("commande add_correction_agent, brief du dev", () => {
  it("décrit le dépôt de décision et le commit signé dans la commande de démarrage", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
    const args = { name: "dev1", role: "dev", brief: "C:/rev/briefs/Dev1.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1", workdir: "C:/worktree", tasks: "T1,T2", headRef: "feat/x" };
    const { cardId } = add.run(args, ctx);
    const startCommand = store.getState().nodes.find((n) => n.id === cardId)?.data.startCommand as string;
    expect(startCommand).toContain('state "décision"');
    expect(startCommand).toContain("[dev: dev1]");
    expect(startCommand).toContain("rtk proxy git push origin HEAD:refs/heads/feat/x");
    expect(startCommand).toContain("partagé avec les autres devs");
    expect(startCommand).toContain('"C:/rev/status/dev1.md"');
  });

  it("écrit dans le démarrage le nom du slot (taskAgent) quand la carte porte un autre nom, et refuse un taskAgent invalide", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
    const args = { name: "dev9", role: "dev", brief: "C:/rev/briefs/Dev1.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1", workdir: "C:/worktree", tasks: "T1", headRef: "feat/x", taskAgent: "dev1" };
    const { cardId } = add.run(args, ctx);
    const startCommand = store.getState().nodes.find((n) => n.id === cardId)?.data.startCommand as string;
    expect(startCommand).toContain("agent (dev1)");
    expect(startCommand).not.toContain("agent (dev9)");
    expect(startCommand).toContain("[dev: dev9]");
    expect(startCommand).toContain('"C:/rev/status/dev9.md"');
    expect(() => add.resolve!({ ...args, taskAgent: "dev 1" }, ctx)).toThrow("personId de tâche invalide");
  });

  it("donne à la carte dev le nom choisi par l'orchestrateur comme titre, personId inchangé", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
    const args = { name: "dev1", role: "dev", brief: "C:/rev/briefs/Dev1.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1", workdir: "C:/worktree", tasks: "T1,T2", headRef: "feat/x" };
    const { cardId } = add.run(args, ctx);
    const card = store.getState().nodes.find((n) => n.id === cardId);
    expect(card?.data.title).toBe("dev1");
    expect(card?.data.personId).toBe("dev1");
    expect(card?.data.displayName).not.toBe("dev1");
  });

  it("indique le fichier de statut de l'architecte, sans consigne quand le brief n'est pas dans briefs/", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
    const archi = { name: "architecte", role: "architecte", brief: "C:/rev/briefs/architecte.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1" };
    const { cardId } = add.run(archi, ctx);
    const startCommand = store.getState().nodes.find((n) => n.id === cardId)?.data.startCommand as string;
    expect(startCommand).toContain('"C:/rev/status/architecte.md"');

    const { cardId: hors } = add.run({ ...archi, name: "archi2", brief: "C:/rev/Archi2.md" }, ctx);
    expect(store.getState().nodes.find((n) => n.id === hors)?.data.startCommand).not.toContain("status/");
  });

  it("refuse un dev sans branche de PR, cible du push", () => {
    const { ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
    const args = { name: "dev1", role: "dev", brief: "C:/rev/briefs/Dev1.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1", workdir: "C:/worktree", tasks: "T1,T2" };
    expect(() => add.resolve!(args, ctx)).toThrow("branche de la PR");
  });

  it("range l'agent dans le groupe de la review et garde le dossier de revue pour ses droits", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
    const args = { name: "archi", role: "architecte", brief: "C:/rev/briefs/archi.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1" };
    const { cardId } = add.run(args, ctx);
    const card = store.getState().nodes.find((n) => n.id === cardId);
    expect(card?.parentId).toBe("g1");
    expect(card?.data.reviewFolder).toBe("C:/projet/reviews/r1");
    expect(card?.data.correction).toEqual({ reviewId: "r1", role: "architecte" });
  });

  it("remplace la carte de même rôle et même personId au lieu de la dupliquer, avec une session neuve", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
    const args = { name: "archi", role: "architecte", brief: "C:/rev/briefs/archi.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1" };
    const first = add.run(args, ctx);
    const firstSession = store.getState().nodes.find((n) => n.id === first.cardId)?.data.terminal?.sessionId;
    const second = add.run(args, ctx);
    const architects = store.getState().nodes.filter((n) => n.type === "agent" && n.data.personId === "archi");
    expect(architects.map((n) => n.id)).toEqual([second.cardId]);
    expect(architects[0].parentId).toBe("g1");
    expect(architects[0].data.terminal?.sessionId).not.toBe(firstSession);
  });

  it("garde les cartes d'un autre rôle ou d'un autre personId dans l'équipe", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
    add.run({ name: "orch", role: "orchestrateur", brief: "C:/rev/briefs/orch.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1" }, ctx);
    add.run({ name: "archi", role: "architecte", brief: "C:/rev/briefs/archi.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1" }, ctx);
    const personIds = store.getState().nodes.filter((n) => n.type === "agent").map((n) => n.data.personId);
    expect(personIds.sort()).toEqual(["archi", "orch"]);
  });

  it("refuse un groupe de correction absent", () => {
    const { ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
    const args = { name: "archi", role: "architecte", brief: "C:/rev/briefs/archi.md", groupId: "absent", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1" };
    expect(() => add.resolve!(args, ctx)).toThrow("Groupe de correction introuvable");
  });
});

describe("commande add_correction_agent, testeur et autre", () => {
  const add = () => getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
  const testeur = { name: "testeur1", role: "testeur", brief: "C:/rev/briefs/testeur1.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1", workdir: "C:/worktree" };

  it("donne au testeur la suite de tests par défaut et le résultat dans son dossier de statut", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const { cardId } = add().run(testeur, ctx);
    const card = store.getState().nodes.find((n) => n.id === cardId);
    expect(card?.data.startCommand).toContain("suite de tests du dépôt");
    expect(card?.data.startCommand).toContain('"C:/rev/status/testeur1/test-result.json"');
    expect(card?.data.startCommand).not.toContain("[dev:");
    expect(card?.data.workdir).toBe("C:/worktree");
  });

  it("refuse un testeur dont le brief n'est pas dans briefs/, sans toucher au board", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    expect(() => add().run({ ...testeur, brief: "C:/rev/testeur1.md" }, ctx)).toThrow("hors de briefs/");
    expect(store.getState().nodes.some((n) => n.type === "agent")).toBe(false);
  });

  it("donne à l'autre la consigne de travail sans suite de tests ni test-result.json", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const { cardId } = add().run({ ...testeur, name: "autre1", role: "autre", brief: "C:/rev/briefs/autre1.md" }, ctx);
    const startCommand = store.getState().nodes.find((n) => n.id === cardId)?.data.startCommand as string;
    expect(startCommand).toContain('"C:/rev/status/autre1.md"');
    expect(startCommand).not.toContain("test-result.json");
    expect(startCommand).not.toContain("suite de tests");
  });

  it("refuse un testeur sans worktree de correction, sans toucher au board", () => {
    const { ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const sansWorktree = { name: "testeur1", role: "testeur", brief: "C:/rev/briefs/testeur1.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1" };
    expect(() => add().resolve!(sansWorktree, ctx)).toThrow("worktree de correction");
  });
});

describe("commande add_correction_agent, personId et displayName", () => {
  const add = () => getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
  const archiArgs = { name: "archi", role: "architecte", brief: "C:/rev/briefs/archi.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1" };

  it("crée la carte avec personId égal au name, displayName recruté et titre égal au displayName", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const { cardId } = add().run(archiArgs, ctx);
    const card = store.getState().nodes.find((n) => n.id === cardId);
    expect(card?.data.personId).toBe("archi");
    expect(card?.data.displayName).toBeTruthy();
    expect(card?.data.title).toBe(card?.data.displayName);
    expect(card?.data.assignment).toBe("en mission");
  });

  it("rejette un name qui n'est pas un personId", () => {
    const { ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    expect(() => add().resolve!({ ...archiArgs, name: "Léo" }, ctx)).toThrow("personId de correction invalide : « Léo ». Attendu : « leo ».");
  });

  it("remplace la carte de même personId, groupe et rôle même si son titre a changé", () => {
    const base = agentNode("a1", "Léa");
    const previous = {
      ...base,
      parentId: "g1",
      data: { ...base.data, displayName: "Léa", personId: "archi", correction: { reviewId: "r1", role: "architecte" } },
    } as unknown as BoardNode;
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev"), previous]);
    expect(add().resolve!(archiArgs, ctx)).toEqual({ ok: true });
    const { cardId } = add().run(archiArgs, ctx);
    const archis = store.getState().nodes.filter((n) => n.type === "agent" && n.data.personId === "archi");
    expect(archis.map((n) => n.id)).toEqual([cardId]);
  });

  it("garde le journal de la personne relancée : le doublon ne part qu'après la création de la nouvelle carte", async () => {
    const base = agentNode("a1", "Léa");
    const previous = {
      ...base,
      parentId: "g1",
      data: { ...base.data, displayName: "Léa", personId: "archi", assignment: "en mission", correction: { reviewId: "r1", role: "architecte" } },
    } as unknown as BoardNode;
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev"), previous]);
    vi.mocked(invoke).mockClear();
    const { cardId } = add().run(archiArgs, ctx);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.getState().nodes.filter((n) => n.type === "agent").map((n) => n.id)).toEqual([cardId]);
    expect(invoke).not.toHaveBeenCalledWith("delete_agent_log", expect.anything());
  });

  it("remplace une carte héritée sans personId dont le titre dérive le personId", () => {
    const base = agentNode("a1", "orchestrateur");
    const legacy = { ...base, parentId: "g1", data: { ...base.data, correction: { reviewId: "r1", role: "orchestrateur" } } } as unknown as BoardNode;
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev"), legacy]);
    const orchArgs = { ...archiArgs, name: "orchestrateur", role: "orchestrateur", brief: "C:/rev/briefs/orch.md" };
    expect(add().resolve!(orchArgs, ctx)).toEqual({ ok: true });
    const { cardId } = add().run(orchArgs, ctx);
    expect(store.getState().nodes.filter((n) => n.type === "agent").map((n) => n.id)).toEqual([cardId]);
  });

  it("rejette un personId déjà pris dans la même review, par une carte d'un autre groupe, sans rien modifier", () => {
    const base = agentNode("a2", "Léa");
    const other = { ...base, parentId: "g2", data: { ...base.data, displayName: "Léa", personId: "archi", correction: { reviewId: "r1", role: "dev" } } } as unknown as BoardNode;
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev"), groupNode("g2", "Autre équipe"), other]);
    const before = store.getState().nodes;
    expect(() => add().resolve!(archiArgs, ctx)).toThrow("Agent déjà présent sur le board : personId « archi ».");
    expect(store.getState().nodes).toBe(before);
  });

  it("rejette un personId déjà pris par un relecteur de la même review", () => {
    const base = agentNode("a2", "Léa");
    const reviewer = { ...base, data: { ...base.data, displayName: "Léa", personId: "archi", reviewId: "r1" } } as unknown as BoardNode;
    const { ctx } = contextFor([groupNode("g1", "Équipe Dev"), reviewer]);
    expect(() => add().resolve!(archiArgs, ctx)).toThrow("Agent déjà présent sur le board : personId « archi ».");
  });

  it("rejette un personId déjà pris par un relecteur réaffecté au contrôle de la même PR", () => {
    const base = agentNode("a2", "Léa");
    const reviewer = { ...base, data: { ...base.data, displayName: "Léa", personId: "archi", reviewId: "r1-control-1" } } as unknown as BoardNode;
    const { ctx } = contextFor([groupNode("g1", "Équipe Dev"), reviewer]);
    expect(() => add().resolve!(archiArgs, ctx)).toThrow("Agent déjà présent sur le board : personId « archi ».");
  });

  it("accepte un personId repris par une carte d'une autre review, comme dans un cycle de contrôle", () => {
    const base = agentNode("a2", "Léa");
    const previousReview = { ...base, parentId: "g2", data: { ...base.data, displayName: "Léa", personId: "archi", correction: { reviewId: "r0", role: "architecte" } } } as unknown as BoardNode;
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev"), groupNode("g2", "Ancienne équipe"), previousReview]);
    expect(add().resolve!(archiArgs, ctx)).toEqual({ ok: true });
    const { cardId } = add().run(archiArgs, ctx);
    expect(store.getState().nodes.find((n) => n.id === cardId)?.data.personId).toBe("archi");
  });
});

describe("commande add_correction_agent, réutilisation d'un dev libre", () => {
  const add = () => getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
  const devArgs = { name: "dev1", role: "dev", brief: "C:/rev/briefs/Dev1.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1", workdir: "C:/projet/worktrees/dev-1", tasks: "T007", headRef: "feat/x" };

  function devCard(id: string, assignment: "libre" | "en mission"): BoardNode {
    const base = agentNode(id, "Dev1");
    return {
      ...base,
      parentId: "g1",
      data: {
        ...base.data,
        displayName: "Dev1",
        personId: "dev1",
        assignment,
        workdir: "C:/projet/worktrees/dev-1",
        startCommand: "ancienne mission",
        correction: { reviewId: "r1", role: "dev" },
      },
    } as unknown as BoardNode;
  }

  it("réaffecte un dev libre de même équipe, personId et rôle : même carte, même session, nouvelle mission", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev"), devCard("a1", "libre")]);
    expect(add().resolve!(devArgs, ctx)).toEqual({ ok: true });
    const { cardId } = add().run(devArgs, ctx);
    const agents = store.getState().nodes.filter((n) => n.type === "agent");
    expect(cardId).toBe("a1");
    expect(agents).toHaveLength(1);
    expect(agents[0].data.terminal?.sessionId).toBe("session-a1");
    expect(agents[0].data.assignment).toBe("en mission");
    expect(agents[0].data.pendingLaunch).toBe(true);
    expect(agents[0].data.startCommand).toContain("T007");
  });

  it("ne réaffecte pas un dev en mission : son ancienne carte est retirée et une nouvelle est créée", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev"), devCard("a1", "en mission")]);
    const { cardId } = add().run(devArgs, ctx);
    const agents = store.getState().nodes.filter((n) => n.type === "agent");
    expect(cardId).not.toBe("a1");
    expect(agents.map((n) => n.id)).toEqual([cardId]);
    expect(agents[0].data.terminal?.sessionId).not.toBe("session-a1");
  });

  it("crée la carte en mission quand il n'existe aucune carte précédente", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const { cardId } = add().run(devArgs, ctx);
    expect(store.getState().nodes.find((n) => n.id === cardId)?.data.assignment).toBe("en mission");
  });

  it("réaffecte le dev libre avec le nom choisi par l'orchestrateur comme titre", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev"), devCard("a1", "libre")]);
    add().run(devArgs, ctx);
    expect(store.getState().nodes.find((n) => n.id === "a1")?.data.title).toBe("dev1");
  });
});

describe("commande add_correction_agent, réutilisation de l'orchestrateur et de l'architecte", () => {
  const add = () => getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
  const args = (role: string) => ({
    name: role === "architecte" ? "archi" : "orch",
    role,
    brief: `C:/rev/briefs/${role}.md`,
    groupId: "g1",
    reviewId: "r2",
    reviewFolder: "C:/projet/reviews/r2",
  });

  function leadCard(id: string, personId: string, role: string, assignment: "libre" | "en mission"): BoardNode {
    const base = agentNode(id, personId);
    return {
      ...base,
      parentId: "g1",
      data: {
        ...base.data,
        displayName: personId,
        personId,
        assignment,
        startCommand: "ancienne mission",
        correction: { reviewId: "r1", role },
      },
    } as unknown as BoardNode;
  }

  it.each([
    ["orchestrateur", "orch"],
    ["architecte", "archi"],
  ])("réaffecte un %s libre : même carte, même session, nouvelle mission", (role, personId) => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe"), leadCard("a1", personId, role, "libre")]);
    const { cardId } = add().run(args(role), ctx);
    const agents = store.getState().nodes.filter((n) => n.type === "agent");
    expect(cardId).toBe("a1");
    expect(agents).toHaveLength(1);
    expect(agents[0].data.terminal?.sessionId).toBe("session-a1");
    expect(agents[0].data.assignment).toBe("en mission");
    expect(agents[0].data.pendingLaunch).toBe(true);
    expect(agents[0].data.correction).toEqual({ reviewId: "r2", role });
    expect(agents[0].data.startCommand).not.toBe("ancienne mission");
  });

  it("ne réaffecte pas un orchestrateur en mission : son ancienne carte est retirée et une nouvelle est créée", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe"), leadCard("a1", "orch", "orchestrateur", "en mission")]);
    const { cardId } = add().run(args("orchestrateur"), ctx);
    const agents = store.getState().nodes.filter((n) => n.type === "agent");
    expect(cardId).not.toBe("a1");
    expect(agents.map((n) => n.id)).toEqual([cardId]);
  });
});

function reviewerArgs(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    reviewer: "sec",
    title: "Sécurité",
    cli: "copilot",
    brief: "b",
    reviewId: "r1",
    groupId: "g1",
    briefPath: "C:/projet/reviews/r1/briefs/sec.md",
    reviewFolder: "C:/projet/reviews/r1",
    ...overrides,
  };
}

describe("commande add_reviewer, enregistrement", () => {
  it("se recharge sans erreur quand add_reviewer est déjà enregistré, et garde la définition existante", async () => {
    vi.resetModules();
    const registry = await import("./registry");
    const existing = { name: "add_reviewer", description: "déjà là", args: [], run: () => ({ name: "add_reviewer", status: "done" as const, message: "" }) };
    registry.registerCommand(existing);
    await expect(import("./commands")).resolves.toBeDefined();
    expect(registry.getCommand("add_reviewer")).toBe(existing);
  });

  it("reste absente du catalogue envoyé au modèle, tout en restant appelable en interne", () => {
    expect(listCommands().map((c) => c.name)).not.toContain("add_reviewer");
    expect(getCommand("add_reviewer")).toBeDefined();
  });
});

describe("commande add_reviewer, cli et groupe", () => {
  it.each(["claude", "shell"])("refuse le cli %s pour un reviewer, sans créer de carte", (cli) => {
    const { store, ctx } = contextFor([groupNode("g1", "Revue")]);
    const before = store.getState().nodes;
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    expect(() => add.resolve!(reviewerArgs({ cli }), ctx)).toThrow("cli non supporté pour un reviewer");
    expect(store.getState().nodes).toBe(before);
  });

  it("rattache la carte au groupe injecté, pas au premier groupe du board", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Alpha"), groupNode("g2", "Revue")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    expect(add.resolve!(reviewerArgs({ groupId: "g2" }), ctx)).toEqual({ ok: true });
    const result = add.run(reviewerArgs({ groupId: "g2" }), ctx);
    expect(store.getState().nodes.find((n) => n.id === result.cardId)?.parentId).toBe("g2");
  });

  it("rejette un groupId qui désigne une carte non-groupe", () => {
    const { ctx } = contextFor([groupNode("g1", "Revue"), noteNode("n1", "Notes")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    expect(() => add.resolve!(reviewerArgs({ groupId: "n1" }), ctx)).toThrow("Groupe de review introuvable");
  });
});

describe("commande add_reviewer, doublons sur une review", () => {
  function reviewerCard(id: string, reviewId: string, reviewer: string, briefPath: string): BoardNode {
    return {
      ...agentNode(id, reviewer),
      data: {
        ...agentNode(id, reviewer).data,
        reviewId,
        reviewer,
        startCommand: `Lis le brief de review puis applique-le : "${briefPath}"`,
      },
    } as unknown as BoardNode;
  }

  it("refuse un second reviewer de même nom, casse différente incluse, sans toucher au brief existant", () => {
    const oldPath = "C:/projet/reviews/r1/briefs/Sec.md";
    const { store, ctx } = contextFor([groupNode("g1", "Revue"), reviewerCard("a1", "r1", "Sec", oldPath)]);
    const before = store.getState().nodes;
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    const retry = reviewerArgs({ reviewer: "sec", briefPath: "C:/projet/reviews/r1/briefs/sec.md" });
    expect(() => add.resolve!(retry, ctx)).toThrow("Reviewer déjà présent");
    expect(store.getState().nodes).toBe(before);
    expect(store.getState().nodes.find((n) => n.id === "a1")?.data.startCommand).toContain(oldPath);
  });

  it("refuse un reviewer dont le personId est déjà porté par un agent de correction de l'équipe de la PR", () => {
    const dev = { ...agentNode("a1", "Léo"), parentId: "g1", data: { ...agentNode("a1", "Léo").data, personId: "leo", correction: { reviewId: "r1", role: "dev" } } } as unknown as BoardNode;
    const { store, ctx } = contextFor([groupNode("g1", "Revue"), dev]);
    const before = store.getState().nodes;
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    expect(() => add.resolve!(reviewerArgs({ reviewer: "leo", briefPath: "C:/projet/reviews/r1/briefs/leo.md" }), ctx)).toThrow(
      "Reviewer refusé : personId « leo » déjà porté par un agent de correction de l'équipe de la PR.",
    );
    expect(store.getState().nodes).toBe(before);
  });

  it("refuse sur un cycle de contrôle un personId porté par un agent de correction de la revue source", () => {
    const dev = { ...agentNode("a1", "Léo"), parentId: "g1", data: { ...agentNode("a1", "Léo").data, personId: "leo", correction: { reviewId: "r1", role: "dev" } } } as unknown as BoardNode;
    const { ctx } = contextFor([groupNode("g1", "Revue"), dev]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    expect(() =>
      add.resolve!(reviewerArgs({ reviewer: "leo", reviewId: "r1-control-1", briefPath: "C:/projet/reviews/r1-control-1/briefs/leo.md" }), ctx),
    ).toThrow("Reviewer refusé : personId « leo » déjà porté par un agent de correction de l'équipe de la PR.");
  });

  it("accepte un autre reviewer sur une autre review", () => {
    const { ctx } = contextFor([groupNode("g1", "Revue"), reviewerCard("a1", "r0", "Sec", "C:/projet/reviews/r0/briefs/Sec.md")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    expect(add.resolve!(reviewerArgs({ reviewer: "louise", briefPath: "C:/projet/reviews/r1/briefs/louise.md" }), ctx)).toEqual({ ok: true });
  });

  it("refuse un reviewer déjà en mission sur une autre review, même personId", () => {
    const leo = { ...agentNode("a1", "Léo"), data: { ...agentNode("a1", "Léo").data, personId: "leo", reviewer: "leo", reviewId: "r1", assignment: "en mission" } } as unknown as BoardNode;
    const { ctx } = contextFor([groupNode("g1", "Revue"), leo]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    expect(() => add.resolve!(reviewerArgs({ reviewer: "leo", reviewId: "r2", briefPath: "C:/projet/reviews/r2/briefs/leo.md" }), ctx)).toThrow(
      "Reviewer déjà en mission sur une autre review",
    );
  });
});

describe("commande add_reviewer, personId et displayName", () => {
  function personCard(id: string, personId: string): BoardNode {
    const base = agentNode(id, "Léo");
    return { ...base, data: { ...base.data, personId } } as unknown as BoardNode;
  }

  it("crée la carte avec personId égal au reviewer et displayName égal au titre", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Revue")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    const result = add.run(reviewerArgs({ reviewer: "sec", title: "Sécurité" }), ctx);
    const card = store.getState().nodes.find((n) => n.id === result.cardId);
    expect(card?.data.personId).toBe("sec");
    expect(card?.data.displayName).toBe("Sécurité");
    expect(card?.data.assignment).toBe("en mission");
  });

  it("rejette un reviewer qui n'est pas un personId, sans créer de carte", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Revue")]);
    const before = store.getState().nodes;
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    const args = reviewerArgs({ reviewer: "Léo", briefPath: "C:/projet/reviews/r1/briefs/Léo.md" });
    expect(() => add.resolve!(args, ctx)).toThrow("personId de reviewer invalide");
    expect(store.getState().nodes).toBe(before);
  });

  it("accepte un reviewer dont le personId est déjà pris par une carte d'une autre review", () => {
    const base = personCard("a1", "sec");
    const otherReview = { ...base, data: { ...base.data, reviewId: "r0", reviewer: "sec" } } as unknown as BoardNode;
    const { ctx } = contextFor([groupNode("g1", "Revue"), otherReview]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    expect(add.resolve!(reviewerArgs(), ctx)).toEqual({ ok: true });
  });
});

describe("commande add_reviewer, réutilisation et plafond", () => {
  function reviewerCard(id: string, reviewer: string, reviewId: string, assignment: "libre" | "en mission", parentId?: string): BoardNode {
    const base = agentNode(id, reviewer);
    return {
      ...base,
      parentId,
      data: { ...base.data, personId: reviewer, displayName: reviewer, reviewId, reviewer, assignment },
    } as unknown as BoardNode;
  }

  it("réaffecte un relecteur libre de la même équipe : même carte, session conservée, pas de recrutement", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Revue"), reviewerCard("a1", "sec", "r0", "libre", "g1")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    const result = add.run(reviewerArgs({ reviewer: "sec", reviewId: "r1" }), ctx);
    const nodes = store.getState().nodes;
    const card = nodes.find((n) => n.id === "a1");
    expect(result.cardId).toBe("a1");
    expect(nodes.filter((n) => n.type === "agent")).toHaveLength(1);
    expect(card?.data.reviewId).toBe("r1");
    expect(card?.data.assignment).toBe("en mission");
    expect(card?.data.terminal?.sessionId).toBe("session-a1");
    expect(card?.data.startCommand).toContain("C:/projet/reviews/r1/briefs/sec.md");
    expect(card?.data.pendingLaunch).toBe(true);
  });

  it("ne réutilise pas un relecteur libre d'une autre équipe", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Revue"), groupNode("g2", "Autre"), reviewerCard("a1", "sec", "r0", "libre", "g2")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    const result = add.run(reviewerArgs({ reviewer: "sec", reviewId: "r1" }), ctx);
    expect(result.cardId).not.toBe("a1");
    expect(store.getState().nodes.find((n) => n.id === "a1")?.data.reviewId).toBe("r0");
  });

  it("ne réaffecte pas une carte dev libre du même groupe : un relecteur neuf est créé", () => {
    const base = agentNode("d1", "sec");
    const dev = { ...base, parentId: "g1", data: { ...base.data, personId: "sec", displayName: "sec", assignment: "libre" } } as unknown as BoardNode;
    const { store, ctx } = contextFor([groupNode("g1", "Revue"), dev]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    const result = add.run(reviewerArgs({ reviewer: "sec", reviewId: "r1" }), ctx);
    const nodes = store.getState().nodes;
    expect(result.cardId).not.toBe("d1");
    expect(nodes.find((n) => n.id === "d1")?.data.assignment).toBe("libre");
    expect(nodes.find((n) => n.id === "d1")?.data.reviewId).toBeUndefined();
    expect(nodes.find((n) => n.id === result.cardId)?.data.reviewer).toBe("sec");
  });

  it("refuse un 5e relecteur en mission sur la même review, même réutilisable", () => {
    const missions = ["p1", "p2", "p3", "p4"].map((name, i) => reviewerCard(`m${i}`, name, "r1", "en mission", "g1"));
    const { store, ctx } = contextFor([groupNode("g1", "Revue"), ...missions, reviewerCard("a1", "sec", "r0", "libre", "g1")]);
    const before = store.getState().nodes;
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    expect(() => add.resolve!(reviewerArgs({ reviewer: "sec", reviewId: "r1" }), ctx)).toThrow("Plafond de 4 relecteurs");
    expect(store.getState().nodes).toBe(before);
  });

  it("compte le plafond par review : des relecteurs en mission sur une autre review ne bloquent pas", () => {
    const missions = ["p1", "p2", "p3", "p4"].map((name, i) => reviewerCard(`m${i}`, name, "r0", "en mission", "g1"));
    const { ctx } = contextFor([groupNode("g1", "Revue"), ...missions]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    expect(add.resolve!(reviewerArgs({ reviewer: "sec", reviewId: "r1" }), ctx)).toEqual({ ok: true });
  });

  it("refuse un doublon déjà en mission dans la même review", () => {
    const { ctx } = contextFor([groupNode("g1", "Revue"), reviewerCard("a1", "sec", "r1", "en mission", "g1")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    expect(() => add.resolve!(reviewerArgs({ reviewer: "sec", reviewId: "r1" }), ctx)).toThrow("Reviewer déjà présent");
  });
});

describe("commande add_reviewer, plafond sur un lot", () => {
  it("un lot de 4 add_reviewer ne dépasse pas 4 relecteurs en mission quand une mission existe déjà", () => {
    const base = agentNode("m0", "Pierre");
    const existing = {
      ...base,
      parentId: "g1",
      data: { ...base.data, personId: "pierre", reviewer: "pierre", reviewId: "r1", assignment: "en mission" },
    } as unknown as BoardNode;
    const { store, ctx } = contextFor([groupNode("g1", "Revue"), existing]);
    const names = ["sec", "perf", "louise", "marc"];
    const lot = names.map((name) => ({
      name: "add_reviewer",
      args: reviewerArgs({ reviewer: name, title: name, briefPath: `C:/projet/reviews/r1/briefs/${name}.md` }),
    }));
    const planned = planLot(lot, ctx, { allowInternal: true });
    expect(planned.kind).toBe("ready");
    if (planned.kind !== "ready") return;

    const results = runLot(planned.plan, ctx);

    expect(results.map((r) => r.status)).toEqual(["done", "done", "done", "failed"]);
    expect(store.getState().nodes.filter((n) => n.data.reviewId === "r1" && n.data.assignment === "en mission")).toHaveLength(4);
  });
});

// Chaque écriture « en mission » laisse une ligne dans le journal de la personne.
function appendedLines(): string[] {
  return vi
    .mocked(invoke)
    .mock.calls.filter(([command]) => command === "append_agent_log")
    .map(([, args]) => (args as { text: string }).text);
}

describe("journal des mises en mission", () => {
  beforeEach(() => vi.mocked(invoke).mockClear());

  it("une création de relecteur écrit « en mission (créé) »", async () => {
    const { ctx } = contextFor([groupNode("g1", "Revue")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    add.run(reviewerArgs({ reviewer: "sec", reviewId: "r1" }), ctx);
    await vi.waitFor(() => expect(appendedLines()).toContainEqual(expect.stringContaining("→ en mission (créé, review r1)")));
  });

  it("une réaffectation de relecteur écrit « en mission (réaffecté) »", async () => {
    const libre = { ...agentNode("a1", "Sec"), parentId: "g1", data: { ...agentNode("a1", "Sec").data, personId: "sec", reviewer: "sec", reviewId: "r0", assignment: "libre" } } as unknown as BoardNode;
    const { ctx } = contextFor([groupNode("g1", "Revue"), libre]);
    const add = getCommand<Record<string, string>, ChatContext>("add_reviewer")!;
    add.run(reviewerArgs({ reviewer: "sec", reviewId: "r1" }), ctx);
    await vi.waitFor(() => expect(appendedLines()).toContainEqual(expect.stringContaining("→ en mission (réaffecté, review r1)")));
  });

  it("une création d'orchestrateur écrit « en mission (créé, correction orchestrateur) »", async () => {
    const { ctx } = contextFor([groupNode("g1", "Équipe")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
    add.run({ name: "orch", role: "orchestrateur", brief: "C:/rev/briefs/orchestrateur.md", groupId: "g1", reviewId: "r2", reviewFolder: "C:/projet/reviews/r2" }, ctx);
    await vi.waitFor(() => expect(appendedLines()).toContainEqual(expect.stringContaining("→ en mission (créé, correction orchestrateur)")));
  });

  it("un dev sans worktree est refusé à l'exécution, sans toucher au board", () => {
    const { store, ctx } = contextFor([groupNode("g1", "Équipe Dev")]);
    const add = getCommand<Record<string, string>, ChatContext>("add_correction_agent")!;
    const args = { name: "dev1", role: "dev", brief: "C:/rev/briefs/dev1.md", groupId: "g1", reviewId: "r1", reviewFolder: "C:/projet/reviews/r1" };
    expect(() => add.run(args, ctx)).toThrow("Un agent dev a besoin de son worktree");
    expect(store.getState().nodes.filter((n) => n.type === "agent")).toHaveLength(0);
  });
});
