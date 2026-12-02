import type { StringKey } from "./i18n/en.ts";
import type { Settings } from "./types.ts";

const RESET_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "Delete"]);

/** What to send to the practice engine, and which key to apply if it passes. */
export function practiceInput(event: KeyboardEvent) {
  const { key, repeat, ctrlKey, metaKey, altKey, shiftKey, isComposing } = event;
  if (isComposing) return null;
  if (ctrlKey || metaKey || altKey || key === "Shift" || key === "Tab") {
    return { sent: "Reset", key: null, preventDefault: false };
  }
  const typed = key === "Backspace" ? key : key === "Enter" ? "\n" : [...key].length === 1 ? key : null;
  if (typed === null && !RESET_KEYS.has(key)) return null;
  // Reset releases a held Backspace without letting this key undo or start another hold.
  const sent = repeat || (shiftKey && key === "Backspace") ? "Reset" : typed ?? "Reset";
  return { sent, key: typed, preventDefault: true };
}

/** The practice box always uses the shipped undo defaults (`engine_for` in `tour.rs`). */
export const PRACTICE_UNDO = { undoMode: "twice", learnAfterUndos: 2 } as const;

/** The user's own undo setting, in words, when it differs from the practice box's. */
export function ownUndoSetting({ undoMode, learnAfterUndos: n }: Pick<Settings, "undoMode" | "learnAfterUndos">) {
  if (undoMode === PRACTICE_UNDO.undoMode && n === PRACTICE_UNDO.learnAfterUndos) return null;
  const undo: StringKey = `tour.undo.yours.${undoMode}`;
  const learn: StringKey = n === 0 ? "tour.undo.yours.never" : n === 1 ? "tour.undo.yours.one" : "tour.undo.yours.many";
  return { undo, learn, n };
}
