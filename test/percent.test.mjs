import { test } from "node:test";
import assert from "node:assert/strict";
import { percent } from "../src/percent.mjs";

test("percent returns the share of a total", () => {
  assert.equal(percent(1, 4), 25);
});

test("percent returns a non-integer share of a total", () => {
  assert.equal(percent(3, 8), 37.5);
});

test("percent throws a RangeError when total is zero", () => {
  assert.throws(() => percent(1, 0), RangeError);
});
