/** Pure parts of the download flow, kept free of the DOM so tests/download.test.mjs can run them in Node. */

/** How long the Turnstile script may take to load before we give up on it. */
export const SCRIPT_TIMEOUT_MS = 8000;
/** How long a download check may take from the click, script included, before the GitHub fallback. Starts again
 *  after an interactive challenge, and never runs while the visitor is solving one. */
export const CHECK_TIMEOUT_MS = 12000;
/** How long the "opening GitHub instead" message shows before the fallback opens. */
export const FALLBACK_DELAY_MS = 2500;
/** How long the API may take to answer with the installer's address. */
export const API_TIMEOUT_MS = 4000;
/** Where an API answer may send the visitor: anywhere on our download host, or unflub's releases on GitHub. */
export const ALLOWED_TARGETS: readonly { host: string; path: string }[] = [
  { host: "dl.rmgn.net", path: "/" },
  { host: "github.com", path: "/ReimagineMedias/unflub/releases/" },
];
/** The host the API sends a visitor to when it turns the check down (a missing, failed or foreign token). */
const FALLBACK_HOST = "github.com";

/** The ref to count: the landing page's ?ref= if rmgn-api counts it, else the one kept for this visit, else "site". */
export function pickRef(search: string, kept: string | null, known: ReadonlySet<string>): string {
  const fromUrl = new URLSearchParams(search).get("ref") ?? "";
  if (known.has(fromUrl)) return fromUrl;
  if (kept && known.has(kept)) return kept;
  return "site";
}

/** The API link, with the ref, the Turnstile token as `t` and the processor as `arch` (each when there is one). */
export function downloadUrl(api: string, ref: string, token?: string, arch?: Arch | null): string {
  const url = new URL(api);
  url.searchParams.set("ref", ref);
  if (token) url.searchParams.set("t", token);
  if (arch) url.searchParams.set("arch", arch);
  return url.href;
}

/** The processor names the download API takes. Without `arch` it serves x86_64 to Windows. */
export type Arch = "x86_64" | "aarch64";

/** What the browser says about its processor: User-Agent Client Hints where they exist, and the UA string. */
export interface ArchHints {
  /** `getHighEntropyValues(["architecture"])`: "arm" or "x86" (Chromium browsers). */
  architecture?: string | undefined;
  /** `getHighEntropyValues(["bitness"])`: "64" or "32". */
  bitness?: string | undefined;
  userAgent?: string | undefined;
}

/** "aarch64" for Windows on ARM, null otherwise (the API's x86_64 default fits, and x64 builds also run under
 *  emulation). Firefox and Safari send no client hints and Firefox on ARM reports x64, so they get the default. */
export function windowsArch(h: ArchHints): Arch | null {
  if (h.architecture?.toLowerCase() === "arm" && h.bitness !== "32") return "aarch64";
  if (/\b(arm64|aarch64)\b/i.test(h.userAgent ?? "")) return "aarch64";
  return null;
}

/** The API's JSON answer (`?format=json`, `{ "url": … }`), accepted only for an https URL under an allowed path. */
export function targetFrom(json: unknown, allowed: readonly { host: string; path: string }[] = ALLOWED_TARGETS): string | null {
  if (typeof json !== "object" || json === null || !("url" in json)) return null;
  const raw = (json as { url: unknown }).url;
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw);
    const ok = u.protocol === "https:" && !u.username && !u.password && u.port === "";
    return ok && allowed.some((a) => u.hostname === a.host && u.pathname.startsWith(a.path)) ? u.href : null;
  } catch {
    return null;
  }
}

/** Whether an accepted target is the installer, or the API's GitHub fallback (it turned the check down). */
export function targetKind(target: string): "installer" | "fallback" {
  return new URL(target).hostname === FALLBACK_HOST ? "fallback" : "installer";
}

/** Whether a link points at the download endpoint itself (same origin and path), not somewhere else. */
export function isDownloadHref(href: string, api: string): boolean {
  try {
    const a = new URL(href);
    const b = new URL(api);
    return a.origin === b.origin && a.pathname === b.pathname;
  } catch {
    return false;
  }
}

export class TimeoutError extends Error {
  constructor(what: string) {
    super(`${what} timed out`);
    this.name = "TimeoutError";
  }
}

/** One deadline for a whole download check, started at the click. `expired` rejects with TimeoutError when it runs
 *  out; `stop()` pauses it (an interactive challenge is on screen) and `restart()` gives it its full time again. */
export interface Deadline {
  readonly expired: Promise<never>;
  stop(): void;
  restart(): void;
}

export function deadline(ms: number, what: string): Deadline {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reject: (e: Error) => void = () => undefined;
  let done = false;
  const expired = new Promise<never>((_, r) => {
    reject = r;
  });
  // Nobody may be waiting by the time it runs out; that is not an error.
  expired.catch(() => undefined);
  const stop = (): void => clearTimeout(timer);
  const restart = (): void => {
    stop();
    if (done) return;
    timer = setTimeout(() => {
      done = true;
      reject(new TimeoutError(what));
    }, ms);
  };
  restart();
  return { expired, stop, restart };
}

/** Rejects with TimeoutError if `p` hasn't settled within `ms`. `stop()` cancels the deadline. */
export function withDeadline<T>(p: Promise<T>, ms: number, what: string): { promise: Promise<T>; stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(what)), ms);
  });
  const promise = Promise.race([p, deadline]).finally(() => clearTimeout(timer));
  return { promise, stop: () => clearTimeout(timer) };
}
