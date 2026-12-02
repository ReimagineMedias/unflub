import assert from "node:assert/strict";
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
