import { describe, expect, it } from "vitest";
import { appliquerRemise, cheminFactureClient, moyennePrix, totalPanier } from "./panier";

describe("totalPanier", () => {
  it("multiplie le prix unitaire par la quantité", () => {
    expect(totalPanier([{ libelle: "stylo", prixUnitaire: 2, quantite: 3 }])).toBe(6);
  });
});

describe("appliquerRemise", () => {
  it("retire le pourcentage du total", () => {
    expect(appliquerRemise(100, 10)).toBe(90);
  });

  it("ne change pas le total avec une remise de 0 %", () => {
    expect(appliquerRemise(42.5, 0)).toBe(42.5);
  });

  it("renvoie 0 avec une remise de 100 %", () => {
    expect(appliquerRemise(42.5, 100)).toBe(0);
  });

  it("arrondit le résultat à 2 décimales", () => {
    expect(appliquerRemise(19.99, 15)).toBe(16.99);
  });

  it("rejette un pourcentage supérieur à 100", () => {
    expect(() => appliquerRemise(100, 150)).toThrow(RangeError);
  });

  it("rejette un pourcentage négatif", () => {
    expect(() => appliquerRemise(100, -10)).toThrow(RangeError);
  });
});

describe("moyennePrix", () => {
  it("calcule la moyenne simple des prix unitaires", () => {
    const lignes = [
      { libelle: "a", prixUnitaire: 2, quantite: 1 },
      { libelle: "b", prixUnitaire: 4, quantite: 1 },
    ];
    expect(moyennePrix(lignes)).toBe(3);
  });

  it("ignore la quantité : moyenne simple des prix unitaires même si quantite > 1", () => {
    const lignes = [
      { libelle: "a", prixUnitaire: 2, quantite: 3 },
      { libelle: "b", prixUnitaire: 4, quantite: 5 },
    ];
    expect(moyennePrix(lignes)).toBe(3);
  });

  it("rejette une liste vide", () => {
    expect(() => moyennePrix([])).toThrow(RangeError);
  });
});

describe("cheminFactureClient", () => {
  it("accepte un nom client valide", () => {
    expect(cheminFactureClient("client-01_dupont")).toBe("factures/client-01_dupont.json");
  });

  it("rejette un nom contenant ../", () => {
    expect(() => cheminFactureClient("../secret")).toThrow();
  });
});
