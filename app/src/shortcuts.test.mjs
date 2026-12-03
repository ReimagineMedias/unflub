import assert from "node:assert/strict";
import { test } from "node:test";
import { hasShortcut } from "./dictionary.ts";

test("a new shortcut whose trigger already exists is caught, whatever its case or apostrophe", () => {
  const rules = [["omw", "on my way"], ["dont", "don't"]];
  assert.equal(hasShortcut(rules, "omw"), true);
  assert.equal(hasShortcut(rules, "OMW"), true);
  assert.equal(hasShortcut(rules, " omw "), true);
  assert.equal(hasShortcut(rules, "brb"), false);
  assert.equal(hasShortcut([["can’t", "cannot"]], "can't"), true);
  assert.equal(hasShortcut([], "omw"), false);
});
