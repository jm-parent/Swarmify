import { test } from "node:test";
import assert from "node:assert/strict";
import { percent } from "../src/percent.mjs";

test("percent returns the share of a total", () => {
  assert.equal(percent(1, 4), 25);
  assert.equal(percent(0, 4), 0);
  assert.equal(percent(7, 100), 7);
});

test("percent throws a RangeError when total is zero", () => {
  assert.throws(() => percent(1, 0), RangeError);
});

test("percent handles a zero and a negative part", () => {
  assert.equal(percent(0, 4), 0);
  assert.equal(percent(-1, 4), -25);
});
