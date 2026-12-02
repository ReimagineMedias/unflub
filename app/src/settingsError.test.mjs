import assert from "node:assert/strict";
import { test } from "node:test";
import { en } from "./i18n/en.ts";
import { settingsErrorKey } from "./settingsError.ts";

test("each code from the app has its own plain words (#214)", () => {
  const codes = ["invalid", "managed", "installed-only", "pending-edit", "fix-file", "too-large"];
  const keys = codes.map(settingsErrorKey);
  assert.equal(new Set(keys).size, codes.length);
  for (const key of keys) {
    assert.notEqual(key, "settings.error.unknown");
    assert.ok(en[key], key);
  }
});

test("anything else gets the general words, never the raw text", () => {
  for (const reason of ["failed", "Invalid value or limit exceeded for userRules.", new Error("x"), undefined, "toString"]) {
    assert.equal(settingsErrorKey(reason), "settings.error.unknown");
  }
  assert.doesNotMatch(en["settings.error.unknown"], /[{}]/);
});
