import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { ExternalUrl } from "./links";
import { wordKey } from "./dictionary";
import { planImport, type Additions } from "./dictionaryImport";
import {
  defaultSettings, type AppInfo, type CrashAnswer, type PauseControls, type RemoteMessage, type Settings, type StatsView,
  type SystemLook, type TourAction, type UpdateStatus,
} from "./types";

/** True inside the Tauri shell; false when the UI runs in a plain browser for previews. */
export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const query = () => new URLSearchParams(window.location.search);

/** The window sits on Mica (Windows 11; `open_settings` in lib.rs says so before the page
 * loads). Without it the System theme keeps an opaque background. */
export const micaBackdrop = inTauri && (window as Window & { __UNFLUB_MICA__?: boolean }).__UNFLUB_MICA__ === true;

let mock: Settings = {
  ...defaultSettings,
  onboarded: !query().has("welcome"),
  personalWords: ["rmgn", "Tauri", "unflub"],
  wordSources: { rmgn: null, tauri: 20782 },
  userRules: [["omw", "on my way"]],
};

export async function getSettings(): Promise<Settings> {
  return inTauri ? invoke<Settings>("get_settings") : structuredClone(mock);
}

/** `removed`: personal words the user removed since the last save, so a word the engine learned
 * meanwhile isn't merged back in. */
export async function setSettings(settings: Partial<Settings>, removed: string[] = []): Promise<Settings> {
  if (inTauri) return invoke<Settings>("set_settings", { settings, removed });
  const { wordSources: _ignored, ...patch } = structuredClone(settings);
  const next: Settings = { ...mock, ...patch };
  if (patch.personalWords) {
    // Mirrors the app: kept words keep their source, new ones are added by you.
    const known = new Set(mock.personalWords.map(wordKey));
    const sources = mock.wordSources ?? {};
    next.wordSources = Object.fromEntries(patch.personalWords.map(wordKey)
      .filter((key) => !known.has(key) || Object.prototype.hasOwnProperty.call(sources, key))
      .map((key) => [key, known.has(key) ? sources[key] : null]));
  }
  mock = next;
  return structuredClone(mock);
}

export async function settingsFileError(): Promise<string | null> {
  return inTauri ? invoke("settings_file_error") : null;
}

export async function onSettingsFileError(cb: (error: string | null) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  return listen<string | null>("settings-file-error", (e) => cb(e.payload));
}

/** The settings in effect couldn't be saved yet: they apply until unflub restarts, and it keeps
 * trying. Preview with ?unsaved. */
export async function settingsUnsaved(): Promise<boolean> {
  return inTauri ? invoke<boolean>("settings_unsaved") : query().has("unsaved");
}

export async function onSettingsUnsaved(cb: (unsaved: boolean) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  return listen<boolean>("settings-unsaved", (e) => cb(e.payload));
}

export async function pauseControls(): Promise<PauseControls> {
  return inTauri ? invoke<PauseControls>("pause_controls") : { paused: false, shortcutUnavailable: false };
}

export async function onPauseControls(cb: (controls: PauseControls) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  return listen<PauseControls>("pause-controls", (e) => cb(e.payload));
}

export async function resumeAutocorrect(): Promise<void> {
  if (inTauri) await invoke("resume_autocorrect");
}

export async function setPauseShortcut(binding: string): Promise<Settings | undefined> {
  if (inTauri) {
    await invoke("set_pause_shortcut", { binding });
    return;
  }
  // The plain browser preview has no global shortcuts.
  mock = { ...mock, pauseShortcut: binding.trim() };
  return structuredClone(mock);
}

export async function importDictionary(additions: Additions): Promise<Settings> {
  if (inTauri) return invoke("import_dictionary", { additions });
  if (planImport(additions, mock).rejected.length) throw new Error("dictionary changed or an addition was invalid");
  return setSettings({
    personalWords: [...mock.personalWords, ...additions.words],
    userRules: [...mock.userRules, ...additions.shortcuts],
  });
}

export async function resetSettings(): Promise<Settings> {
  if (inTauri) return invoke<Settings>("reset_settings");
  const { onboarded, shareUsageStats, sendCrashReports } = mock;
  mock = { ...structuredClone(defaultSettings), onboarded, shareUsageStats, sendCrashReports };
  return structuredClone(mock);
}

export async function systemLook(): Promise<SystemLook> {
  return inTauri ? invoke<SystemLook>("system_look") : { accent: "#0078D4", platform: "windows" };
}

export async function appVersion(): Promise<string> {
  return inTauri ? getVersion() : "preview";
}

const mockUpdate = (): UpdateStatus => {
  const v = query().get("update");
  const notes = [
    "## Fixes",
    "- **Engine:** Fixes a crash when a window closes mid-word.",
    "- The pill follows the caret in more apps.",
    "",
    "[Read the release on GitHub](https://github.com/ReimagineMedias/unflub/releases)",
  ].join("\n");
  if (v === "updated") return { state: v, version: "0.2.0" };
  if (v === "ready" || v === "available") return { state: v, version: "0.2.0", notes, critical: query().has("critical") };
  return { state: "idle" };
};

export async function updateStatus(): Promise<UpdateStatus> {
  return inTauri ? invoke<UpdateStatus>("update_status") : mockUpdate();
}

/** Checks now. With automatic updates on, a newer version downloads and comes back as "ready". */
export async function checkForUpdates(): Promise<UpdateStatus> {
  return inTauri ? invoke<UpdateStatus>("check_for_updates") : { state: "up-to-date" };
}

/** Installs the update (downloading it first if needed). unflub closes and the installer opens it again. */
export async function installUpdate(): Promise<void> {
  if (inTauri) await invoke("install_update");
}

/** The update status changed (background check, download, install, failure). Returns an unsubscribe function. */
export async function onUpdateStatus(cb: (s: UpdateStatus) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  return listen<UpdateStatus>("update-status", (e) => cb(e.payload));
}

/** Settings changed elsewhere (tray toggle, another window). Returns an unsubscribe function. */
export async function onSettingsChanged(cb: (s: Settings) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  return listen<Settings>("settings-changed", (e) => cb(e.payload));
}

/** The tray asked the open window to show a page. */
export async function onOpenPage(cb: (page: string) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  return listen<string>("open-page", (e) => cb(e.payload));
}

/** Opens one of our sites in the browser. The only way the window opens a link. */
export async function openExternal(url: ExternalUrl): Promise<void> {
  if (inTauri) await openUrl(url);
  else console.info("would open", url);
}

const mockStats: StatsView = {
  today: { corrections: 23, undos: 1, wordsChecked: 1840, keystrokesSaved: 96 },
  week: { corrections: 141, undos: 6, wordsChecked: 11230, keystrokesSaved: 590 },
  allTime: { corrections: 812, undos: 31, wordsChecked: 64110, keystrokesSaved: 3390 },
  last30: [12, 18, 9, 0, 0, 22, 25, 19, 30, 14, 8, 0, 17, 21, 26, 18, 20, 9, 0, 15, 24, 28, 31, 19, 12, 0, 16, 22, 27, 23],
  topWords: [
    { typo: "teh", fix: "the", count: 64 }, { typo: "adn", fix: "and", count: 41 }, { typo: "taht", fix: "that", count: 22 },
    { typo: "recieve", fix: "receive", count: 9 }, { typo: "wierd", fix: "weird", count: 6 },
  ],
  daysCounted: 30,
};

/** The local Stats page. Never sent anywhere. */
export async function statsView(): Promise<StatsView> {
  return inTauri ? invoke<StatsView>("stats_view") : structuredClone(mockStats);
}

export async function clearStats(): Promise<StatsView> {
  if (inTauri) return invoke<StatsView>("clear_stats");
  const zero = { corrections: 0, undos: 0, wordsChecked: 0, keystrokesSaved: 0 };
  return { today: zero, week: zero, allTime: zero, last30: Array<number>(30).fill(0), topWords: [], daysCounted: 0 };
}

/** A crash report from the last run is waiting for an answer. */
export async function crashReportPending(): Promise<boolean> {
  return inTauri ? invoke<boolean>("crash_report_pending") : query().has("crash");
}

export async function usageReportPreview(): Promise<{ stats: string | null; lastStats: string | null }> {
  if (inTauri) return invoke("send_preview");
  return {
    stats: mock.shareUsageStats && !query().has("managed")
      ? JSON.stringify({ schema: 3, counters: { corrections: 23 }, health: { crashes: 0 } }, null, 2)
      : null,
    lastStats: null,
  };
}

export async function crashReportPreview(): Promise<{ json: string; pending: boolean }> {
  if (inTauri) return invoke("crash_preview");
  return {
    json: JSON.stringify({
      platform: "native",
      level: "fatal",
      exception: { values: [{ type: "panic", value: "panic message withheld: unflub handles typed text" }] },
    }, null, 2),
    pending: query().has("crash"),
  };
}

export async function answerCrashReport(answer: CrashAnswer): Promise<void> {
  if (inTauri) await invoke("answer_crash_report", { answer });
}

export async function onCrashReport(cb: (pending: boolean) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  return listen<boolean>("crash-report", (e) => cb(e.payload));
}

/** unflub paused itself: another program is interfering with keyboard input. */
export async function inputInterference(): Promise<boolean> {
  return inTauri ? invoke<boolean>("input_interference") : query().has("interference");
}

export async function onInputInterference(cb: (active: boolean) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  return listen<boolean>("input-interference", (e) => cb(e.payload));
}

/** A note from the signed update manifest, if there is one to show. */
export async function remoteMessage(): Promise<RemoteMessage | null> {
  return inTauri ? invoke<RemoteMessage | null>("remote_message") : null;
}

export async function dismissMessage(id: string): Promise<void> {
  if (inTauri) await invoke("dismiss_message", { id });
}

export async function onRemoteMessage(cb: (m: RemoteMessage | null) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  return listen<RemoteMessage | null>("remote-message", (e) => cb(e.payload));
}

const mockInfo = (): AppInfo => {
  const managed = query().has("managed");
  return {
    installSource: (query().get("source") as AppInfo["installSource"] | null) ?? "installer",
    loginAllowed: !query().has("portable"),
    crashReportsAvailable: !query().has("nocrashreports"),
    managed: { disableUpdates: managed, disableUsageStats: managed, disableCrashReports: managed, disableRemoteConfig: managed },
  };
};

/** Where this copy came from (who updates it) and any machine policy. */
export async function appInfo(): Promise<AppInfo> {
  return inTauri ? invoke<AppInfo>("app_info") : mockInfo();
}

/**
 * A browser-preview stand-in for the tour's engine (tour.rs): three typos, Backspace twice to
 * undo, and remembering after two undos, whatever the settings say.
 */
const mockTour = (() => {
  const fixes: Record<string, string> = { teh: "the", adn: "and", recieve: "receive", taht: "that" };
  let word = "";
  let learned = new Set<string>();
  let undos = new Map<string, number>();
  let last: { original: string; corrected: string; boundary: string } | null = null;
  let held = false;
  const step = (key: string): TourAction => {
    const undo = last;
    last = null;
    if (key === "Reset") {
      word = "";
      return { kind: "pass" };
    }
    if (key === "Backspace") {
      if (undo && !held) {
        held = true;
        last = undo;
        return { kind: "hold", original: undo.original, corrected: undo.corrected };
      }
      held = false;
      if (undo) {
        const typo = undo.original.toLowerCase();
        undos.set(typo, (undos.get(typo) ?? 0) + 1);
        if ((undos.get(typo) ?? 0) >= 2) learned.add(typo);
        return { kind: "undo", delete: undo.corrected.length + 1, insert: undo.original + undo.boundary, ...undo };
      }
      word = word.slice(0, -1);
      return { kind: "pass" };
    }
    if (/^[\p{L}\p{N}'-]$/u.test(key)) { word += key; return { kind: "pass" }; }
    const typed = word;
    word = "";
    const fix = fixes[typed.toLowerCase()];
    if (!fix || learned.has(typed.toLowerCase())) return { kind: "pass" };
    last = { original: typed, corrected: fix, boundary: key };
    return { kind: "replace", delete: typed.length, insert: fix + key, original: typed, corrected: fix };
  };
  return {
    reset() { word = ""; learned = new Set(); undos = new Map(); last = null; held = false; },
    key(key: string): TourAction[] {
      // Like tour.rs: a held Backspace goes on before any other key.
      if (held && key !== "Backspace") {
        held = false;
        last = null;
        word = word.slice(0, -1);
        return [{ kind: "release" }, step(key)];
      }
      return [step(key)];
    },
  };
})();

/** What the window reports for the anonymous usage stats (`usage_event` in lib.rs; a closed list). */
export type UsageEvent = "stats_page_view" | "tour_replay" | "tour_completed" | "tour_skipped" | "update_dismissed";

/** Counts one thing for the usage stats. Fire and forget: a failure never reaches the UI. */
export function reportUsage(event: UsageEvent): void {
  if (!inTauri) return;
  try {
    invoke("usage_event", { event }).catch(() => {});
  } catch {
    // Stats must never break the window.
  }
}

/** A fresh practice box for the tour. */
export async function tourReset(): Promise<void> {
  if (inTauri) await invoke("tour_reset");
  else mockTour.reset();
}

/** One key typed in the tour's practice box: what to do with it, step by step. */
export async function tourKey(key: string): Promise<TourAction[]> {
  return inTauri ? invoke<TourAction[]>("tour_key", { key }) : mockTour.key(key);
}
