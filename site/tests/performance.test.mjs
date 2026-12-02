// The home page's performance figures quote docs/performance.md ("In everyday use"): the first row of its memory
// table (both processes of an installed copy in daily use) and of its decision-time table (the app's own timings),
// so a new measurement there has to reach the site too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PERFORMANCE } from "../src/data/performance.ts";

const doc = readFileSync(new URL("../../docs/performance.md", import.meta.url), "utf8");
const everyday = doc.split("## In everyday use")[1]?.split("\n## ")[0] ?? "";

/** The cells of the first data row of the table whose header row starts with `header`. */
function firstRow(header) {
  const lines = everyday.split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith(header));
  assert.ok(at >= 0, `docs/performance.md "In everyday use" has a table starting ${header}`);
  return lines[at + 2]
    .split("|")
    .slice(1, -1)
    .map((c) => c.trim());
}

const stat = (unit) => PERFORMANCE.stats.find((s) => s.unit === unit);

test("the memory figure is the everyday figure in docs/performance.md", () => {
  const both = firstRow("| What | Engine | App | Both |")[3];
  const low = Number(both.match(/^[\d.]+/)?.[0]);
  assert.ok(low > 0, `a figure in MB: ${both}`);
  assert.equal(stat("MB").value, `~${Math.round(low)}`);
});

test("the decision time is the field p50 in docs/performance.md, rounded up", () => {
  const p50 = firstRow("| What | p50 | p90 | p99 | max |")[1];
  const us = Number(p50.match(/^([\d.]+) µs$/)?.[1]);
  assert.ok(us > 0, `a figure in µs: ${p50}`);
  assert.equal(stat("ms").value, String(Math.ceil(us / 100) / 10));
});
