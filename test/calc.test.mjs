import { test } from "node:test";
import assert from "node:assert/strict";
import { add, average } from "../src/calc.mjs";

test("add sums two numbers", () => {
  assert.equal(add(2, 3), 5);
});

test("average returns the mean of the values", () => {
  assert.equal(average([2, 4]), 3);
});
