import assert from "node:assert/strict";
import { test } from "node:test";
import { finishTour } from "./tourFinish.ts";

test("a failed first-run save keeps the tour open where it was (#220)", async () => {
  let closed = false;
  assert.equal(await finishTour(async () => false, () => { closed = true; }), false);
  assert.equal(closed, false);
});

test("the tour closes once the first run is saved, or at once when replayed", async () => {
  const order = [];
  assert.equal(await finishTour(async () => { order.push("save"); return true; }, () => order.push("close")), true);
  assert.deepEqual(order, ["save", "close"]);
  let closed = false;
  assert.equal(await finishTour(null, () => { closed = true; }), true);
  assert.equal(closed, true);
});
