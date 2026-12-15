import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { createBoardStore, createCard } from "./boardStore";
import { logAgentLine } from "./agentLog";
import { AGENT_NAMES } from "./agentNames";
import { fitGroup, GroupError } from "./groups/groupOps";
import type { BoardNode } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args?: { personId?: string }) =>
    command === "agent_log_path" ? `C:\\logs\\${args?.personId}.log` : undefined,
  ),
}));

const store = createBoardStore("ws-test", "C:\\projet", []);
const { getState, setState } = store;

const imageAsset = {
  file: "a.png",
  format: "png" as const,
  originalName: "photo.png",
  bytes: 10,
  width: 960,
  height: 640,
  addedAt: "2026-01-01T00:00:00.000Z",
};

function seedNodes() {
  setState({
    nodes: [
      { id: "n1", type: "note", position: { x: 0, y: 0 }, data: { title: "A", status: "idle", collapsed: false, body: "" }, selected: true },
      { id: "n2", type: "note", position: { x: 300, y: 0 }, data: { title: "B", status: "idle", collapsed: false, body: "" }, selected: false },
    ],
    past: [],
    future: [],
    clipboard: [],
  });
}

describe("boardStore", () => {
  beforeEach(seedNodes);

  it("ne notifie pas quand les signaux relus sont identiques", () => {
    getState().setSignals({ n1: { state: "waiting", at: 1 } });
    const before = getState().signals;
    getState().setSignals({ n1: { state: "waiting", at: 1 } });
    expect(getState().signals).toBe(before);
  });

  it("garde les signaux hors du board et de l'historique", () => {
    const nodes = getState().nodes;
    getState().setSignals({ n1: { state: "waiting", at: 1 } });
    getState().setSignals({ n2: { state: "running", at: 2 } });

    expect(getState().signals).toEqual({ n2: { state: "running", at: 2 } });
    expect(getState().nodes).toBe(nodes);
    expect(getState().past).toHaveLength(0);
  });

  it("garde l'écran Réglages hors du board et de l'historique", () => {
    const nodes = getState().nodes;
    getState().setSettingsOpen(true);

    expect(getState().settingsOpen).toBe(true);
    expect(getState().nodes).toBe(nodes);
    expect(getState().past).toHaveLength(0);
  });

  it("enregistre l'heure de lancement d'une carte sans toucher aux autres", () => {
    setState({ launchedAt: { n2: 5 } });
    vi.spyOn(Date, "now").mockReturnValue(1234);

    getState().markCardLaunched("n1");

    expect(getState().launchedAt).toEqual({ n1: 1234, n2: 5 });
    vi.restoreAllMocks();
  });

  it("annule et refait un ajout de carte", () => {
    getState().addCard("kanban", { x: 10, y: 10 });
    expect(getState().nodes).toHaveLength(3);

    getState().undo();
    expect(getState().nodes.map((n) => n.id)).toEqual(["n1", "n2"]);

    getState().redo();
    expect(getState().nodes).toHaveLength(3);
  });

  it("donne à un nouvel agent un prénom encore libre sur le board", () => {
    const taken = AGENT_NAMES.filter((name) => name !== "Yuki");
    setState({
      nodes: taken.map((title, i) => ({
        id: `a${i}`,
        type: "agent" as const,
        position: { x: 0, y: 0 },
        width: 560,
        height: 380,
        selected: false,
        data: { title, status: "idle" as const, collapsed: false },
      })),
    });

    const id = getState().addCard("agent", { x: 0, y: 0 });

    const card = getState().nodes.find((n) => n.id === id);
    expect(card?.data.title).toBe("Yuki");
    expect(card?.data.personId).toMatch(/^[a-z0-9-]+$/);
    expect(card?.data.assignment).toBe("libre");
  });

  it("recrute une personne nommée à la création d'un agent", () => {
    const card = createCard("agent", { x: 0, y: 0 });

    expect(card.data.personId).toMatch(/^[a-z0-9-]+$/);
    expect(card.data.displayName).toBe(card.data.title);
    expect(card.data.assignment).toBe("libre");
  });

  it("garde la carte d'un agent en fin de mission, libre et avec ses données (FR-010)", () => {
    setState({
      nodes: [
        { id: "a1", type: "agent", position: { x: 0, y: 0 }, width: 560, height: 380, selected: false, data: { title: "Louise", personId: "louise", assignment: "en mission", status: "running", collapsed: false } },
      ],
    });

    getState().updateCard("a1", { assignment: "libre" });

    expect(getState().nodes.find((n) => n.id === "a1")?.data).toMatchObject({ title: "Louise", personId: "louise", assignment: "libre" });
  });

  it("ne recrute pas un prénom ni un personId déjà pris par un agent existant", () => {
    const existing = {
      id: "a1",
      type: "agent",
      position: { x: 0, y: 0 },
      width: 560,
      height: 380,
      selected: false,
      data: { title: "Louise", personId: "hugo", status: "idle", collapsed: false },
    } as unknown as BoardNode;
    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0);

    try {
      const card = createCard("agent", { x: 0, y: 0 }, [existing]);

      expect(card.data.title).toBe("Hugo");
      expect(card.data.personId).toBe("hugo-2");
    } finally {
      randomSpy.mockRestore();
    }
  });

  it("ajoute « 2 » au prénom et au personId quand tous les prénoms sont pris", () => {
    const taken = AGENT_NAMES.map((name) => ({
      id: name,
      type: "agent",
      position: { x: 0, y: 0 },
      width: 560,
      height: 380,
      selected: false,
      data: { title: name, status: "idle", collapsed: false },
    })) as unknown as BoardNode[];

    const card = createCard("agent", { x: 0, y: 0 }, taken);

    expect(card.data.title).toMatch(/^\S+ 2$/);
    expect(AGENT_NAMES).toContain(card.data.title.slice(0, -2));
    expect(card.data.personId).toMatch(/^[a-z]+-2$/);
  });

  it("colle les cartes sélectionnées avec de nouveaux ids et les sélectionne", () => {
    getState().copySelected();
    getState().paste();

    const { nodes } = getState();
    expect(nodes).toHaveLength(3);
    const pasted = nodes[2];
    expect(pasted.id).not.toBe("n1");
    expect(pasted.position).toEqual({ x: 40, y: 40 });
    expect(pasted.selected).toBe(true);
    expect(nodes[1].selected).toBe(false);
  });

  it("réorganise le workspace de façon annulable", () => {
    const sized = (id: string, position: { x: number; y: number }) => ({
      id,
      type: "note" as const,
      position,
      width: 300,
      height: 200,
      data: { title: id, status: "idle" as const, collapsed: false, body: "" },
      selected: false,
    });
    setState({ nodes: [sized("n1", { x: 0, y: 0 }), sized("n2", { x: 900, y: 500 })] });

    expect(getState().reorganizeWorkspace()).toBe(true);
    const [a, b] = getState().nodes;
    expect(a.position).not.toEqual(b.position);

    getState().undo();
    expect(getState().nodes[1].position).toEqual({ x: 900, y: 500 });
  });

  it("réorganise sans tenir compte des cartes rapport masquées", () => {
    const note = (id: string, position: { x: number; y: number }) => ({
      id,
      type: "note" as const,
      position,
      width: 300,
      height: 200,
      data: { title: id, status: "idle" as const, collapsed: false, body: "" },
      selected: false,
    });
    const hidden = { ...note("r1", { x: 5000, y: 5000 }), type: "pr-report" } as unknown as BoardNode;

    setState({ nodes: [note("n1", { x: 0, y: 0 }), note("n2", { x: 900, y: 500 })] });
    getState().reorganizeWorkspace();
    const alone = getState().nodes.map((n) => n.position);

    setState({ nodes: [note("n1", { x: 0, y: 0 }), note("n2", { x: 900, y: 500 }), hidden] });
    getState().reorganizeWorkspace();
    const [a, b, r] = getState().nodes;

    expect([a.position, b.position]).toEqual(alone);
    expect(r.position).toEqual({ x: 5000, y: 5000 });
  });

  it("ne réorganise pas un workspace déjà disposé", () => {
    getState().reorganizeWorkspace();
    const historyLength = getState().past.length;

    expect(getState().reorganizeWorkspace()).toBe(false);
    expect(getState().past).toHaveLength(historyLength);
  });

  it("supprime seulement la sélection, de façon annulable", () => {
    getState().deleteSelected();
    expect(getState().nodes.map((n) => n.id)).toEqual(["n2"]);

    getState().undo();
    expect(getState().nodes.map((n) => n.id)).toEqual(["n1", "n2"]);
  });

  it("ajoute une carte image sélectionnée avec son asset", () => {
    const asset = {
      file: "a.png",
      format: "png" as const,
      originalName: "photo.png",
      bytes: 10,
      width: 960,
      height: 640,
      addedAt: "2026-01-01T00:00:00.000Z",
    };
    const id = getState().addImageCard(asset, { x: 5, y: 6 }, { width: 480, height: 320 });

    const card = getState().nodes[2];
    expect(card).toMatchObject({
      id,
      type: "image",
      position: { x: 5, y: 6 },
      width: 480,
      height: 320,
      selected: true,
      data: { title: "photo.png", status: "idle", image: asset },
    });
    expect(getState().nodes[0].selected).toBe(false);
  });

  it("remplace l'image d'une carte sans changer sa position ni sa taille, de façon annulable", () => {
    const asset = {
      file: "a.png",
      format: "png" as const,
      originalName: "photo.png",
      bytes: 10,
      width: 960,
      height: 640,
      addedAt: "2026-01-01T00:00:00.000Z",
    };
    const id = getState().addImageCard(asset, { x: 5, y: 6 }, { width: 480, height: 320 });
    const replacement = { ...asset, file: "b.png", originalName: "autre.png", bytes: 20 };

    getState().replaceImage(id, replacement);
    expect(getState().nodes[2]).toMatchObject({
      position: { x: 5, y: 6 },
      width: 480,
      height: 320,
      data: { title: "autre.png", image: replacement },
    });

    getState().undo();
    expect(getState().nodes[2].data.image).toEqual(asset);
  });

  it("ajoute un module issues ou pulls avec son filtre ouvert, de façon annulable", () => {
    const pullsId = getState().addGithubCard("pulls", null, { x: 5, y: 6 });
    expect(getState().nodes[2]).toMatchObject({
      id: pullsId,
      type: "pulls",
      position: { x: 5, y: 6 },
      selected: true,
      data: { title: "Pull requests", status: "idle", github: { repo: null, state: "open" } },
    });

    const issuesId = getState().addGithubCard("issues", { owner: "jm-parent", repo: "Swarmify" });
    expect(getState().nodes[3]).toMatchObject({
      id: issuesId,
      type: "issues",
      data: { title: "Issues", github: { repo: { owner: "jm-parent", repo: "Swarmify" }, state: "open" } },
    });

    getState().undo();
    expect(getState().nodes).toHaveLength(3);
  });

  it("refuse un second module du même type sans toucher à l'état ni à l'historique, et le rajoute après suppression", () => {
    const issuesId = getState().addGithubCard("issues", null);
    expect(issuesId).not.toBeNull();
    const nodes = getState().nodes;
    const pastLength = getState().past.length;

    expect(getState().addGithubCard("issues", null)).toBeNull();
    expect(getState().nodes).toBe(nodes);
    expect(getState().past).toHaveLength(pastLength);

    expect(getState().addGithubCard("pulls", null)).not.toBeNull();

    getState().removeCard(issuesId as string);
    expect(getState().addGithubCard("issues", null)).not.toBeNull();
  });

  it("change le repo d'un module GitHub sans toucher à son filtre ni à sa position", () => {
    setState({
      nodes: [
        ...getState().nodes,
        {
          id: "gh",
          type: "issues",
          position: { x: 40, y: 80 },
          width: 380,
          height: 420,
          selected: false,
          data: { title: "Issues", status: "idle", collapsed: false, github: { repo: null, state: "closed" } },
        },
      ],
    });

    getState().setGithubRepo("gh", { owner: "jm-parent", repo: "Swarmify" });

    expect(getState().nodes[2]).toMatchObject({
      position: { x: 40, y: 80 },
      width: 380,
      height: 420,
      data: { github: { repo: { owner: "jm-parent", repo: "Swarmify" }, state: "closed" } },
    });
  });

  it("change le filtre d'état d'un module GitHub sans toucher à son repo, à sa position ni à l'historique", () => {
    setState({
      nodes: [
        ...getState().nodes,
        {
          id: "gh",
          type: "pulls",
          position: { x: 40, y: 80 },
          width: 380,
          height: 420,
          selected: false,
          data: { title: "Pull requests", status: "idle", collapsed: false, github: { repo: { owner: "jm-parent", repo: "Swarmify" }, state: "open" } },
        },
        { id: "plain", type: "note", position: { x: 7, y: 8 }, data: { title: "C", status: "idle", collapsed: false, body: "" }, selected: false },
      ],
    });
    const pastLength = getState().past.length;
    const plain = getState().nodes[3];

    getState().setGithubState("gh", "closed");

    expect(getState().nodes[2]).toMatchObject({
      position: { x: 40, y: 80 },
      width: 380,
      height: 420,
      data: { github: { repo: { owner: "jm-parent", repo: "Swarmify" }, state: "closed" } },
    });
    expect(getState().nodes[3]).toBe(plain);
    expect(getState().past).toHaveLength(pastLength);
  });

  it("annule l'ajout d'une carte image", () => {
    getState().addImageCard(imageAsset, { x: 5, y: 6 }, { width: 480, height: 320 });
    expect(getState().nodes).toHaveLength(3);

    getState().undo();
    expect(getState().nodes.map((n) => n.id)).toEqual(["n1", "n2"]);
  });

  it("restaure une carte image supprimée avec son image intacte", () => {
    const id = getState().addImageCard(imageAsset, { x: 5, y: 6 }, { width: 480, height: 320 });
    getState().deleteSelected();
    expect(getState().nodes.map((n) => n.id)).toEqual(["n1", "n2"]);

    getState().undo();
    expect(getState().nodes[2]).toMatchObject({ id, data: { image: imageAsset } });
  });

  it("remplace l'asset d'une carte sans ajouter de point d'annulation", () => {
    const id = getState().addImageCard(imageAsset, { x: 5, y: 6 }, { width: 480, height: 320 });
    const pastLength = getState().past.length;
    const copy = { ...imageAsset, file: "copie.png", bytes: 20 };

    getState().patchImageAsset(id, imageAsset.file, copy);

    expect(getState().past).toHaveLength(pastLength);
    expect(getState().nodes[2]).toMatchObject({ position: { x: 5, y: 6 }, width: 480, height: 320, data: { image: copy } });
  });

  it("ignore le patch d'une carte absente", () => {
    getState().addImageCard(imageAsset, { x: 5, y: 6 }, { width: 480, height: 320 });
    const before = getState().nodes;
    const pastLength = getState().past.length;

    getState().patchImageAsset("absente", imageAsset.file, { ...imageAsset, file: "copie.png" });

    expect(getState().nodes).toBe(before);
    expect(getState().past).toHaveLength(pastLength);
  });

  it("annule un collage d'image en retirant la copie et garde l'original", () => {
    getState().addImageCard(imageAsset, { x: 5, y: 6 }, { width: 480, height: 320 });
    const before = getState().nodes;
    getState().copySelected();

    const [pastedId] = getState().paste();
    getState().patchImageAsset(pastedId, imageAsset.file, { ...imageAsset, file: "copie.png" });
    expect(getState().nodes).toHaveLength(4);

    getState().undo();
    expect(getState().nodes).toEqual(before);
    expect(getState().nodes[2].data.image).toEqual(imageAsset);
  });

  it("met la copie dans le point d'annulation pris entre le collage et la copie", () => {
    getState().addImageCard(imageAsset, { x: 5, y: 6 }, { width: 480, height: 320 });
    getState().copySelected();
    const [pastedId] = getState().paste();
    getState().addCard("note", { x: 900, y: 0 });
    const copy = { ...imageAsset, file: "copie.png" };

    getState().patchImageAsset(pastedId, imageAsset.file, copy);
    getState().undo();

    expect(getState().nodes.find((n) => n.id === pastedId)?.data.image).toEqual(copy);
  });

  it("met la copie dans l'état refait après un collage annulé avant la fin de la copie", () => {
    getState().addImageCard(imageAsset, { x: 5, y: 6 }, { width: 480, height: 320 });
    getState().copySelected();
    const [pastedId] = getState().paste();
    getState().addCard("note", { x: 900, y: 0 });
    const copy = { ...imageAsset, file: "copie.png" };

    getState().undo();
    getState().patchImageAsset(pastedId, imageAsset.file, copy);
    getState().redo();

    expect(getState().nodes.find((n) => n.id === pastedId)?.data.image).toEqual(copy);
  });

  it("met la copie dans le collage annulé qui reste dans le futur", () => {
    getState().addImageCard(imageAsset, { x: 5, y: 6 }, { width: 480, height: 320 });
    getState().copySelected();
    const [pastedId] = getState().paste();
    const copy = { ...imageAsset, file: "copie.png" };

    getState().undo();
    expect(getState().nodes.some((n) => n.id === pastedId)).toBe(false);
    getState().patchImageAsset(pastedId, imageAsset.file, copy);
    getState().redo();

    expect(getState().nodes.find((n) => n.id === pastedId)?.data.image).toEqual(copy);
  });

  it("ne touche pas à l'état refait quand la copie finit après un remplacement annulé", () => {
    getState().addImageCard(imageAsset, { x: 5, y: 6 }, { width: 480, height: 320 });
    getState().copySelected();
    const [pastedId] = getState().paste();
    const replacement = { ...imageAsset, file: "b.png", originalName: "autre.png", bytes: 20 };
    getState().replaceImage(pastedId, replacement);

    getState().undo();
    getState().patchImageAsset(pastedId, imageAsset.file, { ...imageAsset, file: "copie.png" });
    getState().redo();

    expect(getState().nodes.find((n) => n.id === pastedId)?.data.image).toEqual(replacement);
  });

  it("ne crée pas de point d'annulation quand la carte n'existe plus", () => {
    const asset = {
      file: "b.png",
      format: "png" as const,
      originalName: "autre.png",
      bytes: 20,
      width: 960,
      height: 640,
      addedAt: "2026-01-01T00:00:00.000Z",
    };
    getState().replaceImage("absente", asset);

    expect(getState().past).toEqual([]);
    expect(getState().nodes.map((n) => n.id)).toEqual(["n1", "n2"]);
  });

  it("supprimer un cadre sélectionné garde ses membres à leur position absolue", () => {
    setState({
      nodes: [
        { id: "g1", type: "group", position: { x: 500, y: 300 }, width: 600, height: 440, selected: true, data: { title: "G", status: "idle", collapsed: false, group: { role: "general", minSize: { width: 600, height: 440 } } } },
        { id: "a1", type: "agent", parentId: "g1", position: { x: 100, y: 100 }, width: 560, height: 380, selected: false, data: { title: "A", status: "running", collapsed: false } },
      ],
    });

    getState().deleteSelected();

    expect(getState().nodes).toEqual([
      expect.objectContaining({ id: "a1", position: { x: 600, y: 400 } }),
    ]);
    expect(getState().nodes[0].parentId).toBeUndefined();
  });

  it("annuler la suppression d'un cadre restaure le cadre et ses membres", () => {
    setState({
      nodes: [
        { id: "g1", type: "group", position: { x: 500, y: 300 }, width: 600, height: 440, selected: true, data: { title: "G", status: "idle", collapsed: false, group: { role: "general", minSize: { width: 600, height: 440 } } } },
        { id: "a1", type: "agent", parentId: "g1", position: { x: 100, y: 100 }, width: 560, height: 380, selected: false, data: { title: "A", status: "idle", collapsed: false } },
      ],
    });

    getState().deleteSelected();
    getState().undo();

    expect(getState().nodes.map((n) => n.id)).toEqual(["g1", "a1"]);
    expect(getState().nodes[1].parentId).toBe("g1");
  });

  it("annule une création de groupe en une seule étape", () => {
    const id = getState().createGroup({ position: { x: 0, y: 0 } });
    expect(getState().nodes.some((n) => n.id === id)).toBe(true);

    getState().undo();

    expect(getState().nodes.map((n) => n.id)).toEqual(["n1", "n2"]);
  });

  it("refuse un renommage vide sans créer de point d'annulation", () => {
    const id = getState().createGroup({ position: { x: 0, y: 0 } });
    const pastBefore = getState().past.length;

    expect(() => getState().renameGroup(id, "   ")).toThrow(GroupError);

    expect(getState().past.length).toBe(pastBefore);
    expect(getState().nodes.find((n) => n.id === id)?.data.title).toBe("Nouveau groupe");
  });

  it("colle un agent membre sans groupe, à sa position absolue, et ne copie pas le cadre", () => {
    setState({
      nodes: [
        { id: "g1", type: "group", position: { x: 500, y: 300 }, width: 600, height: 440, selected: true, data: { title: "G", status: "idle", collapsed: false, group: { role: "general", minSize: { width: 600, height: 440 } } } },
        { id: "a1", type: "agent", parentId: "g1", position: { x: 100, y: 100 }, width: 560, height: 380, selected: true, data: { title: "A", status: "idle", collapsed: false } },
      ],
    });

    getState().copySelected();
    const [pastedId] = getState().paste();

    const pasted = getState().nodes.find((n) => n.id === pastedId);
    expect(pasted?.parentId).toBeUndefined();
    expect(pasted?.position).toEqual({ x: 640, y: 440 });
    expect(getState().nodes.some((n) => n.type === "group" && n.id !== "g1")).toBe(false);
    expect(getState().clipboard.map((n) => n.type)).toEqual(["agent"]);
  });

  it("supprimer un cadre et ses agents sélectionnés garde les agents", () => {
    setState({
      nodes: [
        { id: "g1", type: "group", position: { x: 0, y: 0 }, width: 600, height: 440, selected: true, data: { title: "G", status: "idle", collapsed: false, group: { role: "general", minSize: { width: 600, height: 440 } } } },
        { id: "a1", type: "agent", parentId: "g1", position: { x: 100, y: 100 }, width: 560, height: 380, selected: true, data: { title: "A", status: "running", collapsed: false } },
      ],
    });

    getState().deleteSelected();

    expect(getState().nodes.map((n) => n.id)).toEqual(["a1"]);
    expect(getState().nodes[0].selected).toBe(false);
    expect(getState().nodes[0].parentId).toBeUndefined();
  });

  it("supprimer un agent membre réduit le cadre à sa boîte", () => {
    const base: BoardNode[] = [
      { id: "g1", type: "group", position: { x: 0, y: 0 }, width: 600, height: 440, data: { title: "G", status: "idle", collapsed: false, group: { role: "general", minSize: { width: 600, height: 440 } } } },
      { id: "a1", type: "agent", parentId: "g1", position: { x: 100, y: 100 }, width: 560, height: 380, data: { title: "A", status: "idle", collapsed: false } },
      { id: "a2", type: "agent", parentId: "g1", position: { x: 900, y: 100 }, width: 560, height: 380, selected: true, data: { title: "B", status: "idle", collapsed: false } },
    ];
    setState({ nodes: fitGroup(base, "g1") });

    getState().deleteSelected();

    expect(getState().nodes.find((n) => n.id === "g1")?.width).toBe(608);
  });

  it("redimensionner un agent membre fait grandir son cadre", () => {
    const base: BoardNode[] = [
      { id: "g1", type: "group", position: { x: 0, y: 0 }, width: 600, height: 440, data: { title: "G", status: "idle", collapsed: false, group: { role: "general", minSize: { width: 600, height: 440 } } } },
      { id: "a1", type: "agent", parentId: "g1", position: { x: 100, y: 100 }, width: 560, height: 380, data: { title: "A", status: "idle", collapsed: false } },
    ];
    const fitted = fitGroup(base, "g1");
    setState({ nodes: fitted.map((n) => (n.id === "a1" ? { ...n, width: 900 } : n)) });

    getState().refitGroupOf("a1");

    expect(getState().nodes.find((n) => n.id === "g1")?.width).toBe(948);
  });

  it("crée un groupe avec son nom et son rôle en une seule étape", () => {
    const id = getState().createGroup({ name: "Backend", role: "backend", position: { x: 0, y: 0 } });

    const created = getState().nodes.find((n) => n.id === id);
    expect(created?.data.title).toBe("Backend");
    expect(created?.data.group?.role).toBe("backend");
    expect(getState().past).toHaveLength(1);
  });

  it("ajoute un agent à un groupe et le range en une seule étape", () => {
    const groupId = getState().createGroup({ position: { x: 0, y: 0 } });
    const before = getState().past.length;

    const agentId = getState().addNewAgentToGroup(groupId);

    const agent = getState().nodes.find((n) => n.id === agentId);
    expect(agent?.parentId).toBe(groupId);
    expect(getState().past).toHaveLength(before + 1);
  });

  it("crée un groupe avec ses agents, chacun avec son CLI, en une seule étape", () => {
    const before = getState().past.length;

    const groupId = getState().createGroupWithAgents({
      name: "Équipe",
      role: "testers",
      position: { x: 0, y: 0 },
      presets: ["copilot", "claude"],
    });

    const members = getState().nodes.filter((n) => n.parentId === groupId);
    expect(members.map((m) => m.data.terminal?.preset).sort()).toEqual(["claude", "copilot"]);
    expect(getState().past).toHaveLength(before + 1);
  });

  it("un agent qui entre dans un groupe y est rangé directement", () => {
    setState({
      nodes: [
        { id: "g1", type: "group", position: { x: 0, y: 0 }, width: 600, height: 440, data: { title: "G", status: "idle", group: { role: "general", minSize: { width: 600, height: 440 } } } },
        { id: "a1", type: "agent", position: { x: 100, y: 100 }, width: 560, height: 380, data: { title: "A", status: "idle" } },
      ] as BoardNode[],
    });

    getState().settleMembership(["a1"]);

    const agent = getState().nodes.find((n) => n.id === "a1");
    expect(agent?.parentId).toBe("g1");
    expect(agent?.position).toEqual({ x: 24, y: 24 });
  });

  it("supprimer un groupe libère ses agents sans les supprimer, de façon annulable", () => {
    const groupId = getState().createGroupWithAgents({
      name: "G",
      role: "general",
      position: { x: 0, y: 0 },
      presets: ["copilot", "claude"],
    });
    setState({ nodes: getState().nodes.map((n) => (n.id === groupId ? { ...n, selected: true } : n)) });

    getState().deleteSelected();
    expect(getState().nodes.some((n) => n.id === groupId)).toBe(false);
    expect(getState().nodes.filter((n) => n.type === "agent")).toHaveLength(2);
    expect(getState().nodes.some((n) => n.parentId === groupId)).toBe(false);

    getState().undo();
    expect(getState().nodes.filter((n) => n.parentId === groupId)).toHaveLength(2);
  });

  it("supprimer un groupe avec ses agents retire aussi les agents, de façon annulable", () => {
    const groupId = getState().createGroupWithAgents({
      name: "G",
      role: "general",
      position: { x: 0, y: 0 },
      presets: ["copilot", "claude"],
    });
    setState({ nodes: getState().nodes.map((n) => (n.id === groupId ? { ...n, selected: true } : n)) });

    getState().deleteSelected(true);
    expect(getState().nodes.filter((n) => n.type === "agent")).toHaveLength(0);
    expect(getState().nodes.some((n) => n.id === groupId)).toBe(false);

    getState().undo();
    expect(getState().nodes.filter((n) => n.parentId === groupId)).toHaveLength(2);
  });

  it("un groupe vide à taille minimale nulle garde sa taille par défaut", () => {
    const [group] = fitGroup(
      [{ id: "g1", type: "group", position: { x: 0, y: 0 }, width: 0, height: 0, data: { title: "G", status: "idle", collapsed: false, group: { role: "general", minSize: { width: 0, height: 0 } } } }],
      "g1",
    );
    expect(group).toMatchObject({ width: 600, height: 440 });
  });

  it("efface le journal d'une personne retirée avec sa carte, sauf si une autre carte porte encore son personId", async () => {
    const leo = createCard("agent", { x: 0, y: 0 });
    const twin = { ...createCard("agent", { x: 600, y: 0 }), data: { ...leo.data, title: "Léo bis" } };
    const other = createCard("agent", { x: 1200, y: 0 }, [leo]);
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    vi.mocked(invoke).mockClear();
    setState({ nodes: [leo, other] });
    getState().removeCard(leo.id);
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("delete_agent_log", { path: `C:\\logs\\${leo.data.personId}.log` }),
    );

    vi.mocked(invoke).mockClear();
    setState({ nodes: [leo, twin] });
    getState().removeCard(leo.id);
    await flush();
    expect(invoke).not.toHaveBeenCalledWith("delete_agent_log", expect.anything());
  });

  it("efface le journal d'un agent supprimé par la sélection du board", async () => {
    const leo = createCard("agent", { x: 0, y: 0 });

    vi.mocked(invoke).mockClear();
    setState({ nodes: [{ ...leo, selected: true }] });
    getState().deleteSelected();
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("delete_agent_log", { path: `C:\\logs\\${leo.data.personId}.log` }),
    );
  });

  it("garde le journal d'un membre libéré par la suppression de son cadre", async () => {
    const leo = createCard("agent", { x: 0, y: 0 });
    const group = { id: "g1", type: "group", position: { x: 0, y: 0 }, width: 600, height: 440, data: { title: "G", status: "idle", collapsed: false, group: { role: "general", minSize: { width: 600, height: 440 } } } } as unknown as BoardNode;
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    vi.mocked(invoke).mockClear();
    setState({ nodes: [group, { ...leo, parentId: "g1" }] });
    getState().deleteGroup("g1");
    await flush();
    expect(getState().nodes.find((n) => n.id === leo.id)).toBeDefined();
    expect(getState().nodes.find((n) => n.id === leo.id)?.parentId).toBeUndefined();
    expect(invoke).not.toHaveBeenCalledWith("delete_agent_log", expect.anything());
  });

  it("rétablit le journal d'une carte restaurée par annulation", async () => {
    const leo = createCard("agent", { x: 0, y: 0 });

    vi.mocked(invoke).mockClear();
    setState({ nodes: [leo] });
    getState().removeCard(leo.id);
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("delete_agent_log", { path: `C:\\logs\\${leo.data.personId}.log` }),
    );
    getState().undo();

    vi.mocked(invoke).mockClear();
    logAgentLine("ws-test", leo.data.personId as string, "x");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("append_agent_log", expect.anything()));
  });

  it("réactive le journal d'un agent collé après sa suppression", async () => {
    const leo = createCard("agent", { x: 0, y: 0 });

    setState({ nodes: [{ ...leo, selected: true }] });
    getState().copySelected();
    getState().removeCard(leo.id);
    getState().paste();

    vi.mocked(invoke).mockClear();
    logAgentLine("ws-test", leo.data.personId as string, "x");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("append_agent_log", expect.anything()));
  });

  it("oublie de nouveau le journal d'une carte retirée par rétablissement", async () => {
    const leo = createCard("agent", { x: 0, y: 0 });

    setState({ nodes: [leo] });
    getState().removeCard(leo.id);
    getState().undo();

    vi.mocked(invoke).mockClear();
    getState().redo();
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("delete_agent_log", { path: `C:\\logs\\${leo.data.personId}.log` }),
    );
  });
});
