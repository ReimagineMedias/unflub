// node --test scripts/*.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { appNotes, MAX_APP_NOTES } from "./register-release.mjs";

const link = "[See all changes](https://github.com/ReimagineMedias/unflub/releases/tag/v0.2.0-beta.1)";

test("short notes pass unchanged", () => {
  assert.equal(appNotes("New:\n- One\n", "0.2.0-beta.1"), "New:\n- One");
});

test("long notes end on a whole line, then link the full list (#242)", () => {
  const lines = ["New:"];
  for (let i = 0; lines.join("\n").length < 6589; i++) lines.push(`- Change number ${i} with some words`);
  lines.push("", "Fixes:", "- The last fix");
  const notes = lines.join("\n");
  const out = appNotes(notes, "0.2.0-beta.1");
  assert.ok(out.length <= MAX_APP_NOTES, `${out.length}`);
  assert.ok(out.endsWith(`\n\n${link}`), out.slice(-200));
  const kept = out.slice(0, -link.length).trimEnd();
  assert.ok(notes.startsWith(kept));
  assert.equal(notes[kept.length], "\n", "cut at a line end");
  assert.ok(kept.length > MAX_APP_NOTES - 200, `kept ${kept.length}`);
});

test("a section title isn't left without its items", () => {
  const notes = `New:\n${"- a\n".repeat(20)}\nFixes:\n${"- b\n".repeat(50)}`;
  // Room for everything up to the first fix.
  const max = notes.indexOf("- b") + link.length + 2;
  assert.ok(notes.trim().length > max);
  const out = appNotes(notes, "0.2.0-beta.1", max);
  assert.ok(out.length <= max);
  assert.ok(!out.includes("Fixes:"), out);
  assert.ok(out.endsWith(`- a\n\n${link}`), out);
});

test("one line too long for the limit leaves only the link", () => {
  assert.equal(appNotes("x".repeat(5000), "0.2.0-beta.1"), link);
});
