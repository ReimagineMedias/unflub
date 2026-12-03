import assert from "node:assert/strict";
import { test } from "node:test";
import { shortcutInput } from "./shortcutInput.ts";

const press = (code, mods = {}, key = code.replace(/^(Key|Digit)/, "").toLowerCase()) => ({
  key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods,
});

test("records the chord from the physical key, in the order the app saves it", () => {
  assert.deepEqual(shortcutInput(press("KeyU", { shiftKey: true, ctrlKey: true }, "U")), { kind: "chord", chord: "Ctrl+Shift+U" });
  assert.deepEqual(shortcutInput(press("Digit1", { altKey: true, shiftKey: true }, "!")), { kind: "chord", chord: "Alt+Shift+1" });
  assert.deepEqual(shortcutInput(press("KeyQ", { ctrlKey: true, altKey: true, shiftKey: true }, "Q")),
    { kind: "chord", chord: "Ctrl+Alt+Shift+Q" });
});

test("Ctrl+Alt alone is refused because Windows sends AltGr as Ctrl+Alt", () => {
  // AltGr+Q on a German keyboard types "@" and arrives as Ctrl+Alt+KeyQ.
  assert.deepEqual(shortcutInput(press("KeyQ", { ctrlKey: true, altKey: true }, "@")), { kind: "altgr", chord: "Ctrl+Alt+Q" });
});

test("Escape cancels, Backspace clears, Enter saves, Tab and lone modifiers are left alone", () => {
  assert.deepEqual(shortcutInput(press("Escape", {}, "Escape")), { kind: "cancel" });
  assert.deepEqual(shortcutInput(press("Backspace", {}, "Backspace")), { kind: "clear" });
  assert.deepEqual(shortcutInput(press("Delete", {}, "Delete")), { kind: "clear" });
  assert.deepEqual(shortcutInput(press("Enter", {}, "Enter")), { kind: "save" });
  assert.equal(shortcutInput(press("Tab", {}, "Tab")), null);
  assert.equal(shortcutInput(press("Tab", { shiftKey: true }, "Tab")), null);
  assert.equal(shortcutInput(press("ControlLeft", { ctrlKey: true }, "Control")), null);
  assert.equal(shortcutInput(press("ShiftLeft", { ctrlKey: true, shiftKey: true }, "Shift")), null);
});

test("one modifier, the Windows key, or a key that isn't a letter or digit is invalid", () => {
  for (const [code, mods] of [
    ["KeyA", {}],
    ["KeyA", { ctrlKey: true }],
    ["KeyA", { ctrlKey: true, shiftKey: true, metaKey: true }],
    ["F4", { ctrlKey: true, altKey: true }],
    ["Numpad1", { ctrlKey: true, shiftKey: true }],
    ["Space", { ctrlKey: true, shiftKey: true }],
  ]) {
    assert.deepEqual(shortcutInput(press(code, mods)), { kind: "invalid" }, `${code} ${JSON.stringify(mods)}`);
  }
});
