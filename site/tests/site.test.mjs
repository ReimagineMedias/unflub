// Local checks on the built site in dist/: every page answers 200, internal links resolve, metadata and
// JSON-LD are in place, and the headers from vercel.json keep the CSP honest. They run against scripts/serve.mjs,
// an approximation of the host, so confirm redirects and headers on a real preview deployment too.
// Run `npm run build` first.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { parse } from "node-html-parser";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startServer } from "../scripts/serve.mjs";
import { SITE as SITE_DATA } from "../src/data/site.ts";

const SITE = "https://unflub.rmgn.net";
const dist = new URL("../dist/", import.meta.url);
let server;
let base = "";
/** @type {Map<string, import("node-html-parser").HTMLElement>} */
const pages = new Map();

before(async () => {
  assert.ok(existsSync(new URL("index.html", dist)), "dist/ is missing: run npm run build first");
  server = await startServer(0);
  base = `http://localhost:${server.address().port}`;
  for (const path of sitemapPaths()) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    pages.set(path, parse(await res.text()));
  }
});

after(() => server?.close());

function sitemapPaths() {
  const xml = readFileSync(new URL("sitemap-0.xml", dist), "utf8");
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
}

test("sitemap lists every public page and not the 404", () => {
  assert.deepEqual(sitemapPaths().sort(), [
    "/",
    "/alternatives/",
    "/autocorrect-not-working/",
    "/autocorrect-windows/",
    "/download/",
    "/privacy/",
    "/spell-check-everywhere/",
    "/terms/",
  ]);
});

test("every page has complete metadata", () => {
  for (const [path, doc] of pages) {
    const meta = (sel) => doc.querySelector(sel)?.getAttribute("content") ?? "";
    assert.equal(doc.querySelector("html")?.getAttribute("lang"), "en-CA", `${path} lang`);
    const title = doc.querySelector("title")?.text ?? "";
    assert.ok(title.length >= 20 && title.length <= 70, `${path} title length ${title.length}`);
    const description = meta('meta[name="description"]');
    assert.ok(description.length >= 70 && description.length <= 170, `${path} description length ${description.length}`);
    assert.equal(doc.querySelector('link[rel="canonical"]')?.getAttribute("href"), SITE + path, `${path} canonical`);
    assert.equal(doc.querySelectorAll("h1").length, 1, `${path} has one h1`);
    assert.equal(meta('meta[property="og:url"]'), SITE + path, `${path} og:url`);
    assert.equal(meta('meta[name="twitter:card"]'), "summary_large_image", `${path} twitter card`);
    const og = meta('meta[property="og:image"]');
    assert.ok(og.startsWith(`${SITE}/`), `${path} og:image is absolute`);
    assert.ok(existsSync(new URL(`.${new URL(og).pathname}`, dist)), `${path} og:image file exists`);
    for (const img of doc.querySelectorAll("img")) assert.ok(img.hasAttribute("alt"), `${path} img alt`);
  }
});

test("JSON-LD parses and carries the required types", () => {
  const ld = (path) =>
    pages
      .get(path)
      .querySelectorAll('script[type="application/ld+json"]')
      .map((s) => {
        const data = JSON.parse(s.textContent);
        assert.equal(data["@context"], "https://schema.org", path);
        return data;
      });

  const home = ld("/");
  const app = home.find((d) => d["@type"] === "SoftwareApplication");
  assert.ok(app, "SoftwareApplication on home");
  assert.equal(app.operatingSystem, "Windows");
  assert.equal(app.applicationCategory, "UtilitiesApplication");
  assert.equal(app.offers.price, "0");
  assert.equal(app.softwareVersion, SITE_DATA.version);
  assert.match(app.license, /MIT/);
  assert.ok(app.downloadUrl.startsWith("https://"));
  const faq = home.find((d) => d["@type"] === "FAQPage");
  assert.ok(faq, "FAQPage on home");
  assert.equal(
    faq.mainEntity.length,
    pages.get("/").querySelectorAll("#faq details").length,
    "FAQ JSON-LD matches the visible questions",
  );

  for (const path of pages.keys()) {
    const all = ld(path);
    assert.ok(
      all.some((d) => d["@type"] === "Organization"),
      `${path} Organization`,
    );
    if (path !== "/") {
      const crumbs = all.find((d) => d["@type"] === "BreadcrumbList");
      assert.ok(crumbs, `${path} BreadcrumbList`);
      assert.equal(crumbs.itemListElement.at(-1).item, SITE + path);
    }
  }
});

test("internal links, anchors and assets resolve", async () => {
  const seen = new Set();
  for (const [path, doc] of pages) {
    for (const el of doc.querySelectorAll("a[href], link[href], script[src], img[src]")) {
      const raw = el.getAttribute("href") ?? el.getAttribute("src") ?? "";
      const url = new URL(raw, SITE + path);
      if (url.origin !== SITE) continue;
      if (url.hash) {
        const target = pages.get(url.pathname);
        assert.ok(target?.querySelector(url.hash), `${path} links to a missing anchor ${url.pathname}${url.hash}`);
      }
      seen.add(url.pathname);
    }
  }
  for (const p of seen) {
    const res = await fetch(base + p, { redirect: "manual" });
    assert.equal(res.status, 200, `${p} should answer 200`);
  }
});

test("unknown paths get the 404 page with a 404 status", async () => {
  const res = await fetch(`${base}/does-not-exist/`);
  assert.equal(res.status, 404);
  const doc = parse(await res.text());
  // The 404 status keeps it out of search; indexing is never switched off with noindex.
  assert.equal(doc.querySelector('meta[name="robots"]'), null);
  assert.equal(doc.querySelector('link[rel="canonical"]'), null);
  assert.equal(doc.querySelector('meta[property="og:url"]'), null, "the 404 has no address of its own");
  assert.equal(doc.querySelectorAll("h1").length, 1);
});

test("the night nav copy never hides the real nav's focus ring", () => {
  const doc = pages.get("/");
  const night = doc.querySelector(".pill-nav.night");
  assert.ok(night?.hasAttribute("inert") && night.getAttribute("aria-hidden") === "true", "night nav is inert and hidden");
  const css = doc.querySelectorAll("style").map((s) => s.textContent).join("\n");
  assert.match(css, /:has\(:focus-visible\) \.night[^{]*\{visibility:hidden\}/, "night nav steps aside on keyboard focus");
  // A pointer never flips the whole pill to espresso on black: the night copy shows the hovered item instead.
  assert.doesNotMatch(css, /:has\(\.day[^)]*:hover\) \.night[^{]*\{visibility:hidden\}/, "night nav stays on hover");
  assert.match(css, /:has\(\.day li:[^{]*a:hover\) \.night/, "night copy mirrors hover");
  assert.match(css, /\.menu[^{]*ul[^{]*\{[^}]*box-shadow:0 0 0 1px/, "the Sections menu keeps an edge at night");
  const header = readFileSync(new URL("../src/components/Header.astro", import.meta.url), "utf8");
  assert.match(header, /e\.key !== "Escape"/, "Escape closes the Sections menu");
  assert.match(header, /"pointerdown"[\s\S]*!menu\.contains/, "a tap outside closes the Sections menu");
});

test("addresses redirect to one clean URL, with the headers on the redirect too (local approximation)", async () => {
  for (const [from, to] of [
    ["/download", "/download/"],
    ["/download/index.html", "/download/"],
    ["/privacy.html", "/privacy/"],
  ]) {
    const res = await fetch(base + from, { redirect: "manual" });
    assert.equal(res.status, 308, from);
    assert.equal(res.headers.get("location"), to, from);
    assert.ok(res.headers.get("content-security-policy"), `${from} redirect carries the CSP`);
  }
  assert.equal((await fetch(`${base}/download/`)).status, 200);
  const html = await fetch(`${base}/privacy/`);
  assert.match(html.headers.get("cache-control") ?? "", /max-age=0, must-revalidate/, "pages are revalidated");
  assert.equal((await fetch(`${base}/not-a-page/`)).status, 404);
});

test("the Turnstile notice sits by the download buttons and in the footer when a site key is set", () => {
  const keyed = pages.get("/").querySelector("body")?.getAttribute("data-turnstile");
  for (const [path, doc] of pages) {
    const notices = doc.querySelectorAll(".ts-notice");
    if (!keyed) {
      assert.equal(notices.length, 0, `${path} shows the notice without a key`);
      continue;
    }
    assert.ok(notices.length >= 1, `${path} is missing the Turnstile notice`);
    for (const n of notices) assert.ok(n.querySelector('a[href="https://www.cloudflare.com/turnstile-privacy-policy/"]'));
  }
  assert.ok(pages.get("/privacy/").querySelector('a[href="https://www.cloudflare.com/turnstile-privacy-policy/"]'));
});

test("the IndexNow key file is served and holds its own name", async () => {
  const name = readdirSync(new URL("../public/", import.meta.url)).find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
  assert.ok(name, "public/<32 hex>.txt exists");
  const res = await fetch(`${base}/${name}`);
  assert.equal(res.status, 200);
  assert.equal((await res.text()).trim(), name.slice(0, -4));
});

test("no page or header turns indexing off", async () => {
  for (const [path, doc] of pages) {
    assert.equal(doc.querySelector('meta[name="robots"]'), null, `${path} has a robots meta tag`);
  }
  const res = await fetch(`${base}/`);
  assert.equal(res.headers.get("x-robots-tag"), null);
});

test("robots.txt points at the sitemap", async () => {
  const res = await fetch(`${base}/robots.txt`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Sitemap: https:\/\/unflub\.rmgn\.net\/sitemap-index\.xml/);
});

test("security headers are set and no page needs an inline script", async () => {
  const res = await fetch(`${base}/`);
  const csp = res.headers.get("content-security-policy") ?? "";
  // Our own files, plus Cloudflare's cookieless Web Analytics beacon and the Turnstile check on download buttons.
  // Nothing else.
  assert.match(csp, /script-src 'self' https:\/\/static\.cloudflareinsights\.com https:\/\/challenges\.cloudflare\.com;/);
  assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com;/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.rmgn\.net https:\/\/challenges\.cloudflare\.com https:\/\/cloudflareinsights\.com;/);
  assert.ok(res.headers.get("strict-transport-security"));
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.ok(res.headers.get("referrer-policy"));
  for (const [path, doc] of pages) {
    for (const s of doc.querySelectorAll("script")) {
      const src = s.getAttribute("src") ?? "";
      const beacon = src === "https://static.cloudflareinsights.com/beacon.min.js";
      const ok = src.startsWith("/") || beacon || s.getAttribute("type") === "application/ld+json";
      assert.ok(ok, `${path} has an inline script, which the CSP would block`);
    }
  }
  const asset = pages.get("/").querySelector('script[src^="/_astro/"]')?.getAttribute("src") ?? "";
  const cached = await fetch(base + asset);
  assert.match(cached.headers.get("cache-control") ?? "", /immutable/);
});

test("scroll-driven animations keep their timeline out of the animation shorthand", () => {
  // Browsers reject `animation: ... view()`; the minifier produces it if one rule sets both.
  const css = (path) =>
    pages
      .get(path)
      .querySelectorAll("style")
      .map((s) => s.textContent)
      .join("\n");
  for (const path of pages.keys()) {
    assert.doesNotMatch(css(path), /animation:[^;}]*(view\(|scroll\()/, `${path} folds a timeline into the shorthand`);
  }
  assert.match(css("/"), /animation-timeline:scroll\(root\)/);
});

test("reduced motion keeps the same page: pins, night and scenes are not gated on motion", () => {
  // Only movement may sit behind prefers-reduced-motion: no-preference. The pinned scenes, the night fade and the
  // nav inversion must apply in both modes, or reduced motion turns into a different site.
  const css = pages
    .get("/")
    .querySelectorAll("style")
    .map((s) => s.textContent)
    .join("\n");
  const gated = [];
  const open = /@media\s*\(prefers-reduced-motion:\s*no-preference\)\s*\{/g;
  for (let m; (m = open.exec(css)); ) {
    let depth = 1;
    let i = open.lastIndex;
    while (depth && i < css.length) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0, i++;
    gated.push(css.slice(open.lastIndex, i));
  }
  assert.ok(gated.length > 0, "found the motion-only blocks");
  for (const block of gated) {
    assert.doesNotMatch(block, /position:sticky|view-timeline|nightfall|daybreak|height:\d+vh/, `gated on motion: ${block.slice(0, 160)}`);
  }
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

test("text never sits on the wrong ground while the night fades in and out", () => {
  const css = pages
    .get("/")
    .querySelectorAll("style")
    .map((s) => s.textContent)
    .join("\n");
  // Inside the night, --ground is the night, so ink-on-ground pairs (the active Undo step) stay readable.
  assert.match(css, /\.night\{[^}]*--ground:var\(--night\)/, ".night sets its own ground");
  // The dark close-up fades out as it leaves; the blush heading fades in with the night; Settings with the day.
  assert.match(css, /\.frame[^{]*\{animation-name:out;animation-range:exit/, "close-up fades as it leaves");
  assert.match(css, /\.head[^{]*\{animation-timeline:--rail;animation-range:entry/, "Everywhere heading waits for the night");
  assert.match(css, /#settings \.section-head\{animation-timeline:--story;animation-range:exit/, "Settings heading waits for day");
  // The nav flips over a short band, never the whole 40% fade, so it doesn't linger half way.
  const nav = css.match(/\.site-header[^{]*\.night[^{]*\{animation-timeline:--story,--story;animation-range:([^}]*)\}/);
  assert.ok(nav, "night nav has its scroll ranges");
  for (const [, a, b] of nav[1].matchAll(/(?:entry|exit) (\d+)% (?:entry|exit) (\d+)%/g)) {
    assert.ok(Number(b) - Number(a) <= 10, `nav flip band ${a}%-${b}% is too wide`);
  }
});

test("the pinned story scenes fit a phone screen", () => {
  const css = pages
    .get("/")
    .querySelectorAll("style")
    .map((s) => s.textContent)
    .join("\n");
  // A pinned view taller than a short screen starts under the nav instead of spilling off both ends.
  assert.match(css, /\.view[^{]*\{[^}]*align-content:safe center/, "Everywhere view centres safely");
  // Chat keeps its compose box: older messages scroll out of the top.
  assert.match(css, /\.tc-msgs[^{]*\{(?=[^}]*min-height:0)(?=[^}]*overflow:hidden)/, "chat messages may shrink");
  // A wrapped code line continues under the code, not under the line number.
  assert.match(css, /\.ed-code[^{]*li[^{]*:before\{[^}]*position:absolute/, "line numbers sit in their own gutter");
  // The close-up capsule hangs from the word's right edge on phones.
  assert.match(css, /@media \(width<=760px\)\{[^@]*\.cap[^{]*\{[^}]*right:0/, "close-up capsule stays on screen");
  // A search capsule wider than its field is kept inside the window.
  const typer = readFileSync(new URL("../src/scripts/typer.ts", import.meta.url), "utf8");
  assert.match(typer, /closest\("\.win"\)/, "placePill clamps to the window");
});

test("close-up on a phone: the fixed word grows to its right, never back over \"late,\"", () => {
  const css = pages
    .get("/")
    .querySelectorAll("style")
    .map((s) => s.textContent)
    .join("\n");
  // Growing from its right edge, "the" covered "late," at 390x844. It grows from its left edge, and less far than
  // on a wide screen, so its right edge stays on screen.
  const word = css.match(/@media \(width<=760px\)\{\.word[^{]*\{([^}]*)\}/);
  assert.ok(word, "phone rule for the close-up word");
  assert.match(word[1], /transform-origin:0 70%/, "the word grows from its left edge");
  const zoom = Number(word[1].match(/--zoom:([\d.]+)/)?.[1]);
  assert.ok(zoom > 1 && zoom <= 1.6, `phone zoom ${zoom} is at most 1.6`);
  assert.match(css, /translateY\(\.5em\) scale\(var\(--zoom,1\.8\)\)/, "the zoom feeds the up-close scale");
});

test("Everywhere on a short phone: the email shows Send and the app tabs stay on screen", () => {
  const css = pages
    .get("/")
    .querySelectorAll("style")
    .map((s) => s.textContent)
    .join("\n");
  // At 360x640 a 34svh window cut the email mid-line and hid Send. Short phones get a fixed window tall enough for
  // the email's rows, made tighter, with a smaller heading, lead and caption so the tabs still fit.
  const short = css.match(/@media \(width<=760px\) and \(height<=680px\)\{(.*?\})\}/);
  assert.ok(short, "short-phone block for Everywhere");
  const win = Number(short[1].match(/\.app[^{]*\.win\{height:(\d+)px\}/)?.[1]);
  assert.ok(win >= 260 && win <= 290, `short-phone window height ${win}px`);
  assert.match(short[1], /\.head[^{]*\.section-title[^{]*\{font-size:/, "smaller heading");
  assert.match(short[1], /\.head[^{]*\.lead[^{]*\{font-size:/, "smaller lead");
  assert.match(short[1], /\.mail-body[^{]*\{[^}]*padding-top:/, "tighter email body");
});

test("phone and download layout: Speed cards, Everywhere window, hero notice, check panel, alternatives header", () => {
  const css = (path) =>
    pages
      .get(path)
      .querySelectorAll("style")
      .map((s) => s.textContent)
      .join("\n");
  const home = css("/");
  // Stacked Speed cards drop their desktop min-height, so each is its number and label.
  assert.match(
    home,
    /@media \(width<=760px\)\{\.stats[^{]*\{grid-template-columns:1fr\}li[^{]*\{(?=[^}]*min-height:0)[^}]*\}/,
    "phone Speed cards shrink to their content",
  );
  // The Everywhere window takes a share of a phone's height, so heading, card and tabs share one screen.
  assert.match(
    home,
    /@media \(width<=760px\)\{[^@]*\.app[^{]*\.win\{height:clamp\(\d+px,\d+svh,\d+px\)\}/,
    "phone Everywhere window height follows the screen",
  );
  // The Turnstile notice sits one line under the fine print, whatever the copy's gap, and the studio rises to it.
  assert.match(home, /\.copy[^{]*\{[^}]*--gap:/, "the hero copy names its gap");
  assert.match(home, /\.copy[^{]*\.hero-notice\{[^}]*margin-top:calc\(2px - var\(--gap\)\)/, "notice pulls up by the gap");
  assert.match(home, /\.hero[^{]*:has\(\.hero-notice\) \.studio[^{]*\{margin-top:/, "studio rises with the notice");
  // The check panel is wide enough for the 300px widget and its actions on one line.
  assert.match(home, /\.human-check\{[^}]*width:min\(360px,100%\)/, "check panel width");
  // /alternatives: the header shares the article's 720px column, and the table heading is a section heading.
  const alt = css("/alternatives/");
  assert.match(alt, /\.top[^{+]*\{width:min\(720px, 100% - 2 \* var\(--gutter\)\)/, "alternatives header column");
  assert.match(alt, /\.top[^{]*\+\.compare \.section-head\{[^}]*max-width:720px/, "comparison heading column");
});

test("the Sections menu closes when Tab takes focus out of it", () => {
  // In the header's bundled script (pages carry no inline scripts), not on a blur to nowhere.
  const header = readFileSync(new URL("../src/components/Header.astro", import.meta.url), "utf8");
  const script = header.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
  assert.match(
    script,
    /menu\.addEventListener\("focusout",[\s\S]*?relatedTarget[\s\S]*?!menu\.contains\(next\)\) menu\.open = false/,
    "focusout to outside the menu closes it",
  );
});

test("download layout: the Windows card keeps its button and the check never covers its status", () => {
  // Mac and Linux visitors may want unflub for another PC: the Windows card's button is never relabelled.
  const card = pages.get("/download/").querySelector("[data-dl-keep]");
  assert.ok(card?.querySelector("a[data-dl]"), "the Windows card's button sits under [data-dl-keep]");
  const os = readFileSync(new URL("../src/scripts/os.ts", import.meta.url), "utf8");
  assert.match(os, /closest\("\[data-dl-keep\]"\)/, "os.ts skips kept buttons");
  assert.match(os, /Coming soon for \$\{name\}`, "Get unflub", true\)/, "Mac and Linux keep the Windows card");
  // The check panel and the status line share one dock, so the status stacks above the panel.
  const dock = pages.get("/").querySelector(".dl-dock");
  assert.ok(dock?.querySelector("[data-human-check]") && dock.querySelector("[data-dl-status]"), "one download dock");
});

test("links and path chips keep the space before them", () => {
  // Astro drops the line break between a text line and an inline element that starts the next line, so "what" and
  // <a>unflub</a> render as "whatunflub". End such a line with {" "}.
  for (const [path, doc] of pages) {
    const html = doc.querySelector("main")?.innerHTML ?? "";
    for (const m of html.matchAll(/[\p{L}\d,.;:!?](?:<(?:a|strong|em)\b|<span class="path")[^>]*>[^<]{0,24}/gu)) {
      assert.fail(`${path}: "${m[0].replace(/<[^>]*>/g, "")}" is glued to the word before it`);
    }
  }
});

test("subpages keep muted leads, clear the nav and hold the comparison table's first column", () => {
  const css = (path) =>
    pages
      .get(path)
      .querySelectorAll("style")
      .map((s) => s.textContent)
      .join("\n");
  // Body text in .prose never overrides the muted colour of a lead or a small note.
  assert.doesNotMatch(css("/terms/"), /\.prose p,\.prose li\{color/, ".prose p beats .lead");
  assert.match(css("/terms/"), /\.prose :is\(p,li\):not\(\.lead,\.small\)/);
  // The 404 starts below the fixed nav.
  const html404 = readFileSync(new URL("404.html", dist), "utf8");
  assert.match(html404, /\.nf[^{]*\{[^}]*padding-block:calc\(var\(--header\)/, "404 clears the nav");
  // The comparison's first header cell is sticky like the tool names, so scrolled headers slide under it.
  assert.match(css("/alternatives/"), /thead[^{]*:first-child\{[^}]*position:sticky/, "sticky corner cell");
});

test("polish: readable keycap and line numbers, FAQ hover, a soft chat edge, distinct GitHub links", () => {
  const css = pages
    .get("/")
    .querySelectorAll("style")
    .map((s) => s.textContent)
    .join("\n");
  // #e8b4a6 is 5.0:1 on its own 16% tint over the capsule; #e0a595 was 4.4:1.
  assert.match(css, /--keycap:#e8b4a6/, "keycap is AA");
  // The settings preview pill copies the app: the same lighter keycap text over the #e0a595 tint.
  assert.match(css, /--pill-key:#e8b4a6;--pill-key-tint:#e0a595/, "settings preview keycap matches the app");
  // Code line numbers use the full muted colour (5.6:1), not 60% of it (2.5:1).
  assert.match(css, /\.ed-code[^{]*li[^{]*:before\{[^}]*color:var\(--win-muted\)/, "line numbers are AA");
  assert.match(css, /summary[^{,]*:hover h3[^{]*\{[^}]*color:var\(--accent\)/, "FAQ questions turn rose on hover");
  assert.match(css, /\.log[^{]*\{[^}]*mask-image:linear-gradient/, "the hero chat fades its oldest message");
  // The two "Watch releases" links on /download/ say which system they are for.
  const names = pages
    .get("/download/")
    .querySelectorAll(".os a.btn-quiet")
    .map((a) => a.getAttribute("aria-label") ?? a.textContent.trim());
  assert.equal(new Set(names).size, names.length, `duplicate link names: ${names.join(" | ")}`);
});

test("settings demo: the Show buttons work with reduced motion, and dark mode is dark all through", () => {
  const css = pages
    .get("/")
    .querySelectorAll("style")
    .map((s) => s.textContent)
    .join("\n");
  // With reduced motion nothing types, so the still preview takes the picked style.
  const script = readFileSync(new URL("../src/scripts/settings.ts", import.meta.url), "utf8");
  assert.match(script, /preview\.dataset\["pillStyle"\] = v/, "the buttons set the still preview's style");
  assert.match(css, /\.preview[^{,]*\[data-pill-style=underline\] \.pill\.static/, "Underline hides the still capsule");
  // Dark mode: a dark title bar and dark scrollbars.
  assert.match(css, /settings-win:has\(\.app\[data-mode=dark\]\)[^{]*\{[^}]*--win-chrome:#202020/, "dark title bar");
  assert.match(css, /\.app[^{,]*\[data-mode=dark\]\{color-scheme:dark\}/, "dark scrollbars");
});

test("vercel.json serves dist with trailing slashes and the production headers", () => {
  const cfg = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.equal(cfg.outputDirectory, "dist");
  assert.equal(cfg.trailingSlash, true);
  const rule = (source) => cfg.headers.find((r) => r.source === source)?.headers ?? [];
  assert.ok(rule("/(.*)").some((h) => h.key === "Content-Security-Policy"), "CSP on every path");
  assert.ok(
    rule("/_astro/(.*)").some((h) => h.key === "Cache-Control" && /immutable/.test(h.value)),
    "hashed assets are cached for good",
  );
});

test("privacy copy matches what the app sends", () => {
  // The update check carries no ID, and typo pairs are never collected (owner, 2026-11-17).
  for (const [path, doc] of pages) {
    const text = doc.querySelector("body")?.text ?? "";
    assert.doesNotMatch(text, /random ID|install ID|typo and fix pairs|Help improve corrections/i, `${path} has outdated privacy copy`);
  }
  const privacy = pages.get("/privacy/").querySelector("main")?.text ?? "";
  assert.match(privacy, /Nothing you type leaves your computer/);
});

/** A page's visible text without the settings demo, whose buttons copy the app's option labels word for word. */
function proseOf(doc) {
  const body = doc.querySelector("body");
  let text = body?.text ?? "";
  for (const demo of body?.querySelectorAll("[data-settings]") ?? []) text = text.replace(demo.text, "");
  return text.replace(/\s+/g, " ");
}

test("undo copy matches the app: Backspace twice, and learning after the same fix is undone twice", () => {
  // The app's defaults since settings schema v2: undoMode "twice", learnAfterUndos 2.
  const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8").replace(/\s+/g, " ");
  for (const [where, text] of [...[...pages].map(([path, doc]) => [path, proseOf(doc)]), ["README.md", readme]]) {
    assert.doesNotMatch(text, /Backspace once/i, `${where} promises a single Backspace undo`);
    assert.doesNotMatch(text, /Backspace (right after|straight away|right away)/i, `${where} implies one Backspace undoes`);
  }
  assert.match(proseOf(pages.get("/")), /Press Backspace twice right after it and your word comes back\. Undo the same fix twice/);
  assert.match(readme, /Press Backspace twice right after a fix and your word comes back\. Undo the same fix twice/);
});

test("update check copy matches the app: soon after start and daily, whatever Automatic updates says", () => {
  // updates.rs: the first check waits FIRST_CHECK_DELAY (2 min) and skips if the last one was within
  // min_check_interval_h (remote.rs, default 1 h), then runs daily; autoUpdate only decides the download, and
  // only installer copies download at all (install_source.self_updates()).
  const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8").replace(/\s+/g, " ");
  for (const [where, text] of [...[...pages].map(([path, doc]) => [path, proseOf(doc)]), ["README.md", readme]]) {
    assert.doesNotMatch(text, /(^|[.>] )Once a day,? (it|unflub) (checks|downloads)|checks for updates once a day/, `${where} says the check is only daily`);
    assert.doesNotMatch(text, /every time unflub starts|at every start|checks for updates when it starts|When it starts and once a day/i, `${where} says the check runs right at start`);
    assert.doesNotMatch(text, /stops checking|choose on first run/i, `${where} promises a switch that doesn't exist`);
  }
  for (const [path, doc] of pages) {
    assert.equal(doc.querySelector('[role="switch"][aria-label="Check for updates"]'), null, `${path} shows a Check for updates switch`);
  }
  const privacy = proseOf(pages.get("/privacy/"));
  assert.match(privacy, /A couple of minutes after unflub starts \(unless it checked in the last hour\), and once a day after that, it downloads a signed list of releases/);
  assert.match(privacy, /Copies installed with winget, Scoop, Chocolatey or the Microsoft Store don't download updates themselves/);
  assert.match(privacy, /Off, unflub still checks and shows the update on the About page/);
  const terms = proseOf(pages.get("/terms/"));
  assert.match(terms, /checks for updates a couple of minutes after it starts \(unless it checked in the last hour\) and once a day after that/);
  assert.match(terms, /Copies installed with winget, Scoop, Chocolatey or the Microsoft Store update through those instead/);
  assert.match(terms, /Turning off Automatic updates in Settings > Privacy stops the downloads, not the check/);
  assert.match(readme, /A couple of minutes after it starts \(unless it checked in the last hour\) and once a day after that, unflub downloads/);
  assert.match(readme, /Copies installed with winget, Scoop, Chocolatey or the Microsoft Store update through those instead/);
  const architecture = readFileSync(new URL("../../docs/architecture.md", import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.doesNotMatch(architecture, /the only thing unflub posts is usage stats/, "architecture.md forgets crash reports");
});

test("the privacy page says the Stats page keeps the words unflub fixed", () => {
  // stats_keep_words is on by default: stats.json holds the fixed words (#70).
  for (const [path, doc] of pages) {
    assert.doesNotMatch(proseOf(doc), /never writes what you type to disk/i, `${path} says nothing typed is written to disk`);
  }
  assert.match(proseOf(pages.get("/privacy/")), /Your Stats page keeps the words unflub fixed\. They stay on this computer\./);
});

test("password copy promises only what Windows reports", () => {
  // Fields Windows can't describe (some Java and canvas apps) can't be detected (#40), so no "always".
  const app = readFileSync(new URL("../../app/src/i18n/en.ts", import.meta.url), "utf8");
  for (const [where, text] of [...[...pages].map(([path, doc]) => [path, doc.querySelector("body")?.text ?? ""]), ["en.ts", app]]) {
    assert.doesNotMatch(text, /password fields are always skipped|always skips? password/i, `${where} promises every password field`);
  }
  assert.match(proseOf(pages.get("/privacy/")), /skips the password fields Windows reports as password fields/);
});

test("the settings demo is built from the app's own strings", async () => {
  const { en } = await import("../../app/src/i18n/en.ts");
  const { SITE: site } = await import("../src/data/site.ts");
  const strings = new Set(Object.values(en));
  const demo = pages.get("/").querySelector("[data-settings]");
  assert.ok(demo, "the settings demo is on the home page");
  const nav = demo.querySelectorAll("[data-page]").map((b) => b.text.trim());
  assert.deepEqual(nav, ["general", "correction", "appearance", "apps", "dictionary", "stats", "privacy", "about"].map((p) => en[`nav.${p}`]));
  const engines = demo.querySelectorAll("[data-engine] button").map((b) => b.text.trim());
  assert.deepEqual(engines, [en["correction.engine.careful"], en["correction.engine.balanced"], en["correction.engine.phone"]]);
  // Every row label is an app string, so a switch the app doesn't have can't appear.
  for (const label of demo.querySelectorAll(".label > span")) {
    const text = label.text.trim();
    if (text === `unflub ${site.version}`) continue;
    assert.ok(strings.has(text), `demo row "${text}" is not in app/src/i18n/en.ts`);
  }
  assert.ok(demo.text.includes(`unflub ${site.version}`), "About shows SITE.version");
});

test("the site's version is kept with the app's by scripts/bump-version.mjs", () => {
  // Throws (non-zero exit) when site.ts and the app disagree on a stable version, or site.ts holds a pre-release.
  const script = fileURLToPath(new URL("../../scripts/bump-version.mjs", import.meta.url));
  const out = execFileSync(process.execPath, [script, "--check"], { encoding: "utf8" });
  const line = out.split("\n").find((l) => l.startsWith("site/src/data/site.ts")) ?? "";
  assert.equal(line.split(/\s+/)[1], SITE_DATA.version, "bump-version.mjs reads the site's version");
});

test("the site says unflub fixes English for now, and how to get past SmartScreen", () => {
  assert.match(proseOf(pages.get("/")), /unflub fixes English for now\./, "hero or FAQ");
  const download = proseOf(pages.get("/download/"));
  assert.match(download, /unflub fixes English for now\./);
  assert.match(download, /Windows may show a SmartScreen warning because the installer isn't signed yet\. Choose More info, then Run anyway\./);
});

test("the privacy page lists the report the app sends, no more and no less", () => {
  // app/src-tauri/src/usage.rs: the envelope is version, target ("windows") and period; no channel or
  // processor; no shortcut counter; Windows 11 21H2 has its own bucket; spell check and typing are p99 only.
  const privacy = proseOf(pages.get("/privacy/"));
  assert.doesNotMatch(privacy, /release channel|processor type|x64 or ARM|keyboard shortcut/i);
  assert.match(privacy, /Windows 10 22H2, Windows 11 21H2, 22H2, 23H2, 24H2, 25H2, or newer/);
  assert.match(privacy, /the slowest time unflub took to type a fix, and the slowest Windows spell check/);
  const app = readFileSync(new URL("../../app/src/i18n/en.ts", import.meta.url), "utf8");
  const features = app.match(/"privacy\.sent\.features\.text": "([^"]*)"/)?.[1] ?? "";
  assert.ok(features, "en.ts has privacy.sent.features.text");
  assert.doesNotMatch(features, /shortcut/i, "the app lists a shortcut counter it never sends");
});

test("the privacy page mentions every field in the usage report allowlist", () => {
  // The allowlist in app/src-tauri/src/usage.rs (the contract's, schema 3). A new field there fails here until
  // /privacy/ says what it is and it is mapped below; a field dropped there fails until its entry goes too.
  const usage = readFileSync(new URL("../../app/src-tauri/src/usage.rs", import.meta.url), "utf8");
  const block = usage.match(/const ALLOWLIST: &\[&str\] = &\[([\s\S]*?)\];/)?.[1] ?? "";
  const allowlist = [...block.matchAll(/"([a-z0-9_.]+)"/g)].map((m) => m[1]);
  assert.ok(allowlist.length > 50, "found the ALLOWLIST in usage.rs");
  /** @type {Record<string, RegExp | null>} null: says nothing about you, so the page needn't name it. */
  const mentions = {
    schema: null,
    version: /the unflub version/,
    target: /that it runs on Windows/,
    period: /every count in it covers that day only/,
    counters: /How corrections went/,
    "counters.corrections": /how many words unflub fixed/,
    "counters.undos": /how many you undid/,
    "counters.suggestions_shown": /how many fixes the pill showed/,
    "counters.trigger_space": /what ended a fixed word: a space/,
    "counters.trigger_punctuation": /what ended a fixed word: a space, punctuation/,
    "counters.trigger_enter_tab": /what ended a fixed word: a space, punctuation, or Enter or Tab/,
    "counters.undos_first_backspace": /how many fixes you started to undo with Backspace/,
    "counters.learned_pairs": /how many fixes unflub stopped making after repeated undos/,
    "counters.personal_words_added": /how many words you added to your list/,
    "counters.corrections_engine_core": /where each fix came from: unflub's own dictionary/,
    "counters.corrections_engine_os": /where each fix came from: .*Windows spell check/,
    "counters.corrections_user_rule": /where each fix came from: .*one of your rules/,
    "counters.active_minutes": /minutes autocorrect was on while you typed/,
    "counters.switched_off": /times you turned it off/,
    "counters.paused_minutes": /minutes it was paused/,
    "counters.skipped_secure_field": /left a word alone because it was in a password field/,
    "counters.skipped_excluded_app": /left a word alone because .*an app you left out/,
    "counters.skipped_code_context": /left a word alone because .*or code/,
    "counters.by_category_browser": /Fixes per kind of app: browser/,
    "counters.by_category_chat": /Fixes per kind of app: .*chat/,
    "counters.by_category_code_editor": /Fixes per kind of app: .*code editor/,
    "counters.by_category_office": /Fixes per kind of app: .*office/,
    "counters.by_category_notes": /Fixes per kind of app: .*notes/,
    "counters.by_category_email": /Fixes per kind of app: .*email/,
    "counters.by_category_other": /Fixes per kind of app: .*or other/,
    settings: /Your settings/,
    "settings.engine": /the engine mode/,
    "settings.pill": /the pill style/,
    "settings.theme": /the theme/,
    "settings.appearance": /light or dark/,
    "settings.excluded_count": /how many apps you left out/,
    "settings.personal_words_count": /how many personal words/,
    "settings.rules_count": /how many custom rules you have/,
    "settings.auto_update": /whether automatic updates are on/,
    perf: /Speed and health/,
    "perf.decide_p99_us": /for the words it fixed/,
    "perf.decide_samples": /for the words it fixed the typical time too/,
    "perf.decide_p50_us": /the typical time/,
    "perf.decide_all_p99_us": /how long unflub takes to decide on a word, as the slowest time/,
    "perf.decide_all_samples": /as the slowest time with how many were measured/,
    "perf.spellcheck_p99_us": /the slowest Windows spell check/,
    "perf.inject_p99_us": /the slowest time unflub took to type a fix/,
    "perf.idle_private_mb": /how much memory unflub uses while idle/,
    health: /Speed and health/,
    "health.crashes": /how many times unflub crashed/,
    "health.hook_reinstalls": /how many times unflub set up its keyboard hook again/,
    "health.self_pauses": /how many times unflub paused itself/,
    "health.hook_reinstalls_watchdog": /a check found it missing/,
    "health.hook_reinstalls_resume": /the computer woke from sleep/,
    "health.hook_reinstalls_unlock": /or it was unlocked/,
    "health.hook_unavailable": /how many times the hook could not start/,
    env: /The app and your computer/,
    "env.install_source": /how you installed unflub/,
    "env.days_since_install": /how long ago you installed it/,
    "env.windows_build": /your Windows version, in broad groups/,
    "env.keyboard_language": /the language of your keyboard layout/,
    "env.ui_language": /the language unflub's settings window is set to/,
    "env.cpu_cores": /processor cores/,
    "env.ram_gb": /processor cores and memory/,
    "env.tour": /whether you finished, skipped or have not started the welcome tour/,
    features: /Features you use/,
    "features.settings_opens": /how often you open Settings/,
    "features.stats_page_views": /open the Stats page/,
    "features.tour_replays": /replay the tour/,
    "features.theme_changes": /and change the theme/,
    updates: /how many updates were offered/,
    "updates.offered": /how many updates were offered/,
    "updates.downloaded": /how many updates were offered, downloaded/,
    "updates.installed": /how many updates were offered, downloaded, installed/,
    "updates.failed": /how many updates were offered, downloaded, installed, failed/,
    "updates.dismissed": /how many updates were offered, downloaded, installed, failed or dismissed/,
  };
  const privacy = proseOf(pages.get("/privacy/"));
  for (const field of allowlist) {
    assert.ok(field in mentions, `usage.rs sends ${field}: describe it on /privacy/ and map it in this test`);
    const mention = mentions[field];
    if (mention) assert.match(privacy, mention, `/privacy/ doesn't mention ${field}`);
  }
  for (const field of Object.keys(mentions)) {
    assert.ok(allowlist.includes(field), `${field} is no longer in usage.rs: drop it from /privacy/ and from this test`);
  }
});
