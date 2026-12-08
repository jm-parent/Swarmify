import { test } from "node:test";
import assert from "node:assert/strict";
import { percent } from "../src/percent.mjs";

test("percent returns the share of a total", () => {
  assert.equal(percent(1, 4), 25);
});

test("percent returns 75 for 3 out of 4", () => {
  assert.equal(percent(3, 4), 75);
});

test("percent returns 0 when part is 0", () => {
  assert.equal(percent(0, 4), 0);
});

test("percent computes 1 out of 3 exactly as (1 * 100) / 3", () => {
  assert.equal(percent(1, 3), (1 * 100) / 3);
});

test("percent returns exact values for small shares", () => {
  assert.equal(percent(7, 100), 7);
  assert.equal(percent(29, 100), 29);
});

test("percent throws RangeError when total is zero", () => {
  assert.throws(() => percent(1, 0), RangeError);
});

test("percent throws TypeError for non-numeric inputs", () => {
  assert.throws(() => percent(null, 4), TypeError);
  assert.throws(() => percent("1", "4"), TypeError);
});
