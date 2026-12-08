import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsvLine, parseKeyValue, parseIntStrict } from "../src/parse.mjs";

test("parseCsvLine splits and trims cells", () => {
  assert.deepEqual(parseCsvLine("a, b ,c"), ["a", "b", "c"]);
});

test("parseCsvLine keeps commas inside quoted cells", () => {
  assert.deepEqual(parseCsvLine('a,"b,c",d'), ["a", "b,c", "d"]);
});

test("parseCsvLine unescapes doubled quotes", () => {
  assert.deepEqual(parseCsvLine('"x""y",z'), ['x"y', "z"]);
});

test("parseKeyValue splits on the first equal sign", () => {
  assert.deepEqual(parseKeyValue("url = http://x?a=b"), {
    key: "url",
    value: "http://x?a=b",
  });
});

test("parseKeyValue returns null without an equal sign", () => {
  assert.equal(parseKeyValue("no separator"), null);
});

test("parseIntStrict accepts integers", () => {
  assert.equal(parseIntStrict("42"), 42);
});

test("parseIntStrict rejects non-integers", () => {
  assert.throws(() => parseIntStrict("4.2"), TypeError);
  assert.throws(() => parseIntStrict("abc"), TypeError);
});

test("parseIntStrict rejects empty, hex, exponent and unsafe integers", () => {
  assert.throws(() => parseIntStrict(""), TypeError);
  assert.throws(() => parseIntStrict("   "), TypeError);
  assert.throws(() => parseIntStrict(" 12 "), TypeError);
  assert.throws(() => parseIntStrict("0x1F"), TypeError);
  assert.throws(() => parseIntStrict("1e3"), TypeError);
  assert.throws(() => parseIntStrict("9007199254740993"), TypeError);
});

test("parseIntStrict normalizes negative zero to zero", () => {
  assert.ok(Object.is(parseIntStrict("-0"), 0));
});
