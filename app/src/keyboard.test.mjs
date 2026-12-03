import assert from "node:assert/strict";
import { test } from "node:test";
import { focusAfterRemoval, focusTitleAfter, segmentTarget } from "./keyboard.ts";

test("arrow keys move through a segmented control and wrap at the ends", () => {
  assert.equal(segmentTarget("ArrowRight", 0, 3), 1);
  assert.equal(segmentTarget("ArrowDown", 2, 3), 0);
  assert.equal(segmentTarget("ArrowLeft", 0, 3), 2);
  assert.equal(segmentTarget("ArrowUp", 1, 3), 0);
  assert.equal(segmentTarget("Home", 2, 3), 0);
  assert.equal(segmentTarget("End", 0, 3), 2);
});

test("other keys leave a segmented control alone", () => {
  for (const key of ["Tab", "Enter", " ", "a", "Escape"]) assert.equal(segmentTarget(key, 1, 3), null);
  assert.equal(segmentTarget("ArrowRight", 0, 0), null);
});

test("removing an item focuses the one that took its place, then the last, then the add field", () => {
  assert.equal(focusAfterRemoval(0, 2), 0);
  assert.equal(focusAfterRemoval(1, 2), 1);
  assert.equal(focusAfterRemoval(2, 2), 1);
  assert.equal(focusAfterRemoval(0, 0), null);
});

test("leaving the tour or changing page focuses the title; the first render and the tour itself don't", () => {
  assert.equal(focusTitleAfter("tour", "about"), true);
  assert.equal(focusTitleAfter("general", "stats"), true);
  assert.equal(focusTitleAfter(null, "general"), false);
  assert.equal(focusTitleAfter("about", "tour"), false);
  assert.equal(focusTitleAfter("about", "about"), false);
});
