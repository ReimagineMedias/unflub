// Source checks on public copy that need no build: spelling and plain words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../src/", import.meta.url));

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.(astro|ts)$/.test(e.name) ? [join(dir, e.name)] : [],
  );
}

test("the site spells license the US way, as the rest of its copy does", () => {
  for (const file of files(src)) assert.doesNotMatch(readFileSync(file, "utf8"), /licence/i, file);
});

test("home page sections say what unflub does, not how Windows hooks work", () => {
  for (const file of files(join(src, "components"))) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /keyboard hook/i, file);
  }
});
