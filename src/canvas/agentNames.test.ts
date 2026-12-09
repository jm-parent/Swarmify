import { describe, expect, it } from "vitest";
import { makePersonId } from "./agentNames";

describe("makePersonId", () => {
  it("retire les accents", () => {
    expect(makePersonId("Théo")).toBe("theo");
  });

  it("ajoute un suffixe en cas de collision", () => {
    expect(makePersonId("Hugo", ["hugo"])).toBe("hugo-2");
  });

  it("évite les noms réservés Windows", () => {
    expect(makePersonId("Con")).toBe("con-2");
  });

  it("replie sur 'agent' quand le slug est vide", () => {
    expect(makePersonId("***")).toBe("agent");
  });
});
