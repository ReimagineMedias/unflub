import assert from "node:assert/strict";
import { test } from "node:test";
import { systemActionAccent, systemTourKeyAccent } from "./accentContrast.ts";

const fromHex = (hex) => [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16));

function luminance(rgb) {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const accents = [
  "#000000", "#444444", "#808080", "#bbbbbb", "#ffffff", "#0078d4",
  "#005fb8", "#60cdff", "#ff0000", "#00ff00", "#0000ff", "#a83d83", "#ffff00",
];

for (const dark of [false, true]) {
  test("System tour keycap meets 4.5:1 in " + (dark ? "dark" : "light") + " mode", () => {
    for (const backdrop of [0, 255]) {
      const pill = (dark ? 44 : 249) * 0.78 + backdrop * 0.22;
      const keycap = pill * 0.88 + (dark ? 255 : 27) * 0.12;
      const background = luminance([keycap, keycap, keycap]);
      for (const accent of accents) {
        const shade = systemTourKeyAccent(accent, dark);
        const ink = luminance(fromHex(shade));
        const contrast = (Math.max(background, ink) + 0.05) / (Math.min(background, ink) + 0.05);
        assert.ok(contrast >= 4.5, accent + " on " + backdrop + " returned " + shade + " at " + contrast);
      }
    }
  });
}

const contrast = (a, b) => {
  const [x, y] = [luminance(fromHex(a)), luminance(fromHex(b))];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

test("System action accent is a light tint under black text in dark mode", () => {
  for (const accent of accents) {
    const shade = systemActionAccent(accent, true);
    assert.ok(contrast(shade, "#000000") >= 8.5, accent + " returned " + shade);
  }
  // Windows' default blue no longer stops at the mid blue #0d7fd6.
  assert.notEqual(systemActionAccent("#0078d4", true), "#0d7fd6");
});

test("System action accent keeps 5:1 under white text in light mode", () => {
  for (const accent of accents) {
    const shade = systemActionAccent(accent, false);
    assert.ok(contrast(shade, "#ffffff") >= 5, accent + " returned " + shade);
  }
});
