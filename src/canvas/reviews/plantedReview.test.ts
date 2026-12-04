import { describe, expect, it } from "vitest";
import { Sum_items } from "./plantedReview";

describe("Sum_items", () => {
  it("additionne tous les éléments", () => {
    expect(Sum_items([1, 2, 3])).toBe(6);
  });
});
