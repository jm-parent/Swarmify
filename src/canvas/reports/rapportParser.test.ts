import { describe, expect, it } from "vitest";
import type { Level } from "../types";
import { parseRapport, parseRapportPartial } from "./rapportParser";

function levelsOf(text: string): Level[] {
  const result = parseRapport(text);
  if (result.kind !== "ok") throw new Error(`attendu ok, reçu ${result.kind}`);
  return result.levels;
}

describe("parseRapport", () => {
  it("range les niveaux de critique à suggestion quel que soit l'ordre du texte", () => {
    const text = [
      "## suggestion", "- s",
      "## mineur", "- m",
      "## majeur", "- j",
      "## critique", "- c",
    ].join("\n");

    expect(levelsOf(text).map((level) => level.severity)).toEqual([
      "critique",
      "majeur",
      "mineur",
      "suggestion",
    ]);
  });

  it("extrait la référence chemin:ligne et laisse les puces sans référence intactes", () => {
    const text = [
      "## critique",
      "- `src/auth/session.ts:42` — Le jeton n'est pas invalidé.",
      "- Sans référence.",
    ].join("\n");

    expect(levelsOf(text)[0].findings).toStrictEqual([
      { severity: "critique", location: "src/auth/session.ts:42", text: "Le jeton n'est pas invalidé." },
      { severity: "critique", text: "Sans référence." },
    ]);
  });

  it("omet un niveau sans constat", () => {
    const text = "## critique\n- a\n## mineur\n## suggestion\n- b";

    expect(levelsOf(text).map((level) => level.severity)).toEqual(["critique", "suggestion"]);
  });

  it("ignore la casse des titres de niveau", () => {
    expect(levelsOf("## CRITIQUE\n- a\n## Mineur\n- b").map((level) => level.severity)).toEqual([
      "critique",
      "mineur",
    ]);
  });

  it("renvoie le titre # à part, sans le mêler aux niveaux", () => {
    const result = parseRapport("# Rapport de review PR #123\n\n## critique\n- a");

    expect(result).toEqual({
      kind: "ok",
      title: "Rapport de review PR #123",
      levels: [{ severity: "critique", findings: [{ severity: "critique", text: "a" }] }],
    });
    expect(parseRapport("## critique\n- a")).not.toHaveProperty("title");
  });

  it("rend un rapport mal formé avec le texte brut si un titre ## n'est pas un niveau", () => {
    const text = "## critique\n- a\n## inconnu\n- b";

    expect(parseRapport(text)).toEqual({ kind: "malformed", raw: text });
  });

  it("rend un rapport mal formé si une puce précède le premier niveau", () => {
    const text = "- a\n## critique\n- b";

    expect(parseRapport(text)).toEqual({ kind: "malformed", raw: text });
  });

  it("garde l'introduction avant le premier niveau et traite un second # comme du texte", () => {
    const result = parseRapport("Revue de la PR.\n# Rapport\n## critique\n- a\n# Autre titre");

    expect(result).toEqual({
      kind: "ok",
      title: "Rapport",
      intro: "Revue de la PR.",
      levels: [{ severity: "critique", findings: [{ severity: "critique", text: "a # Autre titre" }] }],
    });
  });

  it("rattache une ligne indentée en puce au constat précédent et une ligne sans puce au niveau", () => {
    const text = "## critique\n- `a.ts:1` — Bug.\n  - Détail du bug.\nSuite sans puce.";

    expect(levelsOf(text)[0].findings).toStrictEqual([
      { severity: "critique", location: "a.ts:1", text: "Bug. Détail du bug. Suite sans puce." },
    ]);
  });

  it("transforme une ligne sans puce sous un niveau en constat", () => {
    expect(levelsOf("## critique\nParagraphe hors constat.")[0].findings).toStrictEqual([
      { severity: "critique", text: "Paragraphe hors constat." },
    ]);
  });

  it("rend un fichier vide mal formé avec un raw vide", () => {
    expect(parseRapport("")).toEqual({ kind: "malformed", raw: "" });
  });
});

describe("parseRapportPartial", () => {
  const full = "# Rapport\n## critique\n- a\n## mi";

  it("ignore la ligne incomplète en cours d'écriture", () => {
    expect(parseRapportPartial(full, full.length)).toEqual({
      kind: "ok",
      title: "Rapport",
      levels: [{ severity: "critique", findings: [{ severity: "critique", text: "a" }] }],
    });
  });

  it("renvoie un rapport vide quand seul un niveau partiel est écrit", () => {
    expect(parseRapportPartial("## crit", 7)).toEqual({ kind: "ok", levels: [] });
  });
});
