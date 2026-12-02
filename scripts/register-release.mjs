#!/usr/bin/env node
// Writes the body of `POST /unflub/v1/admin/releases` from the signed bundles in one folder.
//
//   node scripts/register-release.mjs --dir <assets> --version 0.2.0 [--notes-file release-notes.md]
//
// One platform per architecture, keyed like the manifest (`windows-x86_64`): `file` is the NSIS
// setup the updater runs (a GitHub Release asset), `signature` its .sig, `sha256` and `size` its
// bytes, `installer` what the website serves (the same setup). Pre-release versions (0.3.0-beta.1)
// go to the beta channel. The API registers every release paused at 0% (docs/releasing.md); its
// publish step then writes the signed manifest, `tauri-{target}-{arch}.json` and the redirects
// from dl.rmgn.net/unflub/{version}/{file} to the GitHub Release asset.
//
// Tests: node --test scripts/*.test.mjs

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The most the About page shows (the API takes up to 10,000); the full notes are on GitHub. */
export const MAX_APP_NOTES = 4000;

/**
 * The notes for the About page: whole lines up to `max` characters. Longer notes end on a line
 * break, drop a section title left without items, and close with a link to the GitHub release.
 */
export function appNotes(notes, version, max = MAX_APP_NOTES) {
  const text = notes.trim();
  if (text.length <= max) return text;
  const more = `[See all changes](https://github.com/ReimagineMedias/unflub/releases/tag/v${version})`;
  const lines = text.slice(0, text.lastIndexOf("\n", max - more.length - 2) + 1).split("\n");
  // Drop blank lines and a section title ("Fixes:", "## Fixes") left without its items.
  while (lines.length && /^\s*$|:\s*$|^\s*#/.test(lines.at(-1))) lines.pop();
  const kept = lines.join("\n").trimEnd();
  return kept ? `${kept}\n\n${more}` : more;
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")) return process.argv[i + 1];
  if (fallback === undefined) {
    console.error(`missing --${name}`);
    process.exit(2);
  }
  return fallback;
}

function main() {
  const dir = arg("dir");
  const version = arg("version");
  const notesFile = arg("notes-file", "");
  const files = readdirSync(dir).sort();

  const ARCH = { x64: "x86_64", arm64: "aarch64" };
  const platforms = {};
  for (const file of files) {
    const m = /_(x64|arm64)-setup\.exe$/.exec(file);
    if (!m) continue;
    if (!files.includes(`${file}.sig`)) throw new Error(`${file} has no .sig beside it`);
    const bytes = readFileSync(join(dir, file));
    platforms[`windows-${ARCH[m[1]]}`] = {
      file,
      signature: readFileSync(join(dir, `${file}.sig`), "utf8").trim(),
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length,
      installer: file,
    };
  }
  if (Object.keys(platforms).length === 0) throw new Error(`no setup.exe in ${dir}`);

  const body = {
    version,
    channel: version.includes("-") ? "beta" : "stable",
    notes: appNotes(notesFile ? readFileSync(notesFile, "utf8") : "", version),
    pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    platforms,
  };
  process.stdout.write(JSON.stringify(body, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
