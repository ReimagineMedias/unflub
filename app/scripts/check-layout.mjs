#!/usr/bin/env node
// Browser checks for the settings window, run against the Vite preview (Tauri calls are mocked):
//   cd app; npx vite --port 1434 --strictPort   (in another terminal)
//   node scripts/check-layout.mjs [http://localhost:1434/]
// Needs a local Chrome (CHROME_PATH to override); no Playwright. Not in CI: it needs a browser and
// a running dev server. Exits 1 if any check fails.
//
// - #201: no page makes the window itself scroll, at 880x620 and at the 680x520 minimum.
// - #205: Advanced on Correction stays open after choosing Both.
// - #218: opening Stats moves focus to its title, and a failed load shows a message.
// - Pseudo-locale: with every word in the page 40% longer, nothing in a card or banner runs past its
//   edge at 680x520 (buttons and tags don't wrap, and cards clip what overflows). PSEUDO_STRETCH=3
//   makes every page fail, which shows the check can see an overflow.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const base = process.argv[2] ?? "http://localhost:1434/";
const chrome = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));
if (!chrome) {
  console.error("Chrome not found. Set CHROME_PATH.");
  process.exit(2);
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const profile = mkdtempSync(join(tmpdir(), "unflub-layout-"));
const browser = spawn(chrome, [
  "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "about:blank",
], { stdio: "ignore" });

let port;
for (let i = 0; i < 100 && !port; i++) {
  await sleep(100);
  try {
    port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0];
  } catch { /* not yet */ }
}
const page = (await (await fetch(`http://localhost:${port}/json/list`)).json()).find((t) => t.type === "page");
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((done) => socket.addEventListener("open", done, { once: true }));
let nextId = 0;
const pending = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  pending.get(message.id)?.(message);
  pending.delete(message.id);
});
const send = (method, params = {}) => new Promise((done, fail) => {
  const id = ++nextId;
  pending.set(id, (m) => (m.error ? fail(new Error(`${method}: ${m.error.message}`)) : done(m.result)));
  socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};
const open = async (query, [width, height] = [880, 620]) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `${base}?${query}` });
  await evaluate("for (let i = 0; i < 50 && !document.querySelector('main h1'); i++) await new Promise((r) => setTimeout(r, 100));");
  await sleep(300);
};

const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};

try {
  const pages = ["general", "correction", "appearance", "apps", "dictionary", "stats", "privacy", "about"];
  const extras = ["page=about&update=ready&critical", "page=general&crash", "page=tour"];
  for (const size of [[880, 620], [680, 520]]) {
    for (const query of [...pages.map((p) => `page=${p}`), ...extras]) {
      await open(query, size);
      const { scroll, inner } = await evaluate("return { scroll: document.documentElement.scrollHeight, inner: innerHeight };");
      check(scroll <= inner, `#201 ${query} at ${size.join("x")}: window ${scroll} px tall for a ${inner} px view`);
    }
  }

  // Pad each word by 40% (at least one character), as a longer translation would, then look for
  // anything wider than its card, banner or row.
  const pseudo = `
    const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement.closest("input, textarea, .sr-only")) continue;
      node.textContent = node.textContent.split(" ").map((w) => (w ? w + "~".repeat(Math.ceil(w.length * STRETCH)) : w)).join(" ");
    }
    await new Promise((r) => setTimeout(r, 100));
    return [...document.querySelectorAll("main .card, main .banner, main .row, main")]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className || el.tagName.toLowerCase());`.replace("STRETCH", process.env.PSEUDO_STRETCH ?? "0.4");
  for (const query of [...pages.map((p) => `page=${p}`), ...extras]) {
    await open(query, [680, 520]);
    const overflowing = await evaluate(pseudo);
    check(overflowing.length === 0, `pseudo-locale ${query} at 680x520: ${overflowing.length ? `overflows in ${[...new Set(overflowing)].join(", ")}` : "nothing overflows"}`);
  }

  await open("page=correction");
  const open205 = await evaluate(`
    const wait = () => new Promise((r) => setTimeout(r, 200));
    document.querySelector("details.exact summary").click(); await wait();
    const buttons = () => [...document.querySelectorAll("details.exact .seg button")];
    buttons()[2].click(); await wait();
    buttons()[0].click(); await wait();
    return document.querySelector("details.exact").open;`);
  check(open205 === true, "#205 Advanced stays open after choosing Both");

  await open("page=general");
  const focused = await evaluate(`
    [...document.querySelectorAll(".nav button")].find((b) => b.textContent.trim() === "Stats").click();
    await new Promise((r) => setTimeout(r, 300));
    return document.activeElement?.matches("main h1") ? document.activeElement.textContent : document.activeElement?.outerHTML.slice(0, 80);`);
  check(focused === "Stats", `#218 opening Stats focuses its title (focus on ${focused})`);

  await open("page=stats&statsError");
  const error = await evaluate(`await new Promise((r) => setTimeout(r, 300)); return document.querySelector("main [role=alert]")?.textContent ?? null;`);
  check(Boolean(error), `#218 a failed stats load shows a message (${error})`);
} finally {
  socket.close();
  browser.kill();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold a file */ }
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll layout checks passed.");
