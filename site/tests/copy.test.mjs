// Checks on public copy: spelling, plain words and distinct control names (the last one reads dist/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "node-html-parser";

const src = fileURLToPath(new URL("../src/", import.meta.url));

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.(astro|ts)$/.test(e.name) ? [join(dir, e.name)] : [],
  );
}

test("the site spells license the US way, as the rest of its copy does", () => {
  for (const file of files(src)) assert.doesNotMatch(readFileSync(file, "utf8"), /licence/i, file);
});

test("README and launch posts don't promise a first-run usage stats choice", () => {
  // The tour has no usage stats switch; Settings > Privacy has it (owner, 2026-11-25).
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const posts = join(root, "docs/launch/posts");
  const docs = [join(root, "README.md"), ...readdirSync(posts).map((name) => join(posts, name))];
  const promise = /(choose|choice|asks|say no|turn (them|it) off)[^.]*\bfirst[- ]run\b|\bfirst[- ]run\b[^.]*\b(asks|choice|choose)\b/i;
  for (const file of docs) assert.doesNotMatch(readFileSync(file, "utf8"), promise, file);
});

test("home page sections say what unflub does, not how Windows hooks work", () => {
  for (const file of files(join(src, "components"))) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /keyboard hook/i, file);
  }
});

test("each demo's pause button has its own name", (t) => {
  const home = new URL("../dist/index.html", import.meta.url);
  if (!existsSync(home)) return t.skip("run npm run build first");
  const names = parse(readFileSync(home, "utf8"))
    .querySelectorAll("[data-demo-toggle]")
    .map((b) => b.getAttribute("aria-label"));
  assert.ok(names.length >= 3, `found ${names.length} demo buttons`);
  assert.equal(new Set(names).size, names.length, names.join(" | "));
});
