import assert from "node:assert/strict";
import { test } from "node:test";
import { sendsUsageStats } from "./privacy.ts";

const info = (disableUsageStats) => ({
  installSource: "installer", loginAllowed: true,
  managed: { disableUpdates: false, disableUsageStats, disableCrashReports: false, disableRemoteConfig: false },
});

test("the privacy lead says stats are sent only once policy is known and allows them", () => {
  assert.equal(sendsUsageStats(true, null), false);
  assert.equal(sendsUsageStats(true, info(true)), false);
  assert.equal(sendsUsageStats(true, info(false)), true);
  assert.equal(sendsUsageStats(false, info(false)), false);
});
