import assert from "node:assert/strict";
import { test } from "node:test";
import { isRuleTarget, rulesFit } from "./dictionary.ts";

test("a shortcut never becomes blank text, as settings.rs `fits` checks (#213)", () => {
  for (const blank of ["", " ", "\n", " \t\n "]) assert.equal(isRuleTarget(blank), false, JSON.stringify(blank));
  assert.equal(isRuleTarget("on my way"), true);
  assert.equal(isRuleTarget("1 Main St\nOttawa\t"), true);
  assert.equal(isRuleTarget("a\u0000b"), false);
  assert.equal(isRuleTarget("y".repeat(256)), true);
  assert.equal(isRuleTarget("y".repeat(257)), false);
});

test("the browser preview rejects the rules the app rejects", () => {
  assert.equal(rulesFit([["omw", "on my way"]]), true);
  assert.equal(rulesFit([["omw", ""]]), false);
  assert.equal(rulesFit([["omw", "   "]]), false);
  assert.equal(rulesFit([[" ", "on my way"]]), false);
  assert.equal(rulesFit([["x".repeat(65), "on my way"]]), false);
});
