import { describe, expect, it } from "vitest";
import { forgetChat, getChatStore } from "./chatRegistry";

describe("registre des fils de chat", () => {
  it("garde un seul fil par workspace, et en crée un nouveau après l'oubli", () => {
    const first = getChatStore("ws-registry-a");
    expect(getChatStore("ws-registry-a")).toBe(first);
    expect(getChatStore("ws-registry-b")).not.toBe(first);

    forgetChat("ws-registry-a");

    expect(getChatStore("ws-registry-a")).not.toBe(first);
  });
});
