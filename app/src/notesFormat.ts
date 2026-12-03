/** Release notes as blocks: a small Markdown subset, parsed apart from React so it can be tested. */
export type NotesBlock =
  | { kind: "heading"; level: number; text: string; line: number }
  | { kind: "list"; ordered: boolean; items: string[]; line: number }
  | { kind: "paragraph"; text: string; line: number };

const COMMIT_SUFFIX = /\s*\(\[[^\]\n]+\]\(https:\/\/github\.com\/ReimagineMedias\/unflub\/commit\/[a-f\d]+\/?\)\)/gi;
const HEADING = /^(#{1,6})\s+(.+)$/;
// A section title of `release-notes.mjs --app` ("New:", "Fixes:") alone on a line. Only those titles, so a
// sentence such as "This release fixes:" above a list stays a paragraph.
const LABEL = /^(New|Fixes|Faster|Breaking changes|Other changes):$/;
const BULLET = /^[-*+]\s+(.+)$/;
const NUMBERED = /^\d+[.)]\s+(.+)$/;

export function parseNotes(notes: string): NotesBlock[] {
  const lines = notes.replace(COMMIT_SUFFIX, "").trim().split(/\r?\n/).map((line) => line.trim());
  const blocks: NotesBlock[] = [];
  const isList = (line: string | undefined) => line !== undefined && (BULLET.test(line) || NUMBERED.test(line));
  for (let i = 0; i < lines.length;) {
    const start = i;
    const line = lines[i++];
    if (!line) continue;
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2], line: start });
      continue;
    }
    const label = LABEL.exec(line);
    if (label && isList(lines[i])) {
      blocks.push({ kind: "heading", level: 2, text: label[1], line: start });
      continue;
    }
    const pattern = BULLET.test(line) ? BULLET : NUMBERED.test(line) ? NUMBERED : null;
    if (pattern) {
      const items = [line.replace(pattern, "$1")];
      while (i < lines.length && pattern.test(lines[i])) items.push(lines[i++].replace(pattern, "$1"));
      blocks.push({ kind: "list", ordered: pattern === NUMBERED, items, line: start });
      continue;
    }
    const paragraph = [line];
    while (lines[i] && !HEADING.test(lines[i]) && !isList(lines[i]) && !(LABEL.test(lines[i]) && isList(lines[i + 1]))) {
      paragraph.push(lines[i++]);
    }
    blocks.push({ kind: "paragraph", text: paragraph.join(" "), line: start });
  }
  return blocks;
}
