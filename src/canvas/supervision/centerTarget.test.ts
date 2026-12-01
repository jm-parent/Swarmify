import { describe, expect, it } from "vitest";
import { centerTarget } from "./centerTarget";

describe("centerTarget", () => {
  it("renvoie le centre (x + w/2, y + h/2) de la carte", () => {
    const target = centerTarget({ position: { x: 100, y: 40 }, measured: { width: 560, height: 380 } });

    expect(target).toEqual({ x: 380, y: 230 });
  });

  it("gère une position négative sans la borner", () => {
    const target = centerTarget({ position: { x: -300, y: -120 }, measured: { width: 200, height: 100 } });

    expect(target).toEqual({ x: -200, y: -70 });
  });
});
