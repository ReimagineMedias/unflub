import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
/** The body of `export function name` up to the next top-level export. */
const body = (text, name) => {
  const start = text.indexOf(`export function ${name}`);
  assert.ok(start >= 0, name);
  const end = text.indexOf("\nexport ", start + 1);
  return text.slice(start, end < 0 ? undefined : end);
};

test("the components use the tested pure rules", () => {
  const components = source("./components.tsx");
  assert.match(body(components, "Segmented"), /segmentTarget\(/);
  assert.match(body(components, "Sparkline"), /barClass\(/);
  assert.match(body(components, "RuleList"), /renameShortcut\(/);
  assert.match(body(source("./PrivacyPage.tsx"), "PrivacyPage"), /sendsUsageStats\(/);
});
