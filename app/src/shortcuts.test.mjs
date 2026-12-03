import assert from "node:assert/strict";
import { test } from "node:test";
import { hasShortcut, renameShortcut } from "./dictionary.ts";

test("a new shortcut whose trigger already exists is caught, whatever its case or apostrophe", () => {
  const rules = [["omw", "on my way"], ["dont", "don't"]];
  assert.equal(hasShortcut(rules, "omw"), true);
  assert.equal(hasShortcut(rules, "OMW"), true);
  assert.equal(hasShortcut(rules, " omw "), true);
  assert.equal(hasShortcut(rules, "brb"), false);
  assert.equal(hasShortcut([["can’t", "cannot"]], "can't"), true);
  assert.equal(hasShortcut([], "omw"), false);
});

test("renaming a shortcut never makes a duplicate, whatever its case or apostrophe", () => {
  const rules = [["can't", "cannot"], ["omw", "on my way"]];
  assert.equal(renameShortcut(rules, 1, "can’t"), null);
  assert.equal(renameShortcut(rules, 1, "CAN'T"), null);
  assert.deepEqual(renameShortcut(rules, 1, "otw"), [["can't", "cannot"], ["otw", "on my way"]]);
  // A shortcut may take a new case or apostrophe of its own trigger.
  assert.deepEqual(renameShortcut(rules, 0, "can’t"), [["can’t", "cannot"], ["omw", "on my way"]]);
});
