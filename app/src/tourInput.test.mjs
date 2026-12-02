import assert from "node:assert/strict";
import { test } from "node:test";
import { practiceCommit, practiceInput, practiceText } from "./tourInput.ts";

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

test("AltGr characters are left to the browser and its modifiers alone change nothing (#92)", () => {
  // German AltGr+Q and Polish AltGr+L report Ctrl+Alt with the typed character.
  assert.equal(practiceInput({ key: "@", ctrlKey: true, altKey: true }), null);
  assert.equal(practiceInput({ key: "ł", ctrlKey: true, altKey: true }), null);
  // Pressing AltGr reports Control then AltGraph; neither may reset the word being typed.
  assert.equal(practiceInput({ key: "Control", ctrlKey: true }), null);
  assert.equal(practiceInput({ key: "AltGraph", ctrlKey: true, altKey: true }), null);
  // Ctrl+Alt with a key that types nothing is still a shortcut.
  assert.equal(practiceInput({ key: "Backspace", ctrlKey: true, altKey: true }).sent, "Reset");
  assert.equal(practiceInput({ key: "q", ctrlKey: true, altKey: true, metaKey: true }).sent, "Reset");
});

test("text without a predicted key goes to the engine as typed keys (#92)", () => {
  assert.deepEqual(practiceText({ inputType: "insertText", data: "@", isComposing: false }), ["@"]);
  assert.deepEqual(practiceText({ inputType: "insertText", data: "teh ", isComposing: false }), ["t", "e", "h", " "]);
  assert.deepEqual(practiceText({ inputType: "insertFromDictation", data: null, isComposing: false,
    dataTransfer: { getData: () => "a\r\nb" } }), ["a", "\n", "b"]);
  assert.deepEqual(practiceText({ inputType: "insertText", data: "😀ł", isComposing: false }), ["😀", "ł"]);
  assert.deepEqual(practiceText({ inputType: "insertLineBreak", data: null, isComposing: false }), ["\n"]);
  assert.deepEqual(practiceText({ inputType: "deleteContentBackward", data: null, isComposing: false }), ["Backspace"]);
  assert.equal(practiceText({ inputType: "insertText", data: "", isComposing: false }), null);
  // A replaced word may sit anywhere: keep it as chosen, uncorrected.
  assert.equal(practiceText({ inputType: "insertReplacementText", data: null, isComposing: false }), "keep");
  // Paste, drop, cut and undo stay as they were: the box puts the text back.
  for (const inputType of ["insertFromPaste", "insertFromDrop", "deleteByCut", "historyUndo", "deleteWordBackward"]) {
    assert.equal(practiceText({ inputType, data: null, isComposing: false }), null, inputType);
  }
});

test("an IME composition is never fought, and its result is checked when it lands (#92)", () => {
  assert.equal(practiceText({ inputType: "insertCompositionText", data: "に", isComposing: true }), null);
  assert.equal(practiceText({ inputType: "insertText", data: "x", isComposing: true }), null);
  assert.equal(practiceInput({ key: "Process", isComposing: false }), null);
  assert.equal(practiceInput({ key: "Enter", isComposing: true }), null);
  // Committed at the end of the box: drop it and send it, so "teh " is still fixed.
  assert.deepEqual(practiceCommit("I said teh ", 11, "teh "), { strip: "teh ", keys: ["t", "e", "h", " "] });
  assert.deepEqual(practiceCommit("日本語", 3, "日本語"), { strip: "日本語", keys: ["日", "本", "語"] });
  // Committed mid-box: keep it, uncorrected.
  assert.equal(practiceCommit("ab日本 cd", 4, "日本"), "keep");
  assert.equal(practiceCommit("abc", 3, "x"), "keep");
  // Cancelled: nothing landed.
  assert.equal(practiceCommit("abc", 3, ""), null);
});
