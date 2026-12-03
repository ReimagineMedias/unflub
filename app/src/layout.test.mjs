import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { barClass, pillLeft } from "./layout.ts";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Splits the stylesheet into rules, each tagged with the at-rule prelude it sits in ("" at the top level). */
function rules(text, within = "") {
  const found = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "}") start = i + 1;
    if (text[i] !== "{") continue;
    const head = text.slice(start, i).trim();
    let depth = 1, end = i + 1;
    for (; end < text.length && depth > 0; end++) depth += text[end] === "{" ? 1 : text[end] === "}" ? -1 : 0;
    const body = text.slice(i + 1, end - 1);
    if (head.startsWith("@")) found.push(...rules(body, head));
    else found.push({ within, selectors: head.split(",").map((s) => s.trim()), body });
    i = end - 1;
    start = end;
  }
  return found;
}
const parsed = rules(css);

/** Declarations of every rule whose selector list names `selector`, later rules winning. Only
 * top-level rules count unless `within` names an at-rule prelude, e.g. "@media (max-width: 760px)". */
function declarations(selector, within = "") {
  const found = {};
  for (const rule of parsed) {
    if (rule.within !== within || !rule.selectors.includes(selector)) continue;
    for (const declaration of rule.body.split(";")) {
      const at = declaration.indexOf(":");
      if (at > 0) found[declaration.slice(0, at).trim()] = declaration.slice(at + 1).trim();
    }
  }
  return found;
}

test("rules inside a media query don't count as top-level ones", () => {
  assert.equal(declarations(".update-row .actions")["flex-direction"], undefined);
  assert.equal(declarations(".update-row .actions", "@media (max-width: 760px)")["flex-direction"], "column");
  assert.equal(declarations(".switch", "@media (forced-colors: active)")["forced-color-adjust"], "none");
});

// #201: `.sr-only` is absolutely positioned. Without a positioned scroll container it lands below
// the page and the whole window scrolls, cutting off the sidebar.
test("only main scrolls, and it holds absolutely positioned content", () => {
  assert.equal(declarations("html").overflow, "hidden");
  assert.equal(declarations("body").overflow, "hidden");
  const main = declarations("main");
  assert.equal(main.position, "relative");
  assert.equal(main["overflow-y"], "auto");
  assert.equal(declarations(".sr-only").position, "absolute");
});

// #202: without a color-scheme, dark themes keep light scrollbars, slider tracks and file inputs.
test("native controls follow the light or dark mode", () => {
  assert.equal(declarations('[data-mode="light"] body')["color-scheme"], "light");
  assert.equal(declarations('[data-mode="dark"] body')["color-scheme"], "dark");
  assert.ok(declarations("main")["scrollbar-color"], "main has a themed scrollbar");
});

// #203: at 680x520 a fixed-width slider squeezed hints to one word per line, and tags split.
test("row labels keep room beside sliders, and tags stay on one line", () => {
  assert.notEqual(declarations(".row .label")["min-width"] ?? "0", "0");
  assert.equal(declarations(".slider").flex, "0 1 240px");
  assert.equal(declarations(".slider")["min-width"], "9rem");
  assert.equal(declarations(".slider input")["min-width"], "0");
  assert.equal(declarations(".tag")["white-space"], "nowrap");
  assert.equal(declarations(".btn")["white-space"], "nowrap");
});

// #206: four banner buttons beside the message wrapped into a ragged stack.
test("a banner's message takes its own line when the buttons don't fit", () => {
  assert.equal(declarations(".banner")["flex-wrap"], "wrap");
  assert.match(declarations(".banner > span").flex ?? "", /^1 1 /);
});

// #210: shortcut rows share one grid, so the inputs line up above the Add button.
test("shortcut rows share the list's columns", () => {
  assert.equal(declarations(".rules")["grid-template-columns"], "1fr 18px 1.6fr auto");
  assert.equal(declarations(".rule")["grid-template-columns"], "subgrid");
});

// #211: only the row's title is bold, not a status line inside its hint.
test("only a row's own title is bold", () => {
  assert.equal(declarations(".row .label span")["font-weight"], undefined);
  assert.equal(declarations(".row .label > span")["font-weight"], "600");
});

// #211: the struck word on the "Undo?" pill was about 2.6:1.
test("the struck word on the Undo? pill reads at 4.5:1", () => {
  const hex = (h) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  const luminance = (rgb) => {
    const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const opacity = Number(declarations(".pill.asking s").opacity ?? declarations(".pill s").opacity ?? 1);
  for (const selector of [".pill.asking", '[data-mode="dark"] .pill.asking']) {
    const { background, color } = declarations(selector);
    const bg = hex(background), ink = hex(color).map((v, i) => v * opacity + bg[i] * (1 - opacity));
    const [hi, lo] = [luminance(ink), luminance(bg)].sort((a, b) => b - a);
    assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5, selector);
  }
});

// A segment beside its label must not wrap at 680 px (Light or dark).
test("a segment beside its label keeps its width", () => {
  assert.equal(declarations(".row > .seg-group").flex, "none");
  assert.equal(declarations(".row:has(> .seg-group) > .label")["min-width"], "0");
});

// At 680 px, Restart now and Later side by side squeezed the release notes to a few words a line.
test("update buttons stack at the smallest window size", () => {
  assert.equal(declarations(".update-row .actions", "@media (max-width: 760px)")["flex-direction"], "column");
});

test("the preview pill stays inside its box", () => {
  // 680x520 Appearance: the pill ran 34 px past the box's right edge.
  assert.equal(pillLeft(300, 330, 64), 258);
  assert.equal(pillLeft(100, 330, 64), 100);
  assert.equal(pillLeft(-6, 330, 64), 8);
  assert.equal(pillLeft(200, 60, 64), 8);
});

test("an empty today is drawn as an empty day, not lit", () => {
  assert.equal(barClass(0, 29, 30), "zero");
  assert.equal(barClass(3, 29, 30), "today");
  assert.equal(barClass(0, 3, 30), "zero");
  assert.equal(barClass(5, 3, 30), undefined);
});
