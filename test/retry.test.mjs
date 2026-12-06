import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchWithRetry } from "../src/retry.mjs";

test("fetchWithRetry returns the first successful result", async () => {
  assert.equal(await fetchWithRetry(async () => 42), 42);
});
