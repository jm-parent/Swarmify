import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { ptyWrite } = vi.hoisted(() => ({ ptyWrite: vi.fn(async (_session: string, _text: string) => {}) }));
vi.mock("./ptyBridge", () => ({ ptyWrite }));

import { awaitPtyQuiet, markPtyOutput, ptySubmit, ptySubmitConfirmed, submitWhenReady } from "./submit";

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

describe("ptySubmitConfirmed", () => {
  const enters = () => ptyWrite.mock.calls.filter(([, text]) => text === "\r").length;

  it("stops after one Enter when the session confirms it", async () => {
    const done = ptySubmitConfirmed("confirm-once", "hello", () => true);
    await vi.advanceTimersByTimeAsync(300);
    await done;
    expect(ptyWrite.mock.calls).toEqual([
      ["confirm-once", "hello"],
      ["confirm-once", "\r"],
    ]);
  });

  it("resends Enter until the session confirms it", async () => {
    const done = ptySubmitConfirmed("confirm-retry", "hello", () => enters() >= 3);
    await vi.advanceTimersByTimeAsync(10_000);
    await done;
    expect(enters()).toBe(3);
  });

  it("throws after the last Enter when nothing confirms it", async () => {
    const outcome = ptySubmitConfirmed("confirm-never", "hello", () => false).then(
      () => "resolved",
      (err: Error) => err.message,
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await outcome).toBe("message non pris en compte par la session.");
    expect(enters()).toBe(4);
  });

  it("counts output that keeps flowing after Enter as taken", async () => {
    const ticker = setInterval(() => markPtyOutput("flowing-after-enter"), 100);
    const done = ptySubmitConfirmed("flowing-after-enter", "hello", () => false);
    await vi.advanceTimersByTimeAsync(10_000);
    clearInterval(ticker);
    await done;
    expect(enters()).toBe(1);
  });

  it("ignores a single echo burst after Enter", async () => {
    setTimeout(() => markPtyOutput("echo-only"), 350);
    const outcome = ptySubmitConfirmed("echo-only", "hello", () => false).then(
      () => "resolved",
      (err: Error) => err.message,
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await outcome).toBe("message non pris en compte par la session.");
    expect(enters()).toBe(4);
  });
});

describe("submitWhenReady", () => {
  const commandWrites = () => ptyWrite.mock.calls.filter(([, text]) => text === "brief").length;

  it("writes nothing until the session is ready", async () => {
    let ready = false;
    const done = submitWhenReady("ready-first", "brief", () => true, () => ready);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(commandWrites()).toBe(0);
    ready = true;
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
    expect(commandWrites()).toBe(1);
  });

  it("retypes the command once when the first one is not taken", async () => {
    const done = submitWhenReady("retype-once", "brief", () => commandWrites() >= 2, () => true);
    await vi.advanceTimersByTimeAsync(60_000);
    await done;
    expect(commandWrites()).toBe(2);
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
