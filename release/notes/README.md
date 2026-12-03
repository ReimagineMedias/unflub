# Hand-written app notes

What the About page shows for a release. `node scripts/release-notes.mjs --app --version <version>` prints
`<version>.txt` from this folder when it exists, and otherwise builds the notes from commit subjects. The
release workflow sends that text to api.rmgn.net, so commit the file before tagging.

- Name: the version without the `v`, e.g. `0.2.0-beta.1.txt`.
- Format: `New:`, `Fixes:`, `Faster:`, `Breaking changes:` or `Other changes:` alone on a line, each followed by
  `- ` items. The About page shows those titles as headings; any other line is plain text.
- Plain words about what changed for the user. No internal work (pipes, CI, dependencies, crash report
  details). Keep it under 1,500 characters; the full notes are on GitHub.
