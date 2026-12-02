// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { statusFromSignal } from "./AgentCard";

describe("statusFromSignal", () => {
  it("reprend l'état du signal : waiting, running puis idle après un waiting (Stop)", () => {
    expect(statusFromSignal("waiting", 10, undefined)).toBe("waiting");
    expect(statusFromSignal("running", 20, undefined)).toBe("running");
    expect(statusFromSignal("waiting", 30, undefined)).toBe("waiting");
    expect(statusFromSignal("idle", 40, undefined)).toBe("idle");
  });

  it("ignore un signal antérieur au dernier lancement de la carte", () => {
    expect(statusFromSignal("waiting", 99, 100)).toBeNull();
    expect(statusFromSignal("running", 100, 100)).toBe("running");
  });

  it("ne produit rien sans signal", () => {
    expect(statusFromSignal(undefined, undefined, 100)).toBeNull();
  });
});
