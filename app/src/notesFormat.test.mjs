import assert from "node:assert/strict";
import { test } from "node:test";
import { parseNotes } from "./notesFormat.ts";

const kinds = (notes) => parseNotes(notes).map((b) => (b.kind === "heading" ? `h:${b.text}` : b.kind));

test("Markdown headings and lists become blocks", () => {
  assert.deepEqual(kinds("## New\n- One\n- Two\n\n## Fixes\n1. Three"), ["h:New", "list", "h:Fixes", "list"]);
});

test("a 'Title:' line above a list is a heading, as older app notes wrote them", () => {
  assert.deepEqual(kinds("New:\n- One\n\nFixes:\n- Two\n"), ["h:New", "list", "h:Fixes", "list"]);
});

test("a sentence ending in a colon without a list after it stays a paragraph", () => {
  assert.deepEqual(kinds("Read this first:\nit matters."), ["paragraph"]);
});

test("only the release-notes section titles become headings, not any line ending in a colon", () => {
  assert.deepEqual(kinds("This release fixes:\n- a\n- b"), ["paragraph", "list"]);
  assert.deepEqual(kinds("Faster:\n- a\n\nBreaking changes:\n- b\n\nOther changes:\n- c"), [
    "h:Faster",
    "list",
    "h:Breaking changes",
    "list",
    "h:Other changes",
    "list",
  ]);
});

test("commit links from the GitHub notes are dropped", () => {
  const [list] = parseNotes("- Fix ([abc1234](https://github.com/ReimagineMedias/unflub/commit/abc1234))");
  assert.deepEqual(list.items, ["Fix"]);
});
