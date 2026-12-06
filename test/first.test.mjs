import { test } from "node:test";
import assert from "node:assert/strict";
import { firstName } from "../src/first.mjs";

test("firstName returns the name of the first user", () => {
  assert.equal(firstName([{ name: "Ada" }]), "Ada");
});
