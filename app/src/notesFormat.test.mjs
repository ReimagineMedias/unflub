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

test("commit links from the GitHub notes are dropped", () => {
  const [list] = parseNotes("- Fix ([abc1234](https://github.com/ReimagineMedias/unflub/commit/abc1234))");
  assert.deepEqual(list.items, ["Fix"]);
});
