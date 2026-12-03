/** Keyboard focus rules shared by the settings controls. Pure, so `keyboard.test.mjs` can run them. */

/** The option a key moves to in a segmented control (a radio group): arrows wrap, Home and End jump.
 * `null` for any other key. */
export function segmentTarget(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return (index + 1) % count;
    case "ArrowLeft":
    case "ArrowUp":
      return (index - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/** After removing item `index`, the item that takes focus: the one that moved into its place, else the
 * new last one. `null` when nothing is left (focus goes to the add field). */
export function focusAfterRemoval(index: number, remaining: number): number | null {
  return remaining > 0 ? Math.min(index, remaining - 1) : null;
}

/** Whether the window should focus the page title after switching from view `from` to `to`. Not on
 * the first render (`null`), and not into the tour, which focuses its own heading. */
export function focusTitleAfter(from: string | null, to: string | null): boolean {
  return from !== null && to !== null && from !== to && to !== "tour";
}
