import { describe, expect, it } from "vitest";
import { appliquerRemise, cheminFactureClient, moyennePrix, totalPanier } from "./panier";

describe("totalPanier", () => {
  it("multiplie le prix unitaire par la quantité", () => {
    expect(totalPanier([{ libelle: "stylo", prixUnitaire: 2, quantite: 3 }])).toBe(6);
  });

  it("vaut le prix unitaire quand la quantité est 1", () => {
    expect(totalPanier([{ libelle: "stylo", prixUnitaire: 2, quantite: 1 }])).toBe(2);
  });
});

describe("appliquerRemise", () => {
  it("retire le pourcentage du total", () => {
    expect(appliquerRemise(100, 10)).toBe(90);
  });

  it("applique la remise sur un total différent de 100", () => {
    expect(appliquerRemise(200, 25)).toBe(150);
  });

  it("accepte les bornes 0 % et 100 %", () => {
    expect(appliquerRemise(100, 0)).toBe(100);
    expect(appliquerRemise(100, 100)).toBe(0);
  });

  it("rejette un pourcentage supérieur à 100", () => {
    expect(() => appliquerRemise(100, 150)).toThrow("remise hors bornes");
  });

  it("rejette un pourcentage négatif", () => {
    expect(() => appliquerRemise(100, -10)).toThrow("remise hors bornes");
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

  it("rejette un panier vide au lieu de renvoyer NaN", () => {
    expect(() => moyennePrix([])).toThrow("panier vide");
  });
});

describe("cheminFactureClient", () => {
  it("construit le chemin à partir d'un nom client valide", () => {
    expect(cheminFactureClient("dupont")).toBe("factures/dupont.json");
  });

  it("rejette un nom client qui sort du dossier factures", () => {
    expect(() => cheminFactureClient("../../secret")).toThrow("nom client invalide");
  });
});
