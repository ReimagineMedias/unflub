import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { appText } from "./release-notes.mjs";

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
