/** Layout rules for the settings previews and charts. Pure, so `layout.test.mjs` can run them. */

/** The preview pill's left edge: at the fixed word, but kept `margin` px inside both edges of a box
 * `boxWidth` wide. A pill wider than the box starts at the left margin. */
export function pillLeft(x: number, boxWidth: number, pillWidth: number, margin = 8): number {
  return Math.max(margin, Math.min(x, boxWidth - pillWidth - margin));
}

/** A day's bar class in the 30-day chart: an empty day is grey even when it is today. */
export function barClass(value: number, index: number, count: number): "zero" | "today" | undefined {
  return value === 0 ? "zero" : index === count - 1 ? "today" : undefined;
}
