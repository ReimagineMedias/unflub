import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** Every selector in the file (media blocks included), split at commas. */
const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((match) => match[1].split(",").map((s) => s.trim()));

test("sidebar page-button rules never reach the power switch", () => {
  const navButtons = selectors.filter((s) => /\.nav\b.*\bbutton\b/.test(s));
  assert.ok(navButtons.length > 0);
  for (const selector of navButtons) assert.match(selector, /:not\(\.power\)/, selector);
});

test("placeholders use the muted text colour at full opacity", () => {
  assert.match(css, /::placeholder\s*\{[^}]*color:\s*var\(--muted\)[^}]*opacity:\s*1/);
});

test("the readable System keycap applies to every pill, not only the tour's", () => {
  assert.ok(selectors.includes('[data-theme="system"] .pill kbd'));
});

test("forced colors draw a visible outline on focused text fields", () => {
  const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
  const block = forced.slice(0, forced.indexOf("\n}\n"));
  for (const field of [".add input:focus", ".rule input:focus", ".practice textarea:focus"]) {
    const escaped = field.replace(/[.:]/g, "\\$&");
    assert.match(block, new RegExp(escaped + String.raw`[^{]*\{[^}]*outline:\s*2px solid Highlight`), field);
  }
});

test("selected segmented options are styled by aria-checked (radio buttons)", () => {
  assert.ok(selectors.includes('.seg button[aria-checked="true"]'));
  assert.ok(!selectors.some((s) => s.startsWith(".seg button[aria-pressed")));
});

test("the top-words bar stops before the button column", () => {
  assert.match(css, /\.top-words li i\s*\{[^}]*grid-column:\s*1 \/ -2/);
});
