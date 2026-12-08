import { test } from "node:test";
import assert from "node:assert/strict";
import { formatCurrency, formatPercent, truncate } from "../src/format.mjs";

test("formatCurrency prefixes the symbol and keeps two decimals", () => {
  assert.equal(formatCurrency(12, "EUR"), "€12.00");
  assert.equal(formatCurrency(3.5, "USD"), "$3.50");
});

test("formatCurrency throws RangeError for an unknown currency", () => {
  assert.throws(() => formatCurrency(1, "XYZ"), RangeError);
});

test("formatCurrency rejects inherited prototype keys as currencies", () => {
  assert.throws(() => formatCurrency(1, "toString"), RangeError);
  assert.throws(() => formatCurrency(1, "__proto__"), RangeError);
  assert.throws(() => formatCurrency(1, "constructor"), RangeError);
});

test("formatCurrency does not print a minus sign for amounts rounding to zero", () => {
  assert.equal(formatCurrency(-0, "EUR"), "€0.00");
  assert.equal(formatCurrency(-0.001, "EUR"), "€0.00");
});

test("formatCurrency throws RangeError for amounts too large to format", () => {
  assert.throws(() => formatCurrency(1e21, "EUR"), RangeError);
  assert.throws(() => formatCurrency(-1e21, "EUR"), RangeError);
});

test("formatCurrency places the minus sign before the symbol", () => {
  assert.equal(formatCurrency(-5, "EUR"), "-€5.00");
});

test("formatPercent scales the ratio to a percentage", () => {
  assert.equal(formatPercent(0.25), "25.0%");
  assert.equal(formatPercent(0.5, 0), "50%");
});

test("truncate keeps short text unchanged", () => {
  assert.equal(truncate("abc", 5), "abc");
});

test("truncate shortens long text with an ellipsis", () => {
  assert.equal(truncate("abcdefgh", 5), "abcd…");
});

test("truncate counts code points, never splitting a surrogate pair", () => {
  assert.equal(truncate("😀😀x", 2), "😀…");
  assert.equal(truncate("😀x", 2), "😀x");
});

test("truncate throws RangeError for a non-positive maxLength", () => {
  assert.throws(() => truncate("abc", 0), RangeError);
  assert.throws(() => truncate("abc", -2), RangeError);
});
