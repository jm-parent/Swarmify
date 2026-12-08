import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsvLine, parseKeyValue, parseIntStrict } from "../src/parse.mjs";

test("parseCsvLine splits and trims cells", () => {
  assert.deepEqual(parseCsvLine("a, b ,c"), ["a", "b", "c"]);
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
