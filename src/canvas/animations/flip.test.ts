import { describe, expect, it } from "vitest";
import { localOffset } from "./flip";

function rect(left: number, top: number): DOMRect {
  return { left, top } as DOMRect;
}

describe("localOffset", () => {
  it("convertit le décalage écran dans le repère de la carte, zoom compris", () => {
    expect(localOffset(rect(100, 40), rect(50, 40), 0.5)).toEqual({ x: 100, y: 0 });
  });
});
