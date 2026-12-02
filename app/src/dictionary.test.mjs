import assert from "node:assert/strict";
import { test } from "node:test";
import { isRuleTarget, isTypedRuleTarget, rulesFit } from "./dictionary.ts";

test("a shortcut never becomes empty text, as settings.rs `fits` checks (#213)", () => {
  assert.equal(isRuleTarget(""), false);
  assert.equal(isRuleTarget("on my way"), true);
  assert.equal(isRuleTarget("1 Main St\nOttawa\t"), true);
  assert.equal(isRuleTarget("a\u0000b"), false);
  assert.equal(isRuleTarget("y".repeat(256)), true);
  assert.equal(isRuleTarget("y".repeat(257)), false);
});

test("whitespace alone is a real replacement: a new line or a no-break space", () => {
  for (const space of ["\n", " ", " "]) assert.equal(isRuleTarget(space), true, JSON.stringify(space));
  assert.equal(rulesFit([["nl", "\n"], ["nbsp", " "]]), true);
});

test("typing in the field saves only text with something in it; blank goes back on blur", () => {
  for (const blank of ["", " ", " \t "]) assert.equal(isTypedRuleTarget(blank), false, JSON.stringify(blank));
  assert.equal(isTypedRuleTarget("on my way"), true);
  assert.equal(isTypedRuleTarget("y".repeat(257)), false);
});

test("the browser preview rejects the rules the app rejects", () => {
  assert.equal(rulesFit([["omw", "on my way"]]), true);
  assert.equal(rulesFit([["omw", ""]]), false);
  assert.equal(rulesFit([["", "on my way"]]), false);
  assert.equal(rulesFit([["x".repeat(65), "on my way"]]), false);
});
