import { test } from "node:test";
import assert from "node:assert/strict";
import { mean, median, variance, clamp } from "../src/stats.mjs";

test("mean averages the values", () => {
  assert.equal(mean([1, 2, 3, 4]), 2.5);
});

test("mean throws RangeError on an empty array", () => {
  assert.throws(() => mean([]), RangeError);
});

test("median of an odd count is the middle value", () => {
  assert.equal(median([3, 1, 2]), 2);
});

test("median of an even count averages the two middle values", () => {
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test("median does not mutate its input", () => {
  const values = [3, 1, 2];
  median(values);
  assert.deepEqual(values, [3, 1, 2]);
});

test("variance of a constant list is 0", () => {
  assert.equal(variance([5, 5, 5]), 0);
});

test("variance of a non-constant list divides by n", () => {
  assert.equal(variance([1, 2, 3, 4]), 1.25);
});

test("clamp keeps values inside the bounds", () => {
  assert.equal(clamp(-1, 0, 10), 0);
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(42, 0, 10), 10);
});
