import assert from "node:assert/strict";
import { test } from "node:test";
import { en } from "./i18n/en.ts";

const strings = Object.entries(en);

test("window strings use plain words, not developer terms", () => {
  // "install ID" is banned in user copy (owner, 2026-11-17): say "an ID for your copy of unflub".
  const banned = /install ID|keyboard hook|takes focus|saved as Unicode|does without it/i;
  for (const [key, text] of strings) assert.doesNotMatch(text, banned, key);
});

test("an update that isn't downloaded yet says it downloads before the restart", () => {
  assert.match(en["about.downloadRestart"], /^Download/);
  assert.doesNotMatch(en["about.available.hint"], /Restart now/);
  assert.match(en["about.available.hint"], /downloads/);
  assert.doesNotMatch(en["about.ready.hint"], /unflub\. unflub/);
});

test("window strings use contractions and no em dashes", () => {
  for (const [key, text] of strings) {
    assert.doesNotMatch(text, /\b(could|can|does|did|is|was) not\b/i, key);
    assert.doesNotMatch(text, /—/, key);
  }
});
