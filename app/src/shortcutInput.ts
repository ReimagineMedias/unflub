const MODIFIERS = new Set(["Control", "Alt", "AltGraph", "Shift", "Meta", "OS", "CapsLock"]);

type Press = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

/** What a key press in the pause shortcut recorder means. `null` leaves it to the browser
 * (Tab moves focus; a modifier alone waits for the key). The chord uses the physical key
 * (`code`), so the layout and AltGr don't change the letter. Matches `normalise_shortcut`. */
export function shortcutInput(e: Press):
  | null
  | { kind: "save" | "cancel" | "clear" | "invalid" }
  | { kind: "chord" | "altgr"; chord: string } {
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
  if (MODIFIERS.has(e.key) || (plain && e.key === "Tab")) return null;
  if (plain && !e.shiftKey) {
    if (e.key === "Escape") return { kind: "cancel" };
    if (e.key === "Backspace" || e.key === "Delete") return { kind: "clear" };
    if (e.key === "Enter") return { kind: "save" };
  }
  const key = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code);
  const held = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift"].filter(Boolean);
  if (!key || e.metaKey || held.length < 2) return { kind: "invalid" };
  const chord = [...held, key[1] ?? key[2]].join("+");
  // Windows sends AltGr as Ctrl+Alt, so Ctrl+Alt+Q would swallow AltGr+Q.
  return { kind: e.ctrlKey && e.altKey && !e.shiftKey ? "altgr" : "chord", chord };
}
