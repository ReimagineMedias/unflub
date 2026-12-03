/** Addresses the window opens. Keep in step with src-tauri/src/links.rs (a test checks). */
export const LINKS = {
  sponsor: "https://github.com/sponsors/ReimagineMedias",
  repo: "https://github.com/ReimagineMedias/unflub",
  site: "https://unflub.rmgn.net/",
  terms: "https://unflub.rmgn.net/terms/",
  privacy: "https://unflub.rmgn.net/privacy/",
} as const;

/**
 * A link the app may open: our GitHub owner, the sponsors page and the site only. The app checks
 * it again (links.rs `openable`) before it opens it; the window has no opener permission. Use `<ExternalLink>`; raw `<a>` links do nothing in
 * the app window.
 */
export type ExternalUrl = `https://github.com/${string}` | `https://unflub.rmgn.net/${string}`;

const PREFIXES = ["https://github.com/ReimagineMedias/", "https://unflub.rmgn.net/"];

export function isExternalUrl(url: string): url is ExternalUrl {
  const allowed = url === LINKS.sponsor || PREFIXES.some((p) => url.startsWith(p));
  // No "/.." or "\" either: the browser would resolve it out of the allowed prefix (#221).
  return allowed && !/\s|\\|\/\.\.|%2e|%5c/i.test(url) && parsedInScope(url);
}

/**
 * The URL as the browser parses it: unchanged by parsing, https on the default port, no user
 * info, and on GitHub only under our owner (or the sponsors page). Mirrors links.rs.
 */
function parsedInScope(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.href !== url || parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return false;
  }
  const owner = parsed.pathname.split("/")[1];
  if (parsed.hostname === "github.com") return owner === "ReimagineMedias" || url === LINKS.sponsor;
  return parsed.hostname === "unflub.rmgn.net";
}
