import assert from "node:assert/strict";
import { test } from "node:test";
import { LINKS, isExternalUrl } from "./links.ts";

test("opens our own links", () => {
  for (const url of [
    ...Object.values(LINKS),
    "https://github.com/ReimagineMedias/unflub/releases/tag/v0.2.0-beta.1",
    "https://unflub.rmgn.net/privacy/?from=app#stats",
  ]) {
    assert.ok(isExternalUrl(url), url);
  }
});

test("refuses links a browser would take somewhere else (#221)", () => {
  for (const url of [
    "http://github.com/x",
    "https://github.com.evil.example/",
    "https://unflub.rmgn.net.evil/",
    "https://github.com/someone-else/unflub/releases",
    "https://github.com/ReimagineMediasX/",
    "https://github.com/sponsors/ReimagineMediasX",
    "https://github.com/x y",
    "https://github.com/ReimagineMedias/../evil/x",
    "https://github.com/ReimagineMedias/%2e%2e/evil",
    String.raw`https://github.com/ReimagineMedias/x\..\..\evil/repo`,
    String.raw`https://github.com/ReimagineMedias\..\evil/repo`,
    "https://github.com/ReimagineMedias/x%5c..%5c..%5cevil/repo",
    "https://github.com/ReimagineMedias/x%5C..%5C..%5Cevil/repo",
    "https://github.com/ReimagineMedias/./x",
    "https://github.com/ReimagineMedias/x\u0000y",
    "https://github.com/ReimagineMedias/x\u{1F600}",
    "https://github.com:443/ReimagineMedias/unflub",
    "https://unflub.rmgn.net:8443/",
    "https://unflub.rmgn.net/a/./../../x",
  ]) {
    assert.equal(isExternalUrl(url), false, url);
  }
});
