import { describe, it, expect } from "vitest";
import { getCommand, registerCommand, type CommandDefinition } from "./registry";

function makeCommand(name: string): CommandDefinition {
  return {
    name,
    description: "Commande de test.",
    args: [],
    run: () => ({ name, status: "done", message: "" }),
  };
}

describe("registerCommand / getCommand", () => {
  it("retrouve une commande enregistrée par son nom", () => {
    const def = makeCommand("registre_test_valide");
    registerCommand(def);
    expect(getCommand("registre_test_valide")).toBe(def);
  });

  it("renvoie undefined pour un nom absent", () => {
    expect(getCommand("registre_test_absente")).toBeUndefined();
  });

  it("refuse un nom avec majuscules", () => {
    expect(() => registerCommand(makeCommand("Registre_Majuscules"))).toThrow();
    expect(getCommand("Registre_Majuscules")).toBeUndefined();
  });

  it("refuse un nom avec tiret", () => {
    expect(() => registerCommand(makeCommand("registre-tiret"))).toThrow();
    expect(getCommand("registre-tiret")).toBeUndefined();
  });

  it("refuse un doublon", () => {
    registerCommand(makeCommand("registre_test_doublon"));
    expect(() => registerCommand(makeCommand("registre_test_doublon"))).toThrow();
  });
});
