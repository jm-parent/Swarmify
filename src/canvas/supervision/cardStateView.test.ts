import { describe, expect, it } from "vitest";
import type { CardStatus } from "../types";
import { cardStateView } from "./cardStateView";

describe("cardStateView", () => {
  it("affiche les quatre libellés attendus", () => {
    expect(cardStateView("idle").label).toBe("Inactif");
    expect(cardStateView("running").label).toBe("Actif");
    expect(cardStateView("waiting").label).toBe("En attente");
    expect(cardStateView("error").label).toBe("Erreur");
  });

  it("donne une forme distincte à chacun des quatre états", () => {
    const statuses: CardStatus[] = ["idle", "running", "waiting", "error"];
    const shapes = statuses.map((status) => cardStateView(status).shapeClass);
    expect(new Set(shapes).size).toBe(4);
    shapes.forEach((shape) => expect(shape).toMatch(/^state-shape-/));
  });

  it("donne une couleur distincte à chacun des quatre états", () => {
    const statuses: CardStatus[] = ["idle", "running", "waiting", "error"];
    const colors = statuses.map((status) => cardStateView(status).colorClass);
    expect(new Set(colors).size).toBe(4);
    colors.forEach((color) => expect(color).toMatch(/^state-color-/));
  });

  it("n'affiche jamais « En attente » quand les hooks sont désactivés", () => {
    expect(cardStateView("waiting", false).label).toBe("Inactif");
  });

  it("affiche « En attente » quand les hooks sont actifs", () => {
    expect(cardStateView("waiting", true).label).toBe("En attente");
    expect(cardStateView("waiting").label).toBe("En attente");
  });

  it("affiche « Actif » pour tout agent en cours, avec ou sans focus", () => {
    expect(cardStateView("running", true).label).toBe("Actif");
    expect(cardStateView("running").label).toBe("Actif");
  });
});
