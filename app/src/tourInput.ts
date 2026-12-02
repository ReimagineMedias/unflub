const RESET_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "Delete"]);

/** Pressed on their own they change nothing, as in the keyboard hook (translate.rs). */
const MODIFIERS = new Set(["Control", "Alt", "AltGraph", "Meta"]);

/** What to send to the practice engine, and which key to apply if it passes. */
export function practiceInput(event: KeyboardEvent) {
  const { key, repeat, ctrlKey, metaKey, altKey, shiftKey, isComposing } = event;
  // A dead key, AltGr ones included, types nothing yet: the next key brings the character.
  if (isComposing || MODIFIERS.has(key) || key === "Dead") return null;
  // Ctrl+Alt is AltGr on Windows (@ on a German layout, ł on Polish). The browser types the
  // character, if the layout has one, and it reaches the engine through `practiceText`.
  const altGr = event.getModifierState?.("AltGraph") || (ctrlKey && altKey && !metaKey);
  if (altGr && [...key].length === 1) return null;
  if (ctrlKey || metaKey || altKey || key === "Shift" || key === "Tab") {
    return { sent: "Reset", key: null, preventDefault: false };
  }
  const typed = key === "Backspace" ? key : key === "Enter" ? "\n" : [...key].length === 1 ? key : null;
  if (typed === null && !RESET_KEYS.has(key)) return null;
  // Reset releases a held Backspace without letting this key undo or start another hold.
  const sent = repeat || (shiftKey && key === "Backspace") ? "Reset" : typed ?? "Reset";
  return { sent, key: typed, preventDefault: true };
}

/** Text as the keys the practice engine takes: one character each, line breaks as "\n". */
export function textKeys(text: string): string[] {
  return Array.from(text.replace(/\r\n?/g, "\n"));
}

/**
 * A `beforeinput` the keydown handler didn't already take: AltGr characters, voice typing and
 * touch keyboards arrive this way, with no key the box could predict.
 * - `string[]`: stop the browser's edit and send these keys instead, as if typed.
 * - `"keep"`: let the browser make the edit and reset the engine, which can't follow it.
 * - `null`: leave it. An IME owns its text until `compositionend` (`practiceCommit`); anything
 *   else (paste, drop, cut, undo) is put back by the box, as before.
 */
export function practiceText(event: Pick<InputEvent, "inputType" | "data" | "isComposing"> & {
  dataTransfer?: Pick<DataTransfer, "getData"> | null;
}): string[] | "keep" | null {
  if (event.isComposing) return null;
  switch (event.inputType) {
    case "insertText":
    case "insertFromDictation": {
      const text = event.data ?? event.dataTransfer?.getData("text/plain") ?? "";
      return text ? textKeys(text) : null;
    }
    case "insertLineBreak":
    case "insertParagraph":
      return ["\n"];
    case "deleteContentBackward":
      return ["Backspace"];
    // A suggestion that swaps a word anywhere in the box: keep the user's choice, uncorrected.
    case "insertReplacementText":
      return "keep";
    default:
      return null;
  }
}

/**
 * A finished composition (an IME, or voice typing that composes): the box already shows `data`.
 * At the end of the box it goes to the engine so its words are checked like typed ones, and is
 * typed again from the answers once the box has dropped it (`strip`). Anywhere else the engine
 * can't follow, so it stays as written and the engine is reset.
 */
export function practiceCommit(value: string, caret: number, data: string): { strip: string; keys: string[] } | "keep" | null {
  if (!data) return null;
  return caret === value.length && value.endsWith(data) ? { strip: data, keys: textKeys(data) } : "keep";
}

/**
 * Holds the practice box's engine answers while an IME composes: applying one would rewrite the
 * text being composed. `pass` resolves at once when nothing composes, else when it ends.
 */
export class CompositionGate {
  composing = false;
  private waiting: (() => void)[] = [];

  pass(): Promise<void> {
    return this.composing ? new Promise((resolve) => this.waiting.push(resolve)) : Promise.resolve();
  }

  start() {
    this.composing = true;
  }

  end() {
    this.composing = false;
    for (const resolve of this.waiting.splice(0)) resolve();
  }
}

/**
 * The box without the compositions committed at its end (oldest first), so answers that came
 * before them can be applied; the compositions are then typed again from their own answers.
 */
export function dropCommitted(text: string, committed: string[]): string {
  return committed.reduceRight((s, cut) => (s.endsWith(cut) ? s.slice(0, -cut.length) : s), text);
}
