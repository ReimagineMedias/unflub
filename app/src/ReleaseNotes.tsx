import { Fragment, type ReactNode } from "react";
import { ExternalLink } from "./components";
import { t } from "./i18n";
import { isExternalUrl } from "./links";
import { parseNotes } from "./notesFormat";

const INLINE = /\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|[*_]([^*_\n]+)[*_]|`([^`\n]+)`/g;

function inline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(INLINE)) {
    const { index } = match;
    const [token, label, url, bold, italic, code] = match;
    nodes.push(text.slice(end, index));
    if (bold) nodes.push(<strong key={index}>{bold}</strong>);
    else if (italic) nodes.push(<em key={index}>{italic}</em>);
    else if (code) nodes.push(<code key={index}>{code}</code>);
    else if (isExternalUrl(url)) nodes.push(<ExternalLink key={index} href={url}>{label}</ExternalLink>);
    else nodes.push(label);
    end = index + token.length;
  }
  nodes.push(text.slice(end));
  return nodes;
}

function blocks(notes: string) {
  return parseNotes(notes).map((block) => {
    if (block.kind === "heading") {
      const Heading = block.level <= 2 ? "h3" : "h4";
      return <Heading key={block.line}>{inline(block.text)}</Heading>;
    }
    if (block.kind === "list") {
      const List = block.ordered ? "ol" : "ul";
      return <List key={block.line}>{block.items.map((item, index) => <li key={index}>{inline(item)}</li>)}</List>;
    }
    return <p key={block.line}>{inline(block.text)}</p>;
  });
}

/** Release notes are text with a small Markdown subset. React escapes everything else. */
export function ReleaseNotes({ notes }: { notes: string }) {
  const content = blocks(notes);
  if (!content.length) return null;
  return (
    <Fragment>
      <small className="notes-title">{t("about.notes")}</small>
      <div className="notes" role="region" aria-label={t("about.notes")} tabIndex={0}>{content}</div>
    </Fragment>
  );
}
