import { test } from "node:test";
import assert from "node:assert/strict";
import { percent } from "../src/percent.mjs";

test("percent returns the share of a total", () => {
  assert.equal(percent(1, 4), 25);
});

test("percent throws RangeError when total is zero", () => {
  assert.throws(() => percent(1, 0), RangeError);
  assert.throws(() => percent(1, NaN), RangeError);
  assert.throws(() => percent(1, Infinity), RangeError);
});
