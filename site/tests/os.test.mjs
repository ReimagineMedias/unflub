// src/scripts/os.ts runs at import against the browser's globals, so this test stands in a small Windows browser
// and loads it with Node's type stripping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// os.ts imports "./download-core" the way Vite resolves it, without the extension Node needs.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "./download-core" && context.parentURL?.endsWith("/os.ts")) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const EDGE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0";

test("arch settles within its 500 ms cap when the browser never answers", async () => {
  const dataset = {};
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      userAgent: EDGE,
      platform: "Win32",
      maxTouchPoints: 0,
      userAgentData: { platform: "Windows", mobile: false, getHighEntropyValues: () => new Promise(() => {}) },
    },
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { documentElement: { dataset }, querySelectorAll: () => [] },
  });
  const started = performance.now();
  const { arch } = await import("../src/scripts/os.ts");
  const result = await Promise.race([arch, new Promise((resolve) => setTimeout(() => resolve("still waiting"), 1000))]);
  const took = performance.now() - started;
  assert.equal(result, null, "falls back to the API's x64 default");
  assert.ok(took < 700, `settled after ${Math.round(took)} ms`);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(dataset.os, "windows");
  assert.equal(dataset.arch, "x86_64");
});
