import type { StringKey } from "./i18n/en.ts";

/** The codes the app's settings commands fail with (`Refusal::code` in settings.rs), in words. A
 * settings.rs test checks every code is listed here. */
const KEYS: Record<string, StringKey> = {
  "invalid": "settings.error.invalid",
  "managed": "settings.error.managed",
  "installed-only": "settings.error.installedOnly",
  "pending-edit": "settings.error.pendingEdit",
  "fix-file": "settings.error.fixFile",
  "too-large": "settings.error.tooLarge",
};

/** What to tell the user about a failed settings change. Any other reason (a disk error, a code
 * from a newer app) gets general words, never the raw text. */
export function settingsErrorKey(reason: unknown): StringKey {
  return typeof reason === "string" && Object.prototype.hasOwnProperty.call(KEYS, reason) ? KEYS[reason] : "settings.error.unknown";
}
