import { describe, expect, it } from "vitest";
import { dedupeGithubModules, parseBoard, serializeBoard } from "./boardFile";
import type { BoardNode } from "./types";

const node: BoardNode = {
  id: "k1",
  type: "kanban",
  position: { x: 10, y: 20 },
  width: 280,
  height: 260,
  selected: true,
  data: {
    title: "Tâches",
    status: "idle",
    collapsed: false,
    items: [{ id: "i1", text: "Socle", done: true }],
  },
};

describe("boardFile", () => {
  it("restaure les cartes sans l'état de sélection", () => {
    const [restored] = parseBoard(serializeBoard([node]));
    expect(restored).toEqual({ ...node, selected: false });
  });

  it("restaure un groupe et le parentId de son membre", () => {
    const group: BoardNode = {
      id: "g1",
      type: "group",
      position: { x: 0, y: 0 },
      width: 600,
      height: 440,
      data: { title: "Testers", status: "idle", collapsed: false, group: { role: "testers", minSize: { width: 600, height: 440 } } },
    };
    const member: BoardNode = {
      id: "a1",
      type: "agent",
      position: { x: 24, y: 24 },
      width: 560,
      height: 380,
      parentId: "g1",
      data: { title: "Agent", status: "idle", collapsed: false, terminal: { shell: "powershell", preset: "copilot", cwd: "", sessionId: "s1" } },
    };
    const restored = parseBoard(serializeBoard([group, member]));
    expect(restored).toEqual([
      { ...group, selected: false },
      { ...member, selected: false },
    ]);
  });

  it("restaure un groupe dont le minimum manuel a été remis à 0", () => {
    const group = { id: "g1", type: "group", position: { x: 0, y: 0 }, width: 600, height: 120, data: { title: "G", status: "idle", collapsed: false, group: { role: "general", minSize: { width: 0, height: 0 } } } };
    const [restored] = parseBoard(JSON.stringify({ version: 1, nodes: [group] }));
    expect(restored.data.group).toEqual({ role: "general", minSize: { width: 0, height: 0 } });
  });

  it("refuse un parentId qui ne pointe vers aucun groupe", () => {
    const member = { ...node, id: "a1", type: "agent", parentId: "absent", data: { ...node.data, terminal: { sessionId: "s1" } } };
    expect(() => parseBoard(JSON.stringify({ version: 1, nodes: [member] }))).toThrow("invalide");
  });

  it("refuse un groupe au rôle inconnu", () => {
    const group = { id: "g1", type: "group", position: { x: 0, y: 0 }, width: 600, height: 440, data: { title: "G", status: "idle", group: { role: "boss", minSize: { width: 600, height: 440 } } } };
    expect(() => parseBoard(JSON.stringify({ version: 1, nodes: [group] }))).toThrow("invalide");
  });

  it("refuse un parentId posé sur un groupe", () => {
    const group = { id: "g2", type: "group", parentId: "g1", position: { x: 0, y: 0 }, width: 600, height: 440, data: { title: "G", status: "idle", group: { role: "general", minSize: { width: 600, height: 440 } } } };
    expect(() => parseBoard(JSON.stringify({ version: 1, nodes: [group] }))).toThrow("invalide");
  });

  it("garde le format de la version 1 quand il n'y a pas de groupe", () => {
    expect(serializeBoard([node])).not.toContain("parentId");
  });

  it("n'écrit jamais une carte pr-report dans board.json", () => {
    const report: BoardNode = { ...node, id: "r1", type: "pr-report" };
    const stored = JSON.parse(serializeBoard([node, report])) as { nodes: { id: string }[] };
    expect(stored.nodes.map((n) => n.id)).toEqual(["k1"]);
  });

  it("remet un groupe en tête quand le fichier le place après ses membres", () => {
    const group = { id: "g1", type: "group", position: { x: 0, y: 0 }, width: 600, height: 440, data: { title: "G", status: "idle", group: { role: "general", minSize: { width: 600, height: 440 } } } };
    const member = { id: "a1", type: "agent", parentId: "g1", position: { x: 24, y: 24 }, width: 560, height: 380, data: { title: "A", status: "idle", terminal: { sessionId: "s1" } } };
    const [first] = parseBoard(JSON.stringify({ version: 1, nodes: [member, group] }));
    expect(first.id).toBe("g1");
  });

  it("refuse un fichier d'une autre version", () => {
    expect(() => parseBoard(JSON.stringify({ version: 2, nodes: [] }))).toThrow("version");
  });

  it("refuse une carte dont le type est inconnu", () => {
    const text = JSON.stringify({ version: 1, nodes: [{ ...node, type: "web" }] });
    expect(() => parseBoard(text)).toThrow("invalide");
  });

  it("accepte une carte image valide", () => {
    const image: BoardNode = {
      id: "img1",
      type: "image",
      position: { x: 0, y: 0 },
      width: 480,
      height: 360,
      data: {
        title: "logo.svg",
        status: "idle",
        collapsed: false,
        image: {
          file: "0b1c2d3e-4f50-4617-8899-aabbccddeeff.svg",
          format: "svg",
          originalName: "logo.svg",
          bytes: 1024,
          width: 480,
          height: 360,
          addedAt: "2026-11-26T08:00:00.000Z",
        },
      },
    };
    const [restored] = parseBoard(serializeBoard([image]));
    expect(restored.data.image).toEqual(image.data.image);
  });

  it("refuse une carte image sans fichier image valide", () => {
    const image = {
      id: "img1",
      type: "image",
      position: { x: 0, y: 0 },
      data: { title: "logo", status: "idle", image: { format: "png", width: 10, height: 10 } },
    };
    const text = JSON.stringify({ version: 1, nodes: [image] });
    expect(() => parseBoard(text)).toThrow("invalide");
  });

  const UUID = "0b1c2d3e-4f50-4617-8899-aabbccddeeff";

  const imageText = (patch: Record<string, unknown>) => {
    const base = {
      id: "img1",
      type: "image",
      position: { x: 0, y: 0 },
      data: {
        title: "logo",
        status: "idle",
        image: {
          file: `${UUID}.png`,
          format: "png",
          originalName: "logo.png",
          bytes: 1024,
          width: 10,
          height: 10,
          addedAt: "2026-11-26T08:00:00.000Z",
          ...patch,
        },
      },
    };
    return JSON.stringify({ version: 1, nodes: [base] });
  };

  it.each([
    ["bytes à 0", { bytes: 0 }],
    ["bytes au-dessus de 20 Mo", { bytes: 20971521 }],
    ["bytes non numérique", { bytes: "1024" }],
    ["originalName non textuel", { originalName: 42 }],
    ["addedAt non textuel", { addedAt: 1700000000 }],
  ])("refuse une carte image avec %s", (_label, patch) => {
    expect(() => parseBoard(imageText(patch))).toThrow("invalide");
  });

  it("accepte une carte image à exactement 20 Mo", () => {
    expect(parseBoard(imageText({ bytes: 20971520 }))).toHaveLength(1);
  });

  it.each([
    ["un chemin relatif", `../${UUID}.png`],
    ["un sous-dossier", `a/${UUID}.png`],
    ["une extension non autorisée", `${UUID}.exe`],
    ["l'extension .jpeg", `${UUID}.jpeg`],
  ])("refuse un fichier image avec %s", (_label, file) => {
    expect(() => parseBoard(imageText({ file }))).toThrow("invalide");
  });

  it("refuse un format hors énumération", () => {
    expect(() => parseBoard(imageText({ format: "bmp" }))).toThrow("invalide");
  });

  it("refuse une largeur nulle", () => {
    expect(() => parseBoard(imageText({ width: 0 }))).toThrow("invalide");
  });

  it("accepte un fichier .jpg au format jpeg", () => {
    const [restored] = parseBoard(imageText({ file: `${UUID}.jpg`, format: "jpeg" }));
    expect(restored.data.image?.file).toBe(`${UUID}.jpg`);
  });

  it("ramène un board replié par une ancienne version à une carte dépliée", () => {
    const [restored] = parseBoard(JSON.stringify({ version: 1, nodes: [{ ...node, data: { ...node.data, collapsed: true } }] }));
    expect(restored.data.collapsed).toBe(false);
  });

  it.each(["running", "active", "waiting"] as const)(
    "recharge une carte au statut %s en idle (FR-009)",
    (status) => {
      const text = serializeBoard([{ ...node, data: { ...node.data, status } }]);
      expect(text).toContain(`"status": "${status}"`);
      const [restored] = parseBoard(text);
      expect(restored.data.status).toBe("idle");
    },
  );

  const githubText = (github: unknown, type = "issues") =>
    JSON.stringify({
      version: 1,
      nodes: [{ id: "gh1", type, position: { x: 0, y: 0 }, data: { title: "Issues", status: "idle", github } }],
    });

  it.each(["issues", "pulls"])("accepte un module GitHub %s avec un repo saisi", (type) => {
    const github = { repo: { owner: "jm-parent", repo: "Swarmify" }, state: "closed" };
    const [restored] = parseBoard(githubText(github, type));
    expect(restored.type).toBe(type);
    expect(restored.data.github).toEqual(github);
  });

  it.each(["open", "closed", "all"])("accepte le filtre d'état %s sans repo", (state) => {
    const [restored] = parseBoard(githubText({ repo: null, state }));
    expect(restored.data.github).toEqual({ repo: null, state });
  });

  it.each<[string, unknown]>([
    ["un state hors énumération", { repo: null, state: "merged" }],
    ["un state absent", { repo: null }],
    ["un owner vide", { repo: { owner: "", repo: "Swarmify" }, state: "open" }],
    ["un nom de repo vide", { repo: { owner: "jm-parent", repo: "" }, state: "open" }],
    ["un repo sous forme de chaîne", { repo: "jm-parent/Swarmify", state: "open" }],
    ["un objet github absent", undefined],
  ])("refuse un module GitHub avec %s", (_label, github) => {
    expect(() => parseBoard(githubText(github))).toThrow("invalide");
  });

  it("restaure un module issues avec repo et un module pulls sans repo, filtre et position conservés", () => {
    const issues: BoardNode = {
      id: "gh1",
      type: "issues",
      position: { x: 40, y: 80 },
      width: 380,
      height: 420,
      data: { title: "Issues", status: "idle", collapsed: false, github: { repo: { owner: "jm-parent", repo: "Swarmify" }, state: "closed" } },
    };
    const pulls: BoardNode = {
      id: "gh2",
      type: "pulls",
      position: { x: 460, y: 80 },
      width: 380,
      height: 420,
      data: { title: "Pull requests", status: "idle", collapsed: false, github: { repo: null, state: "open" } },
    };
    expect(parseBoard(serializeBoard([issues, pulls]))).toEqual([
      { ...issues, selected: false },
      { ...pulls, selected: false },
    ]);
  });

  it.each(["issues", "pulls"] as const)("garde le premier module GitHub %s et écarte le doublon sans erreur", (type) => {
    const github = (id: string, state: "open" | "closed" | "all"): BoardNode => ({
      id,
      type,
      position: { x: 0, y: 0 },
      data: { title: id, status: "idle", collapsed: false, github: { repo: null, state } },
    });
    const restored = parseBoard(JSON.stringify({ version: 1, nodes: [github("gh1", "open"), github("gh2", "all")] }));
    expect(restored.map((n) => n.id)).toEqual(["gh1"]);
    expect(restored[0].data.github).toEqual({ repo: null, state: "open" });
  });

  it("renvoie les modules GitHub écartés, un par type, pour l'avertissement", () => {
    const github = (id: string, type: "issues" | "pulls", state: "open" | "all"): BoardNode => ({
      id,
      type,
      position: { x: 0, y: 0 },
      data: { title: id, status: "idle", collapsed: false, github: { repo: null, state } },
    });
    const { nodes, dropped } = dedupeGithubModules([
      github("gh1", "issues", "open"),
      github("gh2", "pulls", "open"),
      github("gh3", "issues", "all"),
      github("gh4", "pulls", "all"),
    ]);
    expect(nodes.map((n) => n.id)).toEqual(["gh1", "gh2"]);
    expect(dropped.map((n) => n.id)).toEqual(["gh3", "gh4"]);
  });
});
