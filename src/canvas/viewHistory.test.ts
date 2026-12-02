import { beforeEach, describe, expect, it } from "vitest";
import { viewHistory } from "./viewHistory";

const first = { x: 10, y: 20, zoom: 0.5 };
const second = { x: -40, y: 5, zoom: 2 };

describe("viewHistory", () => {
  beforeEach(() => viewHistory.getState().clear());

  it("take renvoie la vue mémorisée puis la vide", () => {
    viewHistory.getState().remember(first);
    expect(viewHistory.getState().take()).toEqual(first);
    expect(viewHistory.getState().take()).toBeNull();
  });

  it("remember écrase la vue précédente", () => {
    viewHistory.getState().remember(first);
    viewHistory.getState().remember(second);
    expect(viewHistory.getState().take()).toEqual(second);
  });

  it("clear remet la mémoire à vide", () => {
    viewHistory.getState().remember(first);
    viewHistory.getState().clear();
    expect(viewHistory.getState().saved).toBeNull();
  });
});
