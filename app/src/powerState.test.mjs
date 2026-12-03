import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { powerState, switchedOn } from "./powerState.ts";

test("the switch says unflub paused itself while another app interferes (#207)", () => {
  assert.equal(powerState({ enabled: true, paused: false, interference: true }), "self-paused");
  assert.equal(powerState({ enabled: true, paused: false, interference: false }), "on");
});

test("a pause the user chose wins over a self-pause", () => {
  assert.equal(powerState({ enabled: false, paused: false, interference: true }), "paused");
  assert.equal(powerState({ enabled: true, paused: true, interference: true }), "paused");
  assert.equal(powerState({ enabled: true, paused: true, interference: false }), "paused");
});

test("paused by itself, the switch stays on, so a click turns autocorrect off as it shows", () => {
  assert.equal(switchedOn("on"), true);
  assert.equal(switchedOn("self-paused"), true);
  assert.equal(switchedOn("paused"), false);
});

test("the paused-by-itself label keeps the capsule's text colour (#207)", () => {
  // --muted on the filled capsule is about 4.3:1 in paper dark and ink dark, under 4.5.
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (selector.includes(".self-paused")) assert.doesNotMatch(body, /(^|[;\s])color:/, selector.trim());
  }
});
