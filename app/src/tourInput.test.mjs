import assert from "node:assert/strict";
import { test } from "node:test";
import { practiceInput } from "./tourInput.ts";

test("a repeated Backspace releases the hold and deletes, while a fresh press can undo", () => {
  assert.deepEqual(practiceInput({ key: "Backspace", repeat: true }), {
    sent: "Reset", key: "Backspace", preventDefault: true,
  });
  assert.equal(practiceInput({ key: "Backspace", repeat: false }).sent, "Backspace");
  assert.deepEqual(practiceInput({ key: "x", repeat: true }), {
    sent: "Reset", key: "x", preventDefault: true,
  });
});

test("shortcuts and Tab reset the practice engine and keep their browser behavior", () => {
  for (const event of [
    { key: "Backspace", ctrlKey: true },
    { key: "x", altKey: true },
    { key: "a", metaKey: true },
    { key: "Tab" },
    { key: "Tab", shiftKey: true },
  ]) {
    assert.deepEqual(practiceInput(event), { sent: "Reset", key: null, preventDefault: false });
  }
  assert.equal(practiceInput({ key: "Backspace", shiftKey: true }).sent, "Reset");
  assert.equal(practiceInput({ key: "T", shiftKey: true }).sent, "T");
  assert.equal(practiceInput({ key: "Process", isComposing: true }), null);
});

test("the tour quotes the practice box's defaults and adds your setting only when it differs", async () => {
  const { ownUndoSetting, PRACTICE_UNDO } = await import("./tourInput.ts");
  const { en } = await import("./i18n/en.ts");
  const { readFile } = await import("node:fs/promises");
  // The practice engine (tour.rs) pins the same defaults.
  const engine = await readFile(new URL("../src-tauri/src/tour.rs", import.meta.url), "utf8");
  assert.match(engine, /undo_mode: UndoMode::Twice,\s+learn_after_undos: 2,/);
  assert.deepEqual(PRACTICE_UNDO, { undoMode: "twice", learnAfterUndos: 2 });
  assert.equal(ownUndoSetting({ undoMode: "twice", learnAfterUndos: 2 }), null);
  assert.deepEqual(ownUndoSetting({ undoMode: "twice", learnAfterUndos: 1 }),
    { undo: "tour.undo.yours.twice", learn: "tour.undo.yours.one", n: 1 });
  assert.deepEqual(ownUndoSetting({ undoMode: "once", learnAfterUndos: 2 }),
    { undo: "tour.undo.yours.once", learn: "tour.undo.yours.many", n: 2 });
  assert.deepEqual(ownUndoSetting({ undoMode: "off", learnAfterUndos: 0 }),
    { undo: "tour.undo.yours.off", learn: "tour.undo.yours.never", n: 0 });
  for (const mode of ["twice", "once", "off"]) assert.ok(en[`tour.undo.yours.${mode}`], mode);
  assert.match(en["tour.undo.done"], /twice/);
});
