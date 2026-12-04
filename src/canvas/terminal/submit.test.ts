import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { ptyWrite } = vi.hoisted(() => ({ ptyWrite: vi.fn(async (_session: string, _text: string) => {}) }));
vi.mock("./ptyBridge", () => ({ ptyWrite }));

import { awaitPtyQuiet, markPtyOutput, ptySubmit } from "./submit";

beforeEach(() => {
  vi.useFakeTimers();
  ptyWrite.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ptySubmit", () => {
  it("writes the text, then Enter in a separate write after a delay", async () => {
    const done = ptySubmit("submit-order", "hello");
    await vi.advanceTimersByTimeAsync(300);
    await done;
    expect(ptyWrite.mock.calls).toEqual([
      ["submit-order", "hello"],
      ["submit-order", "\r"],
    ]);
  });
});

describe("awaitPtyQuiet", () => {
  it("resolves 1.5 s after the last output", async () => {
    markPtyOutput("quiet-after-output");
    let resolved = false;
    const wait = awaitPtyQuiet("quiet-after-output").then(() => {
      resolved = true;
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    await wait;
    expect(resolved).toBe(true);
  });

  it("counts from launch when the session never printed", async () => {
    let resolved = false;
    const wait = awaitPtyQuiet("quiet-since-launch", Date.now()).then(() => {
      resolved = true;
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    await wait;
    expect(resolved).toBe(true);
  });
});
