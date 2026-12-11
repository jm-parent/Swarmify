import { describe, expect, it } from "vitest";
import { appliquerRemise, moyennePrix, totalPanier } from "./panier";

describe("totalPanier", () => {
  it("multiplie le prix unitaire par la quantité", () => {
    expect(totalPanier([{ libelle: "stylo", prixUnitaire: 2, quantite: 3 }])).toBe(6);
  });
});

describe("appliquerRemise", () => {
  it("retire le pourcentage du total", () => {
    expect(appliquerRemise(100, 10)).toBe(90);
  });
});

describe("moyennePrix", () => {
  it("calcule la moyenne des prix unitaires", () => {
    const lignes = [
      { libelle: "a", prixUnitaire: 2, quantite: 1 },
      { libelle: "b", prixUnitaire: 4, quantite: 1 },
    ];
    expect(moyennePrix(lignes)).toBe(3);
  });
});
