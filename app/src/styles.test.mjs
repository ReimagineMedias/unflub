import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** Every selector in the file, split at commas, with the media block it sits in. */
const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((match) => match[1].split(",").map((s) => s.trim()));

test("sidebar page-button rules never reach the power switch", () => {
  const navButtons = selectors.filter((s) => /\.nav\b.*\bbutton\b/.test(s));
  assert.ok(navButtons.length > 0);
  for (const selector of navButtons) assert.match(selector, /:not\(\.power\)/, selector);
});
