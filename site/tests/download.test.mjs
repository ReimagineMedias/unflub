// The download flow's pure parts (src/scripts/download-core.ts), run directly with Node's type stripping.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TimeoutError,
  deadline,
  downloadUrl,
  isDownloadHref,
  pickRef,
  targetFrom,
  targetKind,
  windowsArch,
  withDeadline,
} from "../src/scripts/download-core.ts";

const API = "https://api.rmgn.net/unflub/v1/download/windows";
const known = new Set(["site", "github", "hn", "reddit"]);

test("ref comes from the landing URL, then this visit, then falls back to site", () => {
  assert.equal(pickRef("?ref=hn", null, known), "hn");
  assert.equal(pickRef("?ref=bogus", "reddit", known), "reddit");
  assert.equal(pickRef("", "bogus", known), "site");
  // One decoded value, not extra parameters: the injection stays out.
  assert.equal(pickRef("?ref=hn%26t%3Devil", null, known), "site");
});

test("the download URL encodes ref and token as single values", () => {
  const url = new URL(downloadUrl(API, "hn", "abc&next=https://evil.example"));
  assert.equal(url.origin + url.pathname, API);
  assert.equal(url.searchParams.get("ref"), "hn");
  assert.equal(url.searchParams.get("t"), "abc&next=https://evil.example");
  assert.equal(url.searchParams.get("next"), null);
  assert.equal(new URL(downloadUrl(API, "site")).searchParams.has("t"), false);
});

test("Windows on ARM asks for the arm64 installer; everything else keeps the API's x64 default", () => {
  const edge = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0";
  assert.equal(windowsArch({ architecture: "arm", bitness: "64", userAgent: edge }), "aarch64", "client hints win over the x64 UA");
  assert.equal(windowsArch({ architecture: "ARM", userAgent: edge }), "aarch64");
  assert.equal(windowsArch({ architecture: "x86", bitness: "64", userAgent: edge }), null);
  assert.equal(windowsArch({ architecture: "arm", bitness: "32", userAgent: edge }), null);
  assert.equal(windowsArch({ userAgent: "Mozilla/5.0 (Windows NT 10.0; ARM64) Gecko" }), "aarch64");
  // Firefox on ARM says x64 and sends no hints: nothing to go on.
  assert.equal(windowsArch({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0" }), null);
  assert.equal(windowsArch({}), null);
  assert.equal(windowsArch({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) charming" }), null, "no partial word match");
});

test("the download URL carries arch only when there is one", () => {
  assert.equal(new URL(downloadUrl(API, "site", "tok", "aarch64")).searchParams.get("arch"), "aarch64");
  assert.equal(new URL(downloadUrl(API, "site", undefined, "aarch64")).searchParams.get("t"), null);
  assert.equal(new URL(downloadUrl(API, "site", "tok", null)).searchParams.has("arch"), false);
  assert.ok(isDownloadHref(downloadUrl(API, "site", undefined, "aarch64"), API));
});

test("only the exact endpoint counts as a download link", () => {
  assert.ok(isDownloadHref(`${API}?ref=site`, API));
  assert.ok(!isDownloadHref("https://api.rmgn.net/unflub/v1/download/windows-evil", API));
  assert.ok(!isDownloadHref("https://api.rmgn.net.evil.example/unflub/v1/download/windows", API));
  assert.ok(!isDownloadHref("/download/", API));
});

test("a stalled check times out instead of hanging", async () => {
  const never = new Promise(() => undefined);
  await assert.rejects(withDeadline(never, 20, "check").promise, TimeoutError);
  assert.equal(await withDeadline(Promise.resolve("token"), 1000, "check").promise, "token");
});

test("stopping the deadline lets an interactive check take its time", async () => {
  const slow = new Promise((r) => setTimeout(() => r("token"), 60));
  const d = withDeadline(slow, 20, "check");
  d.stop();
  assert.equal(await d.promise, "token");
});

test("the API's answer is followed only to our download host or GitHub, over https", () => {
  assert.equal(targetFrom({ url: "https://dl.rmgn.net/unflub/latest/windows-x86_64" }), "https://dl.rmgn.net/unflub/latest/windows-x86_64");
  assert.equal(targetFrom({ url: "https://github.com/ReimagineMedias/unflub/releases/latest" }), "https://github.com/ReimagineMedias/unflub/releases/latest");
  assert.equal(targetFrom({ url: "http://dl.rmgn.net/x" }), null);
  assert.equal(targetFrom({ url: "https://evil.example/x" }), null);
  assert.equal(targetFrom({ url: "javascript:alert(1)" }), null);
  assert.equal(targetFrom({ nope: true }), null);
  assert.equal(targetFrom(null), null);
});

test("GitHub targets are limited to unflub's releases", () => {
  const ok = (url) => targetFrom({ url });
  assert.equal(ok("https://github.com/ReimagineMedias/unflub/releases/download/v0.2.0/unflub_0.2.0_x64-setup.exe"), "https://github.com/ReimagineMedias/unflub/releases/download/v0.2.0/unflub_0.2.0_x64-setup.exe");
  assert.equal(ok("https://github.com/evil/repo/releases/latest"), null);
  assert.equal(ok("https://github.com/ReimagineMedias/unflub/issues"), null);
  assert.equal(ok("https://github.com/ReimagineMedias/unflub/releases"), null, "the bare list page is not a release path");
  assert.equal(ok("https://github.com/ReimagineMedias/unflub/releases/../../evil"), null, "dot segments are resolved first");
  assert.equal(ok("https://github.com/ReimagineMedias/unflub/releases/%2e%2e/%2e%2e/evil"), null);
  assert.equal(ok("https://user@github.com/ReimagineMedias/unflub/releases/latest"), null);
  assert.equal(ok("https://github.com:8443/ReimagineMedias/unflub/releases/latest"), null);
  assert.equal(ok("https://dl.rmgn.net/unflub/latest/windows-aarch64"), "https://dl.rmgn.net/unflub/latest/windows-aarch64");
});

test("the API's GitHub answer counts as the fallback, not the download", () => {
  // rmgn-api answers a missing, failed or foreign token with GitHub's latest release (contract section 3).
  assert.equal(targetKind("https://github.com/ReimagineMedias/unflub/releases/latest"), "fallback");
  assert.equal(targetKind("https://dl.rmgn.net/unflub/latest/windows-x86_64"), "installer");
});

test("the click's deadline runs out, pauses while stopped and starts over on restart", async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const lost = deadline(20, "check");
  await assert.rejects(lost.expired, TimeoutError);

  const paused = deadline(30, "check");
  paused.stop();
  const settled = await Promise.race([paused.expired.then(() => "expired", () => "expired"), wait(80).then(() => "still waiting")]);
  assert.equal(settled, "still waiting", "no deadline while a challenge is on screen");
  paused.restart();
  await assert.rejects(paused.expired, TimeoutError, "after the challenge the full time runs again");

  const late = deadline(60, "check");
  await wait(40);
  late.restart();
  const t0 = Date.now();
  await assert.rejects(late.expired, TimeoutError);
  assert.ok(Date.now() - t0 >= 50, "restart gives the full time, not what was left");
});
