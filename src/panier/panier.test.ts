import { describe, expect, it } from "vitest";
import { appliquerRemise, cheminFactureClient, moyennePrix, totalPanier } from "./panier";

describe("totalPanier", () => {
  it("multiplie le prix unitaire par la quantité", () => {
    expect(totalPanier([{ libelle: "stylo", prixUnitaire: 2, quantite: 3 }])).toBe(6);
  });

  it("vaut le prix unitaire quand la quantité est 1", () => {
    expect(totalPanier([{ libelle: "stylo", prixUnitaire: 2, quantite: 1 }])).toBe(2);
  });

  it("somme toutes les lignes du panier", () => {
    expect(
      totalPanier([
        { libelle: "a", prixUnitaire: 2, quantite: 3 },
        { libelle: "b", prixUnitaire: 4, quantite: 2 },
      ]),
    ).toBe(14);
  });
});

describe("appliquerRemise", () => {
  it("retire le pourcentage du total", () => {
    expect(appliquerRemise(200, 10)).toBe(180);
  });

  it("refuse une remise hors bornes", () => {
    expect(() => appliquerRemise(100, -5)).toThrow(/^remise hors bornes$/);
    expect(() => appliquerRemise(100, 150)).toThrow(/^remise hors bornes$/);
  });
});

describe("moyennePrix", () => {
  it("calcule la moyenne des prix unitaires", () => {
    expect(
      moyennePrix([
        { libelle: "a", prixUnitaire: 2, quantite: 1 },
        { libelle: "b", prixUnitaire: 4, quantite: 1 },
      ]),
    ).toBe(3);
  });

  it("refuse un panier vide", () => {
    expect(() => moyennePrix([])).toThrow("panier vide");
  });
});

describe("cheminFactureClient", () => {
  it("construit le chemin pour un nom client valide", () => {
    expect(cheminFactureClient("dupont_01")).toBe("factures/dupont_01.json");
  });

  it("refuse un nom client qui sort du dossier factures", () => {
    expect(() => cheminFactureClient("../secret")).toThrow("nom client invalide");
  });

  it.each(["", "a/b", "a\\b", "a b"])("refuse le nom client invalide %j", (nomClient) => {
    expect(() => cheminFactureClient(nomClient)).toThrow("nom client invalide");
  });
});
