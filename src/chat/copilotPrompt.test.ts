import { describe, it, expect } from "vitest";
import { buildPrompt, type BoardSnapshot } from "./copilotPrompt";

const NOTE_BODY = "Phrase secrète du corps de la note qui ne doit jamais partir.";

const snapshot: BoardSnapshot = {
  agents: [{ id: "agent-1", name: "Claude Alpha" }],
  cards: [
    { id: "card-note", name: "Idées de sprint", kind: "note" },
    { id: "card-kanban", name: "Backlog", kind: "kanban" },
  ],
  groups: [],
};

const commands = [
  { name: "create_agent", description: "Crée un agent dans le board." },
  { name: "rename_card", description: "Renomme une carte." },
];

describe("buildPrompt", () => {
  it("indique les arguments de chaque commande, obligatoires ou non", () => {
    const withArgs = [
      {
        name: "create_group",
        description: "Crée un groupe.",
        args: [{ name: "name", type: "string" as const, required: false, description: "Nom du groupe" }],
      },
    ];

    const prompt = buildPrompt("Crée un groupe Racine", snapshot, withArgs);

    expect(prompt).toContain("name (facultatif) (string) : Nom du groupe");
  });

  it("ne contient jamais le corps d'une note, même passé dans le snapshot", () => {
    const withBody = {
      ...snapshot,
      cards: [{ id: "card-note", name: "Idées de sprint", kind: "note" as const, body: NOTE_BODY }],
    } as unknown as BoardSnapshot;

    const prompt = buildPrompt("Liste mes notes", withBody, commands);

    expect(prompt).not.toContain(NOTE_BODY);
    expect(prompt).not.toContain("body");
  });

  it("contient le message, les noms et identifiants, et les commandes", () => {
    const prompt = buildPrompt("Renomme Backlog", snapshot, commands);

    expect(prompt).toContain("Renomme Backlog");
    expect(prompt).toContain("Claude Alpha");
    expect(prompt).toContain("agent-1");
    expect(prompt).toContain("Idées de sprint");
    expect(prompt).toContain("card-kanban");
    expect(prompt).toContain("create_agent");
    expect(prompt).toContain("rename_card");
  });

  it("demande de préciser quand un nom désigne plusieurs cibles, sans en choisir une", () => {
    const prompt = buildPrompt("Ouvre Backlog", snapshot, commands);

    expect(prompt).toMatch(/plusieurs cibles/);
    expect(prompt).toMatch(/préciser/);
  });
});
