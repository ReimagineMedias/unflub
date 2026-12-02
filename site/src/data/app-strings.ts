/**
 * The settings window's own English strings (app/src/i18n/en.ts), read at build time so the site's settings demo
 * says exactly what the app says. `{system}` is the Windows spell checker, as on Windows.
 */
import { en, type StringKey } from "../../../app/src/i18n/en";

export type { StringKey };

/** The app string for `key`, with each `{name}` replaced by `vars.name`. */
export function t(key: StringKey, vars: Record<string, string | number> = {}): string {
  const all: Record<string, string | number> = { system: "Windows", ...vars };
  return en[key].replace(/\{(\w+)\}/g, (m, name: string) => (name in all ? String(all[name]) : m));
}
