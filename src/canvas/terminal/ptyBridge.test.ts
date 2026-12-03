import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

import { ptyKill, ptySpawn, sessionForCard } from "./ptyBridge";

const spec = { file: "claude", args: [] };

describe("registre cardId -> session", () => {
  it("retrouve la session publiée par ptySpawn à partir de la carte", async () => {
    await ptySpawn("card-a#1", spec, "C:\\work", 80, 24);
    expect(sessionForCard("card-a")).toBe("card-a#1");
  });

  it("ne retrouve plus la session après ptyKill", async () => {
    await ptySpawn("card-b#1", spec, "C:\\work", 80, 24);
    expect(sessionForCard("card-b")).toBe("card-b#1");
    await ptyKill("card-b#1");
    expect(sessionForCard("card-b")).toBeUndefined();
  });
});
