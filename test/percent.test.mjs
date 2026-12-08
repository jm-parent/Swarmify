import { test } from "node:test";
import assert from "node:assert/strict";
import { percent } from "../src/percent.mjs";

test("percent returns the share of a total", () => {
  assert.equal(percent(1, 4), 25);
});

test("percent avoids floating-point drift", () => {
  assert.equal(percent(7, 100), 7);
});

test("percent rejects a zero total", () => {
  assert.throws(() => percent(1, 0), RangeError);
});

test("percent rejects non-numeric input", () => {
  assert.throws(() => percent("1", 4), RangeError);
});
