import { describe, expect, it } from "vitest";
import { AGENT_NAMES, makePersonId, pickAgentName } from "./agentNames";

describe("pickAgentName", () => {
  it("tire un prénom libre sans suffixe tant que le pool n'est pas épuisé", () => {
    const taken = AGENT_NAMES.filter((name) => name !== "Hugo");

    expect(pickAgentName(taken)).toBe("Hugo");
  });

  it("ajoute « 2 » quand le pool est épuisé, sans reprendre un nom pris", () => {
    const taken = [...AGENT_NAMES];

    const name = pickAgentName(taken);

    expect(AGENT_NAMES.map((n) => `${n} 2`)).toContain(name);
    expect(taken).not.toContain(name);
  });

  it("passe à « 3 » quand « <prénom> 2 » est pris pour tous les prénoms", () => {
    const taken = [...AGENT_NAMES, ...AGENT_NAMES.map((name) => `${name} 2`)];

    const name = pickAgentName(taken);

    expect(name).toMatch(/ 3$/);
    expect(AGENT_NAMES).toContain(name.slice(0, -2));
  });
});

describe("makePersonId", () => {
  it("retire les accents", () => {
    expect(makePersonId("Théo")).toBe("theo");
  });

  it("ajoute un suffixe en cas de collision", () => {
    expect(makePersonId("Hugo", ["hugo"])).toBe("hugo-2");
  });

  it.each(["Émilie", "Zoé", "Lúcia", "Leïla", "Raphaël"])(
    "ne produit que [a-z0-9-] pour « %s »",
    (displayName) => {
      expect(makePersonId(displayName)).toMatch(/^[a-z0-9-]+$/);
    },
  );

  it("évite les noms réservés Windows", () => {
    expect(makePersonId("Con")).toBe("con-2");
  });

  it("replie sur 'agent' quand le slug est vide", () => {
    expect(makePersonId("***")).toBe("agent");
  });
});
