import assert from "node:assert/strict";
import { test } from "node:test";
import { criticalBanner, orgManaged, selfUpdates, stableOnly, updatedByKey, viaKey } from "./updateSource.ts";

const SOURCES = ["installer", "msi", "winget", "chocolatey", "scoop", "store", "portable"];
const critical = (state) => ({ state, version: "0.2.0", notes: "", critical: true });

test("the critical banner follows who updates the copy, not the Automatic updates switch", () => {
  for (const state of ["available", "ready"]) {
    assert.deepEqual(criticalBanner(critical(state), "installer"), { version: "0.2.0", install: true });
    for (const source of SOURCES.filter((s) => s !== "installer")) {
      assert.deepEqual(criticalBanner(critical(state), source), { version: "0.2.0", install: false }, source);
    }
  }
  assert.equal(criticalBanner({ ...critical("available"), critical: false }, "installer"), null);
  assert.equal(criticalBanner({ state: "downloading", version: "0.2.0" }, "installer"), null);
  assert.equal(criticalBanner({ state: "up-to-date" }, "scoop"), null);
});

test("only the setup's copies update themselves, and every other copy says who does", () => {
  assert.deepEqual(SOURCES.filter(selfUpdates), ["installer"]);
  assert.equal(viaKey("scoop", false), "about.via.scoop");
  assert.equal(viaKey("msi", false), "about.via.msi");
  assert.equal(viaKey("msi", true), "about.via.org");
  assert.equal(updatedByKey("winget", false), "privacy.autoUpdate.winget");
  assert.equal(updatedByKey("msi", true), "about.via.org");
  assert.equal(updatedByKey("portable", false), "privacy.autoUpdate.portable");
});

test("MSI and package-manager copies stay on stable, like install.rs", () => {
  assert.deepEqual(SOURCES.filter((s) => !stableOnly(s)), ["installer", "portable"]);
});

test("any machine policy means an organization manages the copy", () => {
  const managed = { disableUpdates: false, disableUsageStats: false, disableCrashReports: false, disableRemoteConfig: false };
  assert.equal(orgManaged(null), false);
  assert.equal(orgManaged({ installSource: "msi", loginAllowed: true, managed }), false);
  assert.equal(orgManaged({ installSource: "msi", loginAllowed: true, managed: { ...managed, disableUsageStats: true } }), true);
});
