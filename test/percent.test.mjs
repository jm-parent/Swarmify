import { test } from "node:test";
import assert from "node:assert/strict";
import { percent } from "../src/percent.mjs";

test("percent returns the share of a total", () => {
  assert.equal(percent(1, 4), 25);
});

test("percent rounds exact shares without floating point drift", () => {
  assert.equal(percent(57, 100), 57);
});

test("percent throws a RangeError when total is 0", () => {
  assert.throws(() => percent(1, 0), RangeError);
});

test("percent throws a TypeError for non-finite inputs", () => {
  assert.throws(() => percent("1", 4), TypeError);
  assert.throws(() => percent(1, NaN), TypeError);
});
