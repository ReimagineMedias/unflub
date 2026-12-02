import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { readableAccent, systemActionAccent, systemTourKeyAccent } from "./accentContrast";
import {
  answerCrashReport, appInfo, appVersion, checkForUpdates, crashReportPending, dismissMessage, getSettings, inTauri,
  inputInterference, onInputInterference, onPauseControls, pauseControls, resumeAutocorrect, setPauseShortcut,
  installUpdate, onCrashReport, onOpenPage, onRemoteMessage, onSettingsChanged, onUpdateStatus, remoteMessage,
  onSettingsFileError, reportUsage, resetSettings, setSettings, settingsFileError, systemLook, updateStatus,
} from "./api";
import { AppIcon, ChipList, ExternalLink, Logo, NavIcon, PowerSwitch, Row, Segmented, Slider, Switch } from "./components";
import { focusTitleAfter } from "./keyboard";
import { ReleaseNotes } from "./ReleaseNotes";
import { t, type StringKey } from "./i18n";
import { LINKS, isExternalUrl } from "./links";
import { PillPreview } from "./PillPreview";
import { powerState, switchedOn } from "./powerState";
import { settingsErrorKey } from "./settingsError";
import { PrivacyPage } from "./PrivacyPage";
import { DictionaryPage } from "./DictionaryPage";
import { CrashReportPreview } from "./ReportPreview";
import { StatsPage } from "./StatsPage";
import { Tour } from "./Tour";
import { finishTour } from "./tourFinish";
import { LIMITS, type AppInfo, type EngineMode, type PauseControls, type RemoteMessage, type Settings, type SystemLook, type Theme, type UndoMode, type UpdateStatus } from "./types";

type Page = "general" | "correction" | "appearance" | "apps" | "dictionary" | "stats" | "privacy" | "about";
const PAGES: { id: Page; label: StringKey }[] = [
  { id: "general", label: "nav.general" },
  { id: "correction", label: "nav.correction" },
  { id: "appearance", label: "nav.appearance" },
  { id: "apps", label: "nav.apps" },
  { id: "dictionary", label: "nav.dictionary" },
  { id: "stats", label: "nav.stats" },
  { id: "privacy", label: "nav.privacy" },
  { id: "about", label: "nav.about" },
];
const isPage = (p: string | null): p is Page => PAGES.some((x) => x.id === p);

const THEMES: { id: Theme; name: StringKey; note: StringKey; swatch: string[]; bg: string }[] = [
  { id: "unflub", name: "appearance.theme.unflub", note: "appearance.theme.unflub.note", swatch: ["#2D1916", "#79453A", "#B06A5C"], bg: "#F2E6E3" },
  { id: "paper", name: "appearance.theme.paper", note: "appearance.theme.paper.note", swatch: ["#292827", "#4e4843", "#a77a55"], bg: "#e7e2da" },
  { id: "ink", name: "appearance.theme.ink", note: "appearance.theme.ink.note", swatch: ["#ededef", "#8a8f98", "#c69c72"], bg: "#121214" },
  { id: "system", name: "appearance.theme.system", note: "appearance.theme.system.note", swatch: [], bg: "linear-gradient(135deg,#dfe7f2,#ece6f0)" },
];

function updateHint(u: UpdateStatus, auto: boolean, info: AppInfo | null): string {
  if (info?.managed.disableUpdates) return t("about.check.managed");
  switch (u.state) {
    case "checking": return t("about.check.checking");
    case "up-to-date": return t("about.check.latest");
    case "error": return t(u.phase === "install" ? "about.install.error" : "about.check.error", { message: u.message });
    default: return auto ? t("about.check.auto") : t("about.check.manual");
  }
}

const initialPage = (): Page => {
  const p = new URLSearchParams(window.location.search).get("page");
  return isPage(p) ? p : "general";
};

/** The three modes on the main row; the single-engine ones live under Advanced. The selected
 * mode's tip shows under the buttons. */
const MAIN_MODES: { value: EngineMode; label: StringKey; tip: StringKey }[] = [
  { value: "both", label: "correction.engine.careful", tip: "correction.engine.careful.tip" },
  { value: "balanced", label: "correction.engine.balanced", tip: "correction.engine.balanced.tip" },
  { value: "aggressive", label: "correction.engine.phone", tip: "correction.engine.phone.tip" },
];

function useResolvedMode(appearance: Settings["appearance"] | undefined) {
  const query = "(prefers-color-scheme: dark)";
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  if (appearance === "light") return "light";
  if (appearance === "dark") return "dark";
  return systemDark ? "dark" : "light";
}

/** Shown above every page: a crash report waiting for an answer, unflub pausing itself, or an
 * important update. */
function Banners({ crash, onCrash, interference, update, autoUpdate, onInstall, onDetails }: {
  crash: boolean;
  interference: boolean;
  onCrash: (a: "send" | "dont-send" | "always-send") => void;
  update: UpdateStatus;
  autoUpdate: boolean;
  onInstall: () => void;
  onDetails: () => void;
}) {
  const critical = update.state === "available" && update.critical && !autoUpdate;
  if (!crash && !interference && !critical) return null;
  return (
    <div className="banners">
      {interference && (
        <div className="banner important" role="status">
          <span>{t("banner.interference")}</span>
        </div>
      )}
      {crash && (
        <div className="banner" role="status">
          <span>{t("banner.crash")}</span>
          <div className="actions">
            <CrashReportPreview label={t("banner.crash.details")} />
            <button className="btn" onClick={() => onCrash("send")}>{t("banner.crash.send")}</button>
            <button className="btn ghost" onClick={() => onCrash("dont-send")}>{t("banner.crash.dontSend")}</button>
            <button className="link" onClick={() => onCrash("always-send")}>{t("banner.crash.always")}</button>
          </div>
        </div>
      )}
      {critical && (
        <div className="banner important" role="status">
          <span>{t("banner.critical", { version: update.version })}</span>
          <div className="actions">
            <button className="btn" onClick={onInstall}>{t("banner.critical.install")}</button>
            <button className="btn ghost" onClick={onDetails}>{t("banner.critical.details")}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Open while a single engine is in use; after that it stays as the user left it, so choosing Both
 * inside it doesn't fold it shut. */
function Advanced({ initiallyOpen, children }: { initiallyOpen: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <details className="exact" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t("correction.advanced")}</summary>
      <div className="exact-body card">{children}</div>
    </details>
  );
}

function ShortcutSetting({ binding, unavailable, onPreviewSave }: {
  binding: string;
  unavailable: boolean;
  onPreviewSave: (settings: Settings) => void;
}) {
  const [draft, setDraft] = useState(binding);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"invalid" | "save" | null>(null);
  async function save() {
    setSaving(true);
    setError(null);
    try {
      const preview = await setPauseShortcut(draft);
      if (preview) onPreviewSave(preview);
    } catch (reason) {
      setError(reason === "invalid" ? "invalid" : "save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Row stack label={t("general.shortcut")} hint={t("general.shortcut.hint")}>
      <form className="add" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input aria-label={t("general.shortcut")} placeholder={t("general.shortcut.off")} maxLength={32}
          autoComplete="off" spellCheck={false} value={draft} onChange={(e) => { setDraft(e.target.value); setError(null); }} />
        <button type="submit" className="btn" disabled={saving || (draft === binding && !unavailable)}>
          {t("general.shortcut.save")}
        </button>
      </form>
      {(error || unavailable) && (
        <small role="status">{t(error ? (error === "invalid" ? "general.shortcut.invalid" : "general.shortcut.failed") : "general.shortcut.unavailable")}</small>
      )}
    </Row>
  );
}

export default function App() {
  const [settings, setLocal] = useState<Settings | null>(null);
  const [look, setLook] = useState<SystemLook>({ accent: null, platform: "windows" });
  const [page, setPage] = useState<Page>(initialPage);
  const [version, setVersion] = useState("");
  const [updateState, setUpdateState] = useState<UpdateStatus>({ state: "idle" });
  const [laterFor, setLaterFor] = useState<string | null>(null);
  const [crash, setCrash] = useState(false);
  const [interference, setInterference] = useState(false);
  const [controls, setControls] = useState<PauseControls>({ paused: false, shortcutUnavailable: false });
  const [fileError, setFileError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [message, setMessage] = useState<RemoteMessage | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [touring, setTouring] = useState(() => new URLSearchParams(window.location.search).get("page") === "tour");
  /** The first-run tour closed although `onboarded` didn't save: not shown again this session. */
  const [tourDropped, setTourDropped] = useState(false);
  const tourSaveFailures = useRef(0);
  const autocorrectHint = useId();
  const saveTimer = useRef<number | undefined>(undefined);
  /** What the window shows, as of the last change (state may not have rendered it yet). */
  const latest = useRef<Settings | null>(null);
  const show = useCallback((s: Settings) => {
    latest.current = s;
    setLocal(s);
  }, []);
  /** Settings changed in the window and not sent yet. */
  const unsaved = useRef<Partial<Settings> | null>(null);
  /** Every field the window changed that isn't saved yet (unsent or still being saved), so news
   * from elsewhere (the tray, a learned word, an older save) never undoes it. */
  const dirty = useRef<Partial<Settings>>({});
  const saving = useRef(0);
  const saveQueue = useRef(Promise.resolve(true));
  /** Settings from the app, with the window's own changes still on top. */
  const fromApp = useCallback((s: Settings) => {
    const merged = { ...s, ...dirty.current };
    show(merged);
  }, [show]);
  /** Personal words removed since the last save (see `setSettings`). */
  const removedWords = useRef(new Set<string>());

  useEffect(() => {
    getSettings().then((s) => {
      // Preview hooks for screenshots in a plain browser: ?theme=ink&mode=dark
      const q = new URLSearchParams(window.location.search);
      const theme = q.get("theme") as Theme | null;
      const appearance = q.get("mode") as Settings["appearance"] | null;
      show({ ...s, ...(theme && { theme }), ...(appearance && { appearance }) });
    });
    systemLook().then(setLook);
    appVersion().then(setVersion);
    updateStatus().then(setUpdateState);
    crashReportPending().then(setCrash);
    inputInterference().then(setInterference);
    pauseControls().then(setControls);
    settingsFileError().then(setFileError);
    remoteMessage().then(setMessage);
    appInfo().then(setInfo);
    const offs: Promise<() => void>[] = [
      onSettingsChanged(fromApp),
      onUpdateStatus(setUpdateState),
      onCrashReport(setCrash),
      onInputInterference(setInterference),
      onPauseControls(setControls),
      onSettingsFileError(setFileError),
      onRemoteMessage(setMessage),
      onOpenPage((p) => {
        if (p === "tour") setTouring(true);
        else if (isPage(p)) setPage(p);
      }),
    ];
    return () => offs.forEach((off) => void off.then((f) => f()));
  }, [show, fromApp]);

  // A page change, or closing the tour, replaces the content under the focused control: move focus to
  // the new page's title.
  const view = !settings ? null : !settings.onboarded || touring ? "tour" : page;
  const shownView = useRef(view);
  useEffect(() => {
    const from = shownView.current;
    shownView.current = view;
    if (!focusTitleAfter(from, view)) return;
    const h1 = document.querySelector<HTMLElement>("main h1");
    h1?.setAttribute("tabindex", "-1");
    h1?.focus();
  }, [view]);

  const mode = useResolvedMode(settings?.appearance);
  const theme = settings?.theme;
  useEffect(() => {
    if (!theme) return;
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.mode = mode;
    if (inTauri) root.dataset.tauri = "";
    if (theme === "system") {
      const dark = mode === "dark";
      const accent = look.accent ?? (dark ? "#60cdff" : "#005fb8");
      root.style.setProperty("--os-accent", accent);
      root.style.setProperty("--os-action", systemActionAccent(accent, dark));
      root.style.setProperty("--os-link", readableAccent(accent, dark ? "#606060" : "#9e9e9e", dark ? 255 : 0));
      root.style.setProperty("--os-tour-key", systemTourKeyAccent(accent, dark));
    }
  }, [theme, mode, look.accent]);

  /** Send the unsaved change now. */
  const flush = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    const next = unsaved.current;
    if (!next) return saveQueue.current;
    unsaved.current = null;
    const removed = [...removedWords.current];
    removedWords.current.clear();
    saving.current += 1;
    setSaveError(null);
    // Apply local saves in order so an older snapshot cannot replace a newer one.
    const queued = saveQueue.current.then(async () => {
      let saved = false;
      try {
        await setSettings(next, removed);
        saved = true;
      } catch (reason) {
        setSaveError(t(settingsErrorKey(reason)));
      } finally {
        saving.current -= 1;
      }
      if (saving.current === 0 && !unsaved.current) {
        // Everything is saved: show the app's settings as they are now (words learned meanwhile).
        dirty.current = {};
        try {
          const current = await getSettings();
          if (saving.current === 0 && !unsaved.current) show(current);
        } catch (error) {
          console.error("Settings refresh failed", error);
        }
      }
      if (saveQueue.current === queued) saveQueue.current = Promise.resolve(true);
      return saved;
    });
    saveQueue.current = queued;
    return queued;
  }, [show]);

  // Closing the window destroys the page: whatever is still waiting goes now.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [flush]);

  /** Optimistic local update, saved at once. `later`: a slider moving or a field being typed in,
   * saved 200 ms after the last change (or on release) so it doesn't write on every step. */
  const update = useCallback((patch: Partial<Settings>, later = false) => {
    const prev = latest.current;
    if (!prev) return;
    const next = { ...prev, ...patch };
    if (patch.personalWords) {
      for (const w of prev.personalWords) if (!patch.personalWords.includes(w)) removedWords.current.add(w);
      for (const w of patch.personalWords) removedWords.current.delete(w);
    }
    dirty.current = { ...dirty.current, ...patch };
    unsaved.current = { ...unsaved.current, ...patch };
    show(next);
    window.clearTimeout(saveTimer.current);
    if (later) saveTimer.current = window.setTimeout(flush, 200);
    else flush();
  }, [flush, show]);

  const install = () => void installUpdate().catch((e) => setUpdateState((status) => (
    (status.state === "error" && status.phase === "install") || status.state === "installing"
      ? status
      : { state: "error", phase: "install", message: String(e), retry: false }
  )));
  const answerCrash = (a: "send" | "dont-send" | "always-send") => {
    setCrash(false);
    void answerCrashReport(a);
  };

  /** The first run stays on the tour while `onboarded` saves, so a failed save shows its banner
   * there and the tour isn't remounted at step 1. A second failure closes it, banner kept. */
  const closeTour = async () => {
    const result = await finishTour(latest.current?.onboarded ? null : () => {
      setTouring(true);
      update({ onboarded: true });
      return flush();
    }, () => {
      setTouring(false);
      if (!latest.current?.onboarded) setTourDropped(true);
    }, tourSaveFailures.current, () => {
      const { onboarded: _unsaved, ...rest } = dirty.current;
      dirty.current = rest;
      if (latest.current?.onboarded) show({ ...latest.current, onboarded: false });
    });
    if (!result.saved) tourSaveFailures.current += 1;
    return result;
  };

  if (!settings) return null;
  const s = settings;
  const errorBanners = (
    <>
      {fileError && <p className="banner" role="alert">{t("settings.fileError", { message: fileError })}</p>}
      {saveError && <p className="banner" role="alert">{t("settings.saveError", { message: saveError })}</p>}
    </>
  );
  if ((!s.onboarded && !tourDropped) || touring) {
    return (
      <div className="shell single">
        <main>
          {errorBanners}
          <Tour settings={s} info={info} update={update} onClose={closeTour} />
        </main>
      </div>
    );
  }
  const systemName = look.platform === "macos" ? "macOS" : look.platform === "linux" ? "System" : "Windows";
  const capsule = s.pillStyle === "capsule" || s.pillStyle === "underline-capsule";
  const u = updateState;
  const retryInstall = u.state === "error" && u.phase === "install" && u.retry;
  const pending = (u.state === "ready" || u.state === "available") && laterFor !== u.version ? u : null;
  const source = info?.installSource ?? "installer";
  const selfUpdates = source === "installer";
  const mainMode = MAIN_MODES.find((m) => m.value === s.mode);
  const singleEngine = s.mode === "system-only" || s.mode === "bundled-only";

  const power = powerState({ enabled: s.enabled, paused: controls.paused, interference });
  const changeAutocorrect = (enabled: boolean) => {
    if (enabled && controls.paused) void resumeAutocorrect();
    else update({ enabled });
  };

  return (
    <div className="shell">
      <nav className="nav" aria-label={t("nav.label")}>
        <div className="brand"><Logo />unflub</div>
        {PAGES.map((p) => (
          <button key={p.id} aria-current={page === p.id ? "page" : undefined} onClick={() => setPage(p.id)}>
            <NavIcon name={p.id} />
            {t(p.label)}
            {p.id === "about" && pending && <><span className="badge" aria-hidden="true" /><span className="sr-only">{t("nav.about.update")}</span></>}
          </button>
        ))}
        <div className="spacer" />
        <PowerSwitch state={power} onChange={changeAutocorrect} />
      </nav>

      <main>
        {errorBanners}
        <Banners crash={crash} onCrash={answerCrash} interference={interference} update={u} autoUpdate={s.autoUpdate}
          onInstall={install} onDetails={() => setPage("about")} />

        {page === "general" && (
          <>
            <h1>{t("general.title")}</h1>
            <p className="lead">{t("general.lead")}</p>
            <div className="card">
              <Row label={t("general.autocorrect")} hintId={autocorrectHint} hint={t(controls.paused ? "general.autocorrect.paused"
                : power === "self-paused" ? "general.autocorrect.selfPaused" : "general.autocorrect.hint")}>
                <Switch label={t("general.autocorrect")} checked={switchedOn(power)} onChange={changeAutocorrect} describedBy={autocorrectHint} />
              </Row>
              {look.platform === "windows" && (
                <ShortcutSetting key={s.pauseShortcut} binding={s.pauseShortcut}
                  unavailable={controls.shortcutUnavailable} onPreviewSave={fromApp} />
              )}
              <Row label={t("general.login")} hint={info && !info.loginAllowed ? t("general.login.unavailable") : t("general.login.hint")}>
                <Switch label={t("general.login")} disabled={info ? !info.loginAllowed : false}
                  checked={s.startAtLogin && (info?.loginAllowed ?? true)} onChange={(v) => update({ startAtLogin: v })} />
              </Row>
            </div>
          </>
        )}

        {page === "correction" && (
          <>
            <h1>{t("correction.title")}</h1>
            <p className="lead">{t("correction.lead")}</p>
            <div className="card">
              <Row stack label={t("correction.engine")} hint={mainMode ? undefined : t("correction.engine.custom")}>
                <Segmented label={t("correction.engine")} value={s.mode} onChange={(v) => update({ mode: v })}
                  options={MAIN_MODES.map((m) => ({ value: m.value, label: t(m.label), title: t(m.tip, { system: systemName }) }))} />
              </Row>
              <Row label={t("correction.confidence")} hint={t("correction.confidence.hint")}>
                <Slider label={t("correction.confidence")} min={0} max={1} step={0.05} value={s.confidence}
                  onChange={(v) => update({ confidence: v }, true)} onCommit={flush}
                  format={(v) => (v < 0.35 ? t("correction.confidence.eager") : v > 0.75 ? t("correction.confidence.cautious") : t("correction.confidence.moderate"))} />
              </Row>
              <Row label={t("correction.minLen")} hint={t("correction.minLen.hint")}>
                <Slider label={t("correction.minLen.label")} min={1} max={6} step={1} value={s.minWordLen}
                  onChange={(v) => update({ minWordLen: v }, true)} onCommit={flush} format={(v) => t(v === 1 ? "correction.minLen.one" : "correction.minLen.many", { n: v })} />
              </Row>
              <Row label={t("correction.code")} hint={t("correction.code.hint")}>
                <Switch label={t("correction.code")} checked={s.skipCode} onChange={(v) => update({ skipCode: v })} />
              </Row>
              <Row stack label={t("correction.undo")} hint={t("correction.undo.hint")}>
                <Segmented<UndoMode> label={t("correction.undo")} value={s.undoMode} onChange={(v) => update({ undoMode: v })}
                  options={[
                    { value: "twice", label: t("correction.undo.twice"), title: t("correction.undo.twice.tip") },
                    { value: "once", label: t("correction.undo.once"), title: t("correction.undo.once.tip") },
                    { value: "off", label: t("correction.undo.off"), title: t("correction.undo.off.tip") },
                  ]} />
              </Row>
              <Row stack label={t("correction.learn")} hint={t("correction.learn.hint")}>
                <Segmented label={t("correction.learn")} value={String(s.learnAfterUndos)}
                  onChange={(v) => update({ learnAfterUndos: Number(v) })}
                  options={[
                    { value: "0", label: t("correction.learn.never") },
                    ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: t(n === 1 ? "correction.learn.one" : "correction.learn.many", { n }) })),
                  ]} />
              </Row>
            </div>
            <Advanced initiallyOpen={singleEngine}>
              <Row stack label={t("correction.single")} hint={t("correction.single.hint")}>
                <Segmented<EngineMode | "off"> label={t("correction.single")} value={singleEngine ? s.mode : "off"}
                  onChange={(v) => update({ mode: v === "off" ? "both" : v })} options={[
                    { value: "off", label: t("correction.single.off"), title: t("correction.single.off.tip") },
                    { value: "system-only", label: t("correction.single.system", { system: systemName }), title: t("correction.single.system.tip", { system: systemName }) },
                    { value: "bundled-only", label: t("correction.single.bundled"), title: t("correction.single.bundled.tip") },
                  ]} />
              </Row>
            </Advanced>
          </>
        )}

        {page === "appearance" && (
          <>
            <h1>{t("appearance.title")}</h1>
            <p className="lead">{t("appearance.lead")}</p>
            <div className="section-title">{t("appearance.theme")}</div>
            <div className="themes">
              {THEMES.map((th) => (
                <button key={th.id} className="theme-card" aria-pressed={s.theme === th.id} onClick={() => update({ theme: th.id })}>
                  <div className="swatch" style={{ background: th.bg }}>
                    {(th.id === "system" ? [look.accent ?? "#005fb8", "#1b1b1b", "#ffffff"] : th.swatch).map((c) => <i key={c} style={{ background: c }} />)}
                  </div>
                  <div className="name">{t(th.name)}<small>{t(th.note)}</small></div>
                </button>
              ))}
            </div>
            <div className="card" style={{ marginTop: 14 }}>
              <Row label={t("appearance.mode")}>
                <Segmented label={t("appearance.mode")} value={s.appearance} onChange={(v) => update({ appearance: v })} options={[
                  { value: "auto", label: t("appearance.mode.auto") }, { value: "light", label: t("appearance.mode.light") }, { value: "dark", label: t("appearance.mode.dark") },
                ]} />
              </Row>
            </div>

            <div className="section-title">{t("appearance.afterFix")}</div>
            <div className="card">
              <Row stack label={t("appearance.show")} hint={t("appearance.show.hint")}>
                <Segmented label={t("appearance.show.label")} value={s.pillStyle} onChange={(v) => update({ pillStyle: v })} options={[
                  { value: "underline-capsule", label: t("appearance.show.underlineCapsule") },
                  { value: "capsule", label: t("appearance.show.capsule") },
                  { value: "underline", label: t("appearance.show.underline") },
                  { value: "off", label: t("appearance.show.off") },
                ]} />
                <PillPreview style={s.pillStyle} position={s.pillPosition} opacity={s.pillOpacity} durationMs={s.pillDurationMs}
                  undoMode={s.undoMode} />
              </Row>
              {capsule && (
                <>
                  <Row label={t("appearance.position")}>
                    <Segmented label={t("appearance.position")} value={s.pillPosition} onChange={(v) => update({ pillPosition: v })} options={[
                      { value: "above", label: t("appearance.position.above") }, { value: "below", label: t("appearance.position.below") },
                    ]} />
                  </Row>
                  <Row label={t("appearance.opacity")}>
                    <Slider label={t("appearance.opacity")} min={0.3} max={1} step={0.02} value={s.pillOpacity}
                      onChange={(v) => update({ pillOpacity: v }, true)} onCommit={flush} format={(v) => `${Math.round(v * 100)}%`} />
                  </Row>
                </>
              )}
              <Row label={t("appearance.duration")} hint={t("appearance.duration.hint")}>
                <Slider label={t("appearance.duration")} min={300} max={5000} step={100} value={s.pillDurationMs}
                  onChange={(v) => update({ pillDurationMs: v }, true)} onCommit={flush} format={(v) => t("appearance.duration.value", { s: (v / 1000).toFixed(1) })} />
              </Row>
              <Row label={t("appearance.announce")} hint={t("appearance.announce.hint")}>
                <Switch label={t("appearance.announce")} checked={s.announceFixes} onChange={(v) => update({ announceFixes: v })} />
              </Row>
            </div>
          </>
        )}

        {page === "apps" && (
          <>
            <h1>{t("apps.title")}</h1>
            <p className="lead">{t("apps.lead")}</p>
            <div className="card">
              <Row stack label={t("apps.never")} hint={t("apps.never.hint")}>
                <ChipList items={s.excludedApps} onChange={(v) => update({ excludedApps: v })}
                  placeholder={t("apps.placeholder")} inputLabel={t("apps.add")} empty={t("apps.empty")} maxLength={LIMITS.app} normalise={(v) => v.trim().toLowerCase()}
                  validate={(v) => !/^[^<>:"/\\|?*]+\.exe$/.test(v) ? t("apps.invalid") : undefined} />
              </Row>
            </div>
          </>
        )}

        {page === "dictionary" && <DictionaryPage settings={s} update={update} flush={flush} onImported={fromApp} />}

        {page === "stats" && <StatsPage settings={s} update={update} />}

        {page === "privacy" && <PrivacyPage settings={s} info={info} update={update} />}

        {page === "about" && (
          <>
            <h1>{t("about.title")}</h1>
            <div className="card">
              <Row label={<span className="about"><AppIcon className="logo" /><span>unflub {version}<br /><small className="muted">{t("about.tagline")}</small></span></span>}>
                <span />
              </Row>
              {message && (
                <Row label={message.text} hint={message.url && isExternalUrl(message.url)
                  ? <ExternalLink href={message.url}>{t("about.message.more")}</ExternalLink> : undefined}>
                  <button className="btn ghost" onClick={() => { setMessage(null); void dismissMessage(message.id); }}>{t("about.message.dismiss")}</button>
                </Row>
              )}
              {u.state === "updated" && (
                <Row label={<span role="status">{t("about.updated", { version: u.version })}</span>}><span /></Row>
              )}
              {pending && (
                <div className="row update-row">
                  <div className="label">
                    <span>
                      {t(pending.state === "ready" ? "about.ready" : "about.available", { version: pending.version })}
                      {pending.critical && <em className="tag">{t("about.critical")}</em>}
                    </span>
                    <small>{
                      !selfUpdates ? t(source === "scoop" ? "about.via.scoop" : source === "winget" ? "about.via.winget" : source === "chocolatey" ? "about.via.chocolatey" : source === "store" ? "about.via.store" : "about.via.portable")
                      : t(pending.state === "ready" ? "about.ready.hint" : "about.available.hint")
                    }</small>
                    {pending.notes && <ReleaseNotes notes={pending.notes} />}
                  </div>
                  <div className="actions">
                    {selfUpdates ? (
                      <>
                        <button className="btn" onClick={install}>{t(pending.state === "ready" ? "about.restart" : "about.downloadRestart")}</button>
                        <button className="btn ghost" onClick={() => { setLaterFor(pending.version); reportUsage("update_dismissed"); }}>{t("about.later")}</button>
                      </>
                    ) : source === "portable" ? (
                      <ExternalLink className="btn" href={`${LINKS.site}download/`}>{t("about.via.download")}</ExternalLink>
                    ) : null}
                  </div>
                </div>
              )}
              {(u.state === "downloading" || u.state === "installing") && (
                <Row label={u.state === "downloading" ? t("about.downloading", { version: u.version }) : t("about.installing")}>
                  <span className="spinner" aria-hidden="true" />
                </Row>
              )}
              {!pending && u.state !== "downloading" && u.state !== "installing" && (
                <Row label={t(retryInstall ? "about.install" : "about.check")} hint={<span role="status">{updateHint(u, s.autoUpdate, info)}</span>}>
                  <button className="btn ghost" disabled={u.state === "checking" || info?.managed.disableUpdates}
                    onClick={retryInstall ? install : () => void checkForUpdates().then(setUpdateState)}>
                    {t(retryInstall ? "about.install.retry" : "about.check.button")}
                  </button>
                </Row>
              )}
              <Row label={t("about.tour")} hint={t("about.tour.hint")}>
                <button className="btn ghost" onClick={() => setTouring(true)}>{t("about.tour.button")}</button>
              </Row>
              <Row label={t("about.support")} hint={t("about.support.hint")}>
                <ExternalLink className="btn" href={LINKS.sponsor}>{t("about.support.button")}</ExternalLink>
              </Row>
              <Row label={t("about.star")} hint={t("about.star.hint")}>
                <ExternalLink className="btn ghost" href={LINKS.repo}>{t("about.star.button")}</ExternalLink>
              </Row>
              <Row label={t("about.reset")} hint={t("about.reset.hint")}>
                <button className="btn ghost clear" onBlur={() => setConfirmReset(false)} onClick={() => {
                  if (!confirmReset) return setConfirmReset(true);
                  setConfirmReset(false);
                  // A change still waiting would land after the reset.
                  window.clearTimeout(saveTimer.current);
                  unsaved.current = null;
                  dirty.current = {};
                  removedWords.current.clear();
                  setSaveError(null);
                  resetSettings().then(show, (reason) => setSaveError(t(settingsErrorKey(reason))));
                }}>{confirmReset ? t("about.reset.confirm") : t("about.reset.button")}</button>
                <span className="sr-only" role="status">{confirmReset ? t("about.reset.status") : ""}</span>
              </Row>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
