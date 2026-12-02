import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Declarations of every rule whose selector list names `selector`, later rules winning. */
function declarations(selector) {
  const found = {};
  for (const [, selectors, body] of css.matchAll(/([^{}]+){([^{}]*)}/g)) {
    if (!selectors.split(",").map((s) => s.trim()).includes(selector)) continue;
    for (const declaration of body.split(";")) {
      const at = declaration.indexOf(":");
      if (at > 0) found[declaration.slice(0, at).trim()] = declaration.slice(at + 1).trim();
    }
  }
  return found;
}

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
  assert.equal(declarations(".slider")["min-width"] === "240px", false);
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
