import type { StringKey } from "./i18n";
import type { AppInfo, InstallSource, UpdateStatus } from "./types";

/** Only the setup's copies download and install updates themselves (src-tauri/src/install.rs). */
export const selfUpdates = (source: InstallSource): boolean => source === "installer";

/**
 * Copies that only ever get stable versions (InstallSource::channel in install.rs): betas ship
 * only as the setup.exe, and package managers offer what they packaged.
 */
export const stableOnly = (source: InstallSource): boolean => source !== "installer" && source !== "portable";

/** A machine policy means an organization deployed this copy (and its MSI updates). */
export const orgManaged = (info: AppInfo | null): boolean =>
  info ? Object.values(info.managed).some(Boolean) : false;

/** How a copy that doesn't update itself gets the new version: About's update row and the banner. */
export function viaKey(source: InstallSource, org: boolean): StringKey {
  switch (source) {
    case "scoop": return "about.via.scoop";
    case "winget": return "about.via.winget";
    case "chocolatey": return "about.via.chocolatey";
    case "store": return "about.via.store";
    case "msi": return org ? "about.via.org" : "about.via.msi";
    default: return "about.via.portable";
  }
}

/** The Automatic updates switch's hint when the switch does nothing for this copy. */
export function updatedByKey(source: InstallSource, org: boolean): StringKey {
  switch (source) {
    case "scoop": return "privacy.autoUpdate.scoop";
    case "winget": return "privacy.autoUpdate.winget";
    case "chocolatey": return "privacy.autoUpdate.chocolatey";
    case "store": return "privacy.autoUpdate.store";
    case "msi": return org ? "about.via.org" : "privacy.autoUpdate.msi";
    default: return "privacy.autoUpdate.portable";
  }
}

/**
 * The important-update banner: a critical update found or downloaded. The setup's copies get
 * "Update now"; any other copy is told how to update it, since unflub can't install it there.
 */
export function criticalBanner(update: UpdateStatus, source: InstallSource): { version: string; install: boolean } | null {
  if ((update.state !== "available" && update.state !== "ready") || !update.critical) return null;
  return { version: update.version, install: selfUpdates(source) };
}
