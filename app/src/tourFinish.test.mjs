import assert from "node:assert/strict";
import { test } from "node:test";
import { finishTour } from "./tourFinish.ts";

test("a failed first-run save keeps the tour open where it was (#220)", async () => {
  let closed = false;
  assert.deepEqual(await finishTour(async () => false, () => { closed = true; }, 0), { closed: false, saved: false });
  assert.equal(closed, false);
});

test("a second failed save closes the tour for this session anyway", async () => {
  let closed = false;
  assert.deepEqual(await finishTour(async () => false, () => { closed = true; }, 1), { closed: true, saved: false });
  assert.equal(closed, true);
});

test("the tour closes once the first run is saved, or at once when replayed", async () => {
  const order = [];
  assert.deepEqual(await finishTour(async () => { order.push("save"); return true; }, () => order.push("close"), 0),
    { closed: true, saved: true });
  assert.deepEqual(order, ["save", "close"]);
  let closed = false;
  assert.deepEqual(await finishTour(null, () => { closed = true; }, 0), { closed: true, saved: true });
  assert.equal(closed, true);
});

test("a failed save takes back onboarded before the tour closes or stays (#220)", async () => {
  const order = [];
  await finishTour(async () => false, () => order.push("close"), 0, () => order.push("revert"));
  await finishTour(async () => false, () => order.push("close"), 1, () => order.push("revert"));
  assert.deepEqual(order, ["revert", "revert", "close"]);
  let reverted = false;
  await finishTour(async () => true, () => {}, 0, () => { reverted = true; });
  await finishTour(null, () => {}, 0, () => { reverted = true; });
  assert.equal(reverted, false);
});
