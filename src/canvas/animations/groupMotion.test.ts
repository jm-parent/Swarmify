import { describe, expect, it } from "vitest";
import { markFreshGroup, takeFreshGroup } from "./groupMotion";

describe("groupes frais", () => {
  it("ne joue l'apparition qu'une seule fois pour un groupe créé", () => {
    markFreshGroup("g-new");

    expect(takeFreshGroup("g-new")).toBe(true);
    expect(takeFreshGroup("g-new")).toBe(false);
    expect(takeFreshGroup("g-loaded")).toBe(false);
  });
});
