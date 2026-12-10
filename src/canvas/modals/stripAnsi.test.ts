import { describe, expect, it } from "vitest";

import { stripAnsi } from "./stripAnsi";

describe("stripAnsi", () => {
  it("retire les couleurs CSI et laisse le texte sans séquence inchangé", () => {
    expect(stripAnsi("\x1b[31mhello\x1b[0m")).toBe("hello");
    expect(stripAnsi("texte simple")).toBe("texte simple");
  });

  it("retire une séquence OSC terminée par BEL (titre de fenêtre)", () => {
    expect(stripAnsi("\x1b]0;mon titre\x07contenu")).toBe("contenu");
  });
});
