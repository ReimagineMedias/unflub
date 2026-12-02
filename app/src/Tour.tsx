import { useEffect, useRef, useState, type CompositionEvent, type KeyboardEvent } from "react";
import { reportUsage, tourKey, tourReset } from "./api";
import { AppIcon, Disclosure, ExternalLink, Row, Switch, SuccessNote } from "./components";
import { t } from "./i18n";
import { LINKS } from "./links";
import { CompositionGate, dropCommitted, practiceCommit, practiceInput, practiceText } from "./tourInput";
import type { AppInfo, Settings, TourAction } from "./types";

/** `asking`: a first Backspace is held and the pill asks "Undo?" until the next key. */
type Pill = { from: string; to: string; kind: "fixed" | "undone" | "asking" } | null;

/**
 * The practice box. The keyboard hook leaves unflub's own windows alone, so each key goes to a
 * separate engine in Rust (`tour.rs`) and the answer is applied here, pill included. Text that
 * comes without a key (AltGr, voice typing, touch keyboards, an IME) goes the same way (#92).
 */
function PracticeBox({ onAction }: { onAction: (a: TourAction) => void }) {
  const [text, setText] = useState("");
  const [pill, setPill] = useState<Pill>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const needsReset = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const hide = useRef<number | undefined>(undefined);
  // While an IME composes, the box shows what the browser has; `keep` lets one edit through.
  const [gate] = useState(() => new CompositionGate());
  const keep = useRef(false);
  // Compositions committed at the end of the box whose keys the engine hasn't answered yet.
  const committed = useRef<string[]>([]);
  const onBeforeInput = useRef<(e: InputEvent) => void>(() => {});

  useEffect(() => {
    queue.current = queue.current.then(tourReset).catch(() => {
      needsReset.current = true;
    });
    const el = box.current;
    el?.focus();
    // React's onBeforeInput has no inputType, so listen for the browser's own event.
    const listener = (e: InputEvent) => onBeforeInput.current(e);
    el?.addEventListener("beforeinput", listener);
    return () => {
      el?.removeEventListener("beforeinput", listener);
      window.clearTimeout(hide.current);
    };
  }, []);

  // The caret stays at the end: the engine only knows what was typed in order. Moving it would
  // break a composition, so wait for that to end.
  useEffect(() => {
    const el = box.current;
    if (el && !gate.composing) el.selectionStart = el.selectionEnd = el.value.length;
  }, [text]);

  const dropLast = (s: string) => Array.from(s).slice(0, -1).join("");

  const apply = (key: string, a: TourAction) => {
    if (a.kind === "pass") {
      setText((s) => (key === "Backspace" ? dropLast(s) : s + key));
      return;
    }
    window.clearTimeout(hide.current);
    if (a.kind === "release") {
      // The held Backspace goes on: delete one character, and the question is answered.
      setText(dropLast);
      setPill(null);
      return;
    }
    if (a.kind === "hold") {
      // Nothing deleted yet; the pill asks until the next key, as the real one does.
      setPill({ from: a.original, to: a.corrected, kind: "asking" });
      return;
    }
    const { delete: remove, insert, original, corrected } = a;
    setText((s) => Array.from(s).slice(0, Math.max(0, Array.from(s).length - remove)).join("") + insert);
    setPill(a.kind === "replace" ? { from: original, to: corrected, kind: "fixed" } : { from: corrected, to: original, kind: "undone" });
    hide.current = window.setTimeout(() => setPill(null), 1600);
    onAction(a);
  };

  /**
   * Sends keys to the engine in order, then applies every answer at once. Answers wait out a
   * composition and go before any text one committed, which its own keys then type again.
   */
  const send = (keys: { sent: string; key: string | null }[]) => {
    queue.current = queue.current.then(async () => {
      const steps: [string, TourAction][] = [];
      let failed = false;
      if (needsReset.current) {
        try {
          for (const a of await tourKey("Reset")) if (a.kind !== "pass") steps.push(["", a]);
          needsReset.current = false;
        } catch {
          failed = true;
        }
      }
      for (const { sent, key } of keys) {
        let actions: TourAction[] = [{ kind: "pass" }];
        if (!failed) {
          try {
            actions = await tourKey(sent);
          } catch {
            // The failed call may have reached Rust. Reset before trusting another correction.
            needsReset.current = true;
            failed = true;
          }
        }
        // A release comes first even for keys the box doesn't type (arrows).
        for (const a of actions) if (key || a.kind !== "pass") steps.push([key ?? "", a]);
      }
      await gate.pass();
      const cuts = committed.current.splice(0);
      if (cuts.length) setText((s) => dropCommitted(s, cuts));
      for (const [key, a] of steps) apply(key, a);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const input = practiceInput(e.nativeEvent);
    if (!input) return;
    const { sent, key, preventDefault } = input;
    if (preventDefault) e.preventDefault();
    send([{ sent, key }]);
  };

  // Text no keydown took: AltGr characters, voice typing, touch keyboards.
  onBeforeInput.current = (e) => {
    keep.current = false;
    if (gate.composing) return;
    const keys = practiceText(e);
    if (keys === "keep") {
      keep.current = true;
      send([{ sent: "Reset", key: null }]);
    } else if (keys) {
      e.preventDefault();
      send(keys.map((k) => ({ sent: k, key: k })));
    }
  };

  const onCompositionEnd = (e: CompositionEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const commit = practiceCommit(el.value, el.selectionEnd, e.data);
    if (commit === "keep") send([{ sent: "Reset", key: null }]);
    else if (commit) {
      committed.current.push(commit.strip);
      send(commit.keys.map((k) => ({ sent: k, key: k })));
    }
    gate.end();
  };

  return (
    <div className="practice">
      <div className={`pill${pill ? " show" : ""}${pill?.kind === "asking" ? " asking" : ""}`} style={{ left: 14, top: -34 }} aria-hidden="true">
        {pill && (
          <>
            <s>{pill.from}</s>
            <span>→ {pill.to}</span>
            {pill.kind === "fixed" && <kbd>{t("pillPreview.undo")}</kbd>}
            {pill.kind === "asking" && <strong>{t("tour.undo.ask")}</strong>}
          </>
        )}
      </div>
      <p className="sr-only" aria-live="polite">{pill ? t(`tour.pill.${pill.kind}`, { from: pill.from, to: pill.to }) : ""}</p>
      <textarea ref={box} value={text} onKeyDown={onKeyDown} onPaste={(e) => e.preventDefault()}
        onChange={(e) => {
          // Anything else the box didn't predict is put back.
          if (gate.composing || keep.current) setText(e.currentTarget.value);
          keep.current = false;
        }}
        onCompositionStart={() => gate.start()} onCompositionEnd={onCompositionEnd}
        onDrop={(e) => e.preventDefault()} placeholder={t("tour.box.placeholder")} aria-label={t("tour.box")}
        spellCheck={false} autoCorrect="off" autoCapitalize="off" rows={3} />
    </div>
  );
}

const STEPS = 4;

/** First run, and later from the tray or About: try a fix, an undo, see what's skipped, then choose. */
export function Tour({ settings: s, info, update, onClose }: {
  settings: Settings;
  info: AppInfo | null;
  update: (patch: Partial<Settings>) => void;
  /** Saves `onboarded` on the first run; `closed` false when that failed and the tour stays open. */
  onClose: () => Promise<{ closed: boolean; saved: boolean }>;
}) {
  const [step, setStep] = useState(1);
  const [fixed, setFixed] = useState(false);
  const [undone, setUndone] = useState<string | null>(null);
  const managed = info?.managed;
  const learn = s.learnAfterUndos;
  const root = useRef<HTMLDivElement>(null);
  const shownStep = useRef(step);

  // Steps 1 and 2 move focus into their practice box. On the others the button that was pressed is
  // gone or reused, so focus would fall to the page: put it on the new step's title instead.
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    if (step <= 2) return;
    const h1 = root.current?.querySelector<HTMLElement>("h1");
    h1?.setAttribute("tabindex", "-1");
    h1?.focus();
  }, [step]);

  // The practice box starts empty on every step, so its success notes must too.
  const go = (n: number) => {
    setStep(n);
    setFixed(false);
    setUndone(null);
  };

  // The first-run tour reports how it ended; any later one counts as a replay.
  const [skipped, setSkipped] = useState(false);
  const firstRun = useRef(!s.onboarded);
  useEffect(() => {
    if (!firstRun.current) reportUsage("tour_replay");
  }, []);

  // Continue is off while the first run saves, so a second click can't count as another failure.
  const [finishing, setFinishing] = useState(false);
  const done = async () => {
    setFinishing(true);
    const { closed, saved } = await onClose();
    if (!closed) setFinishing(false);
    if (saved && firstRun.current) reportUsage(skipped ? "tour_skipped" : "tour_completed");
  };

  return (
    <div className="tour" ref={root}>
      <div className="tour-head">
        <AppIcon className="tour-logo" />
        <small className="muted" role="status">{t("tour.step", { n: step, total: STEPS })}</small>
        <div className="dots" aria-hidden="true">
          {Array.from({ length: STEPS }, (_, i) => <i key={i} className={i + 1 <= step ? "on" : undefined} />)}
        </div>
      </div>

      {step === 1 && (
        <>
          <h1 className="tour-instruction">{t("tour.try.before")}<strong>{t("tour.try.word")}</strong>{t("tour.try.after")}</h1>
          <p className="lead">{t("tour.try.lead")}</p>
          <PracticeBox onAction={(a) => a.kind === "replace" && a.original.toLowerCase() === "teh" && a.corrected.toLowerCase() === "the" && setFixed(true)} />
          <div className="tour-note-slot">{fixed && <SuccessNote>{t("tour.try.done")}</SuccessNote>}</div>
        </>
      )}

      {step === 2 && (
        <>
          <h1>{t("tour.undo.title")}</h1>
          <p className="lead">{t("tour.undo.lead")}</p>
          <PracticeBox onAction={(a) => a.kind === "undo" && setUndone(a.original)} />
          {undone
            ? <SuccessNote>{learn === 0
              ? t("tour.undo.done.never")
              : t(learn === 1 ? "tour.undo.done.one" : "tour.undo.done.many", { n: learn })}
            </SuccessNote>
            : <p className="tour-note">{t("tour.undo.waiting")}</p>}
        </>
      )}

      {step === 3 && (
        <>
          <h1>{t("tour.skips.title")}</h1>
          <p className="lead">{t("tour.skips.lead")}</p>
        </>
      )}

      {step === 4 && (
        <>
          <h1>{t("tour.data.title")}</h1>
          <p className="lead">{t("tour.data.lead")}</p>
          <Disclosure />
          <div className="card">
            <Row label={t("privacy.crashes")} hint={managed?.disableCrashReports ? t("privacy.managed") : undefined}>
              <Switch label={t("privacy.crashes")} disabled={managed?.disableCrashReports}
                checked={s.sendCrashReports && !managed?.disableCrashReports} onChange={(v) => update({ sendCrashReports: v })} />
            </Row>
            <Row label={t("general.login")} hint={info && !info.loginAllowed ? t("general.login.unavailable") : t("general.login.hint")}>
              <Switch label={t("general.login")} disabled={info ? !info.loginAllowed : false}
                checked={s.startAtLogin && (info?.loginAllowed ?? true)} onChange={(v) => update({ startAtLogin: v })} />
            </Row>
          </div>
          <small className="muted tour-later">{t("tour.data.later")}</small>
        </>
      )}

      <div className="tour-bottom">
        <div className="tour-foot">
          {step > 1 ? <button className="btn ghost" onClick={() => go(step - 1)}>{t("tour.back")}</button> : <span />}
          <div className="actions">
            {step < STEPS && <button className="btn ghost" onClick={() => { setSkipped(true); go(STEPS); }}>{t("tour.skip")}</button>}
            {step < STEPS
              ? <button className="btn" disabled={(step === 1 && !fixed) || (step === 2 && !undone)} onClick={() => go(step + 1)}>{t("tour.next")}</button>
              : <button className="btn" disabled={finishing} onClick={() => void done()}>{t(s.onboarded ? "tour.done" : "tour.continue")}</button>}
          </div>
        </div>
        {step === STEPS && !s.onboarded && (
          <p className="tour-terms">
            {t("tour.terms.before")}<ExternalLink href={LINKS.terms}>{t("tour.terms.link")}</ExternalLink>{t("tour.terms.after")}
            <ExternalLink className="link quiet" href={LINKS.privacy}>{t("tour.terms.collect")}</ExternalLink>
          </p>
        )}
      </div>
    </div>
  );
}
