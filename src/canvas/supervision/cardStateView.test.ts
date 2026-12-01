import { describe, expect, it } from "vitest";
import type { CardStatus } from "../types";
import { cardStateView } from "./cardStateView";

describe("cardStateView", () => {
  it("affiche les cinq libellés attendus", () => {
    expect(cardStateView("idle", false).label).toBe("Inactif");
    expect(cardStateView("running", true).label).toBe("Actif");
    expect(cardStateView("running", false).label).toBe("En cours");
    expect(cardStateView("waiting", false).label).toBe("En attente");
    expect(cardStateView("error", false).label).toBe("Erreur");
  });

  it("donne une forme distincte à chacun des cinq états", () => {
    const states: [CardStatus, boolean][] = [
      ["idle", false],
      ["running", true],
      ["running", false],
      ["waiting", false],
      ["error", false],
    ];
    const shapes = states.map(([status, focused]) => cardStateView(status, focused).shapeClass);
    expect(new Set(shapes).size).toBe(5);
    shapes.forEach((shape) => expect(shape).toMatch(/^state-shape-/));
  });

  it("donne une couleur distincte à chacun des cinq états", () => {
    const states: [CardStatus, boolean][] = [
      ["idle", false],
      ["running", true],
      ["running", false],
      ["waiting", false],
      ["error", false],
    ];
    const colors = states.map(([status, focused]) => cardStateView(status, focused).colorClass);
    expect(new Set(colors).size).toBe(5);
    colors.forEach((color) => expect(color).toMatch(/^state-color-/));
  });

  it("n'affiche jamais « En attente » quand les hooks sont désactivés", () => {
    expect(cardStateView("waiting", false, false).label).toBe("Inactif");
    expect(cardStateView("waiting", true, false).label).toBe("Inactif");
  });

  it("affiche « En attente » quand les hooks sont actifs ou non lus", () => {
    expect(cardStateView("waiting", false, true).label).toBe("En attente");
    expect(cardStateView("waiting", false).label).toBe("En attente");
  });

  it("n'affiche « Actif » que si la carte a le focus et tourne", () => {
    expect(cardStateView("running", true).label).toBe("Actif");
    expect(cardStateView("running", false).label).toBe("En cours");
    expect(cardStateView("idle", true).label).toBe("Inactif");
    expect(cardStateView("waiting", true).label).toBe("En attente");
    expect(cardStateView("error", true).label).toBe("Erreur");
  });
});
