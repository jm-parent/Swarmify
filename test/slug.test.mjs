import { test } from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../src/slug.mjs";

test("slugify replaces every space", () => {
  assert.equal(slugify("Un Titre Long"), "un-titre-long");
});
