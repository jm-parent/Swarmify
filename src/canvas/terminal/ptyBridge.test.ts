import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

const listeners = vi.hoisted(() => new Map<string, Array<(event: { payload: unknown }) => void>>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, cb: (event: { payload: unknown }) => void) => {
    listeners.set(name, [...(listeners.get(name) ?? []), cb]);
    return () => {};
  }),
}));

import { onPtyExit, ptyKill, ptySpawn, sessionForCard } from "./ptyBridge";

function emit(name: string, payload: unknown) {
  for (const cb of listeners.get(name) ?? []) cb({ payload });
}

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

  it("ne retrouve plus la session après sa sortie naturelle (pty-exit)", async () => {
    await ptySpawn("card-c#1", spec, "C:\\work", 80, 24);
    const exited = vi.fn();
    await onPtyExit("card-c#1", exited);
    emit("pty-exit", { id: "card-c#1", code: 1 });
    expect(exited).toHaveBeenCalledWith(1);
    expect(sessionForCard("card-c")).toBeUndefined();
  });

  it("une sortie tardive d'une session remplacée ne retire pas la session courante", async () => {
    await ptySpawn("card-d#1", spec, "C:\\work", 80, 24);
    await onPtyExit("card-d#1", () => {});
    await ptySpawn("card-d#2", spec, "C:\\work", 80, 24);
    emit("pty-exit", { id: "card-d#1", code: 0 });
    expect(sessionForCard("card-d")).toBe("card-d#2");
  });
});
