import { test } from "node:test";
import assert from "node:assert/strict";
import { percent } from "../src/percent.mjs";

test("percent returns part as a percentage of total", () => {
  assert.equal(percent(1, 4), 25);
});

test("percent throws a RangeError when total is 0", () => {
  assert.throws(() => percent(1, 0), RangeError);
});

test("percent returns an exact whole value for 7 of 100", () => {
  assert.equal(percent(7, 100), 7);
});

test("percent handles a negative part", () => {
  assert.equal(percent(-1, 4), -25);
});

test("percent handles a non-integer result", () => {
  assert.equal(percent(1, 3), 100 / 3);
});
