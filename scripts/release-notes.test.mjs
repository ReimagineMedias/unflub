import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { appText, writtenNotes } from "./release-notes.mjs";

const script = fileURLToPath(new URL("./release-notes.mjs", import.meta.url));

test("app notes capitalise names that commit subjects write in lower case", () => {
  assert.equal(appText("notepad keeps british and american spellings (#12)"), "Notepad keeps British and American spellings");
  assert.equal(appText("the ui and the cli agree"), "The UI and the CLI agree");
  assert.equal(appText("fixes now land in notepad."), "Fixes now land in Notepad.");
});

test("app notes leave words inside file names, commands and code as written", () => {
  assert.equal(appText("runs unflub-cli in notepad.exe"), "Runs unflub-cli in notepad.exe");
  assert.equal(appText("the ui_scale setting and `cli` flag"), "The ui_scale setting and `cli` flag");
  assert.equal(appText("ui-only change for cli.rs"), "Ui-only change for cli.rs");
});

test("the script still runs from the command line", () => {
  const out = execFileSync(process.execPath, [script, "--app", "--version", "9.9.9"], { encoding: "utf8" });
  assert.ok(out.trim().length > 0);
});

test("hand-written notes in release/notes/<version>.txt replace the generated app notes", () => {
  const dir = mkdtempSync(join(tmpdir(), "unflub-notes-"));
  try {
    writeFileSync(join(dir, "9.9.9.txt"), "New:\r\n- Written by hand\r\n\r\n");
    assert.equal(writtenNotes("9.9.9", dir), "New:\n- Written by hand\n");
    assert.equal(writtenNotes("9.9.8", dir), null);
    writeFileSync(join(dir, "9.9.7.txt"), " \n");
    assert.equal(writtenNotes("9.9.7", dir), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--app prints the hand-written notes for its version, and generated ones without them", () => {
  const run = (version) =>
    execFileSync(process.execPath, [script, "--app", "--version", version], { encoding: "utf8" });
  const file = fileURLToPath(new URL("../release/notes/0.2.0-beta.1.txt", import.meta.url));
  assert.equal(run("0.2.0-beta.1"), readFileSync(file, "utf8").replace(/\r\n/g, "\n").trim() + "\n");
  assert.notEqual(run("9.9.9"), run("0.2.0-beta.1"));
});

test("every hand-written note file is short, plain and uses the About page's section titles", async () => {
  const { parseNotes } = await import("../app/src/notesFormat.ts");
  const dir = fileURLToPath(new URL("../release/notes/", import.meta.url));
  const files = readdirSync(dir).filter((name) => name.endsWith(".txt"));
  assert.ok(files.length > 0);
  for (const name of files) {
    const text = readFileSync(join(dir, name), "utf8");
    assert.ok(text.length < 1500, `${name} is ${text.length} characters`);
    // Banned in user copy (owner, 2026-11-17).
    assert.doesNotMatch(text, /install ID/i, name);
    assert.doesNotMatch(text, /—/, name);
    const headings = parseNotes(text).filter((block) => block.kind === "heading");
    assert.ok(headings.length > 0, `${name} has no section titles`);
  }
});
