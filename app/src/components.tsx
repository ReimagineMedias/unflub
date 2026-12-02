import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { openExternal } from "./api";
import { t } from "./i18n";
import { hasShortcut, renameShortcut } from "./dictionary";
import { focusAfterRemoval, segmentTarget } from "./keyboard";
import { barClass } from "./layout";
import type { ExternalUrl } from "./links";
import { switchedOn, type PowerState } from "./powerState";
import { isTypedRuleTarget } from "./dictionary";
import { LIMITS } from "./types";

export function Logo({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M14 18 V36 a10.5 10.5 0 0 0 21 0 V18" fill="none" stroke="currentColor" strokeWidth="7.5" strokeLinecap="round" />
      <rect x="42" y="9" width="4.5" height="46" rx="2.25" fill="var(--accent)" />
    </svg>
  );
}

export function AppIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 1024 1024" aria-hidden="true">
      <rect width="1024" height="1024" rx="232" fill="#2D1916" />
      <path d="M300 330 V560 a150 150 0 0 0 300 0 V330" fill="none" stroke="#F2E6E3" strokeWidth="104" strokeLinecap="round" />
      <rect x="694" y="232" width="60" height="560" rx="30" fill="#B06A5C" />
    </svg>
  );
}

/** Short, plain list of what is shared. Used by the tour; the Privacy page has the full list. */
export function Disclosure() {
  return (
    <div className="disclosure">
      <p>{t("privacy.disclosure.lead")}</p>
      <ul>
        <li>{t("privacy.disclosure.usage")}</li>
        <li>{t("privacy.disclosure.crashes")}</li>
      </ul>
    </div>
  );
}

/** Green check that scales and fades in. */
export function SuccessNote({ children }: { children: ReactNode }) {
  return (
    <p className="tour-note good" role="status">
      <svg className="check" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="12" fill="#2E9E5B" />
        <path d="M7 12.5l3.2 3.2L17 8.8" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span>{children}</span>
    </p>
  );
}

/** `hintId`: the hint's id, for the control's aria-describedby. */
export function Row({ label, hint, hintId, children, stack }: { label: ReactNode; hint?: ReactNode; hintId?: string; children: ReactNode; stack?: boolean }) {
  return (
    <div className={stack ? "row stack" : "row"}>
      <div className="label">
        <span>{label}</span>
        {hint && <small id={hintId}>{hint}</small>}
      </div>
      {children}
    </div>
  );
}

/**
 * A link to one of our sites, opened in the browser through the opener plugin. The app window
 * ignores plain anchors that open a new tab, so this is the only link element (a test enforces it).
 */
export function ExternalLink({ href, children, className = "link" }: { href: ExternalUrl; children: ReactNode; className?: string }) {
  return (
    <button type="button" className={className} title={href} onClick={() => void openExternal(href)}>
      {children}
    </button>
  );
}

/** Fixes per day as a small bar chart. `values` is oldest first. */
export function Sparkline({ values, label }: { values: number[]; label: string }) {
  const w = 300, h = 64, gap = 2;
  const max = Math.max(1, ...values);
  const bar = (w - gap * (values.length - 1)) / values.length;
  return (
    <svg className="sparkline" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} preserveAspectRatio="none">
      {values.map((v, i) => {
        const bh = v === 0 ? 2 : Math.max(3, (v / max) * (h - 4));
        return (
          <rect key={i} x={i * (bar + gap)} y={h - bh} width={bar} height={bh} rx={Math.min(2, bar / 2)}
            className={barClass(v, i, values.length)}>
            <title>{v}</title>
          </rect>
        );
      })}
    </svg>
  );
}

export function Switch({ checked, onChange, label, disabled, describedBy }: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
  describedBy?: string;
}) {
  return (
    <button className="switch" role="switch" aria-checked={checked} aria-label={label} aria-describedby={describedBy} disabled={disabled}
      onClick={() => onChange(!checked)} />
  );
}

/** The sidebar's on/off switch for autocorrect: the unflub mark, a label and a knob. Paused by
 * itself, the switch stays on (it's the user's choice, and a click turns it off); only the label
 * says so. */
export function PowerSwitch({ state, onChange }: { state: PowerState; onChange: (v: boolean) => void }) {
  const checked = switchedOn(state);
  const selfPaused = state === "self-paused";
  return (
    <button className={selfPaused ? "power self-paused" : "power"} role="switch" aria-checked={checked}
      aria-label={t(selfPaused ? "status.selfPaused.label" : "general.autocorrect")} onClick={() => onChange(!checked)}>
      <span className="power-label">{t(selfPaused ? "status.selfPaused" : checked ? "status.on" : "status.paused")}</span>
      <span className="power-knob">
        <svg viewBox="0 0 64 64" aria-hidden="true">
          <path d="M14 18 V36 a10.5 10.5 0 0 0 21 0 V18" fill="none" stroke="currentColor" strokeWidth="7.5" strokeLinecap="round" />
          <rect className="caret" x="42" y="9" width="4.5" height="46" rx="2.25" />
        </svg>
      </span>
    </button>
  );
}

/**
 * `title` on an option is its tooltip: the technical detail behind a plain label. The focused
 * option's title (the selected one's when none has focus) is also shown under the group, and the
 * focused one is set as its description, so keyboard, touch and screen reader users get it too.
 * Every title shares one grid cell, so the group always reserves the tallest one's height and
 * nothing below moves while tabbing.
 */
export function Segmented<T extends string>({ value, options, onChange, label, disabled }: {
  value: T;
  options: { value: T; label: string; title?: string }[];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  const tipId = useId();
  const [focused, setFocused] = useState<T | null>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const tips = options.filter((o) => o.title);
  // A radio group: one Tab stop (the chosen option), arrow keys move and choose.
  const tabStop = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className="seg-group" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(null); }}>
      <div className="seg" role="radiogroup" aria-label={label}>
        {options.map((o, i) => (
          <button key={o.value} ref={(el) => { buttons.current[i] = el; }} role="radio" title={o.title} disabled={disabled}
            aria-checked={o.value === value} tabIndex={i === tabStop ? 0 : -1}
            aria-describedby={o.title && o.value === focused ? `${tipId}-${o.value}` : undefined}
            onFocus={() => setFocused(o.value)} onClick={() => onChange(o.value)}
            onKeyDown={(e) => {
              const next = segmentTarget(e.key, i, options.length);
              if (next === null || e.altKey || e.ctrlKey || e.metaKey) return;
              e.preventDefault();
              buttons.current[next]?.focus();
              if (options[next].value !== value) onChange(options[next].value);
            }}>
            {o.label}
          </button>
        ))}
      </div>
      {tips.length > 0 && (
        <div className="seg-tips">
          {tips.map((o) => (
            <small key={o.value} id={`${tipId}-${o.value}`} className={o.value === (focused ?? value) ? "on" : undefined}>{o.title}</small>
          ))}
        </div>
      )}
    </div>
  );
}

/** `onCommit`: the user let go (pointer up, key up, focus left), so a debounced save can go now. */
export function Slider({ value, min, max, step, onChange, onCommit, format, label }: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  onCommit?: () => void;
  format: (v: number) => string;
  label: string;
}) {
  const id = useId();
  return (
    <div className="slider">
      <input id={id} type="range" aria-label={label} aria-valuetext={format(value)} min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))} onPointerUp={onCommit} onKeyUp={onCommit} onBlur={onCommit} />
      <output htmlFor={id}>{format(value)}</output>
    </div>
  );
}

/**
 * Keeps keyboard focus in a list when an item's remove button unmounts: `refocus(index, remaining)`
 * before the change moves focus, after the next render, to the button that took its place (or the new
 * last one), or to `fallback` (the add field) when the list is empty.
 */
function useRemovalFocus(buttons: () => NodeListOf<HTMLButtonElement> | undefined, fallback: { current: HTMLInputElement | null }) {
  const pending = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (pending.current === undefined) return;
    const target = pending.current;
    pending.current = undefined;
    const next = target === null ? undefined : buttons()?.[target];
    (next ?? fallback.current)?.focus();
  });
  return (index: number, remaining: number) => {
    pending.current = focusAfterRemoval(index, remaining);
  };
}

const X = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
    <path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

export function ChipList({ items, onChange, placeholder, inputLabel, empty, maxLength, normalise = (s) => s.trim(), single, validate, visibleItems = items, describe }: {
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
  /** The add field's name: a placeholder alone is gone once you type. */
  inputLabel: string;
  empty: string;
  maxLength: number;
  normalise?: (s: string) => string;
  /** Entries are one word: a space blocks adding, with this hint. */
  single?: string;
  validate?: (value: string) => string | undefined;
  visibleItems?: string[];
  describe?: (item: string) => string;
}) {
  const [draft, setDraft] = useState("");
  const hintId = useId();
  const chips = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const refocus = useRemovalFocus(() => chips.current?.querySelectorAll<HTMLButtonElement>(".chip button"), field);
  const value = normalise(draft);
  const warning = single && /\s/.test(draft.trim()) ? single : value ? validate?.(value) : undefined;
  const add = () => {
    if (!value || warning) return;
    if (!items.some((x) => x.toLowerCase() === value.toLowerCase())) onChange([...items, value]);
    setDraft("");
  };
  return (
    <>
      {visibleItems.length ? (
        <div className="chips" ref={chips}>
          {visibleItems.map((it, i) => {
            const description = describe?.(it);
            return (
              <span className="chip" key={it} title={description ? it + " · " + description : it}>
                <span>{it}</span>
                {description && <small>{description}</small>}
                <button aria-label={t("common.remove", { item: it })} onClick={() => {
                  refocus(i, visibleItems.length - 1);
                  onChange(items.filter((x) => x !== it));
                }}>
                  <X />
                </button>
              </span>
            );
          })}
        </div>
      ) : (
        <div className="empty">{empty}</div>
      )}
      <form className="add" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input ref={field} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder} aria-label={inputLabel} maxLength={maxLength} spellCheck={false}
          aria-invalid={warning ? true : undefined} aria-describedby={warning ? hintId : undefined} />
        <button className="btn" type="submit" disabled={!value || Boolean(warning)}>{t("common.add")}</button>
      </form>
      <div id={hintId} aria-live="polite">
        {warning && <small className="muted chip-hint">{warning}</small>}
      </div>
    </>
  );
}

function RuleTrigger({ value, onRename }: { value: string; onRename: (typed: string) => void }) {
  const [draft, setDraft] = useState<{ from: string; typed: string } | null>(null);
  return (
    <input value={draft?.from === value ? draft.typed : value} aria-label={t("dictionary.shortcuts.typed")} maxLength={LIMITS.word} spellCheck={false}
      onChange={(e) => setDraft({ from: value, typed: e.currentTarget.value })}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
      }}
      onBlur={(e) => {
        setDraft(null);
        const typed = e.currentTarget.value.trim();
        if (typed && typed !== value) onRename(typed);
      }} />
  );
}

/** What a shortcut becomes, saved as you type but never blank: a cleared field keeps the saved text
 * until you type more, and gets it back if you leave it blank (#213). */
function RuleTarget({ value, onType, onCommit }: { value: string; onType: (typed: string) => void; onCommit?: () => void }) {
  const [draft, setDraft] = useState<{ from: string; typed: string } | null>(null);
  return (
    <input value={draft?.from === value ? draft.typed : value} aria-label={t("dictionary.shortcuts.becomes")} maxLength={LIMITS.replacement} spellCheck={false}
      onChange={(e) => {
        const typed = e.currentTarget.value;
        setDraft({ from: value, typed });
        if (isTypedRuleTarget(typed)) onType(typed);
      }}
      onBlur={() => {
        setDraft(null);
        onCommit?.();
      }} />
  );
}

/** `onChange`'s `typing` is true while a shortcut is being edited in place; `onCommit` runs when
 * that field loses focus. */
export function RuleList({ rules, onChange, onCommit }: {
  rules: [string, string][];
  onChange: (r: [string, string][], typing?: boolean) => void;
  onCommit?: () => void;
}) {
  const [from, setFrom] = useState("");
  const [target, setTarget] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const refocus = useRemovalFocus(() => list.current?.querySelectorAll<HTMLButtonElement>("div.rule > .icon-btn"), field);
  const hintId = useId();
  // Adding never replaces a shortcut: the existing one is edited in the list instead.
  const duplicate = hasShortcut(rules, from.trim());
  const add = () => {
    const f = from.trim(), to = target.trim();
    if (!f || !to || duplicate) return;
    onChange([...rules, [f, to]]);
    setFrom("");
    setTarget("");
  };
  return (
    <div className="rules" ref={list}>
      {rules.length === 0 && <div className="empty">{t("dictionary.shortcuts.empty")}</div>}
      {rules.map(([f, to], i) => (
        <div className="rule" key={i}>
          <RuleTrigger value={f} onRename={(typed) => {
            const renamed = renameShortcut(rules, i, typed);
            if (renamed) onChange(renamed);
          }} />
          <span className="arrow">→</span>
          <RuleTarget value={to} onCommit={onCommit} onType={(typed) => onChange(rules.map((r, j) => (j === i ? [r[0], typed] : r)), true)} />
          <button className="icon-btn" aria-label={t("common.remove", { item: f })} onClick={() => {
            refocus(i, rules.length - 1);
            onChange(rules.filter((_, j) => j !== i));
          }}>
            <X />
          </button>
        </div>
      ))}
      <form className="rule" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input ref={field} value={from} onChange={(e) => setFrom(e.target.value)} placeholder={t("dictionary.shortcuts.fromPlaceholder")} aria-label={t("dictionary.shortcuts.newTyped")} maxLength={LIMITS.word} spellCheck={false}
          aria-invalid={duplicate ? true : undefined} aria-describedby={duplicate ? hintId : undefined} />
        <span className="arrow">→</span>
        <input value={target} onChange={(e) => setTarget(e.target.value)} placeholder={t("dictionary.shortcuts.toPlaceholder")} aria-label={t("dictionary.shortcuts.newBecomes")} maxLength={LIMITS.replacement} spellCheck={false} />
        <button className="btn" type="submit" aria-label={t("dictionary.shortcuts.add")} disabled={duplicate || !from.trim() || !target.trim()}>{t("common.add")}</button>
      </form>
      <div id={hintId} aria-live="polite">
        {duplicate && <small className="muted chip-hint">{t("dictionary.shortcuts.duplicate")}</small>}
      </div>
    </div>
  );
}

const paths: Record<string, string> = {
  general: "M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  correction: "M2 11c1.2-2 2.4-2 3.6 0s2.4 2 3.6 0M10.5 11H14M11 3v6",
  appearance: "M8 1.8a6.2 6.2 0 1 0 0 12.4c.9 0 1.3-.6 1.3-1.3 0-.8-.6-1-.6-1.8 0-.7.6-1.3 1.3-1.3h1.5A2.8 2.8 0 0 0 14.2 7 6.2 5.6 0 0 0 8 1.8zM4.8 7.2h.01M6.4 4.6h.01M9.6 4.6h.01",
  apps: "M2.5 2.5h4v4h-4zM9.5 2.5h4v4h-4zM2.5 9.5h4v4h-4zM9.5 9.5h4v4h-4z",
  dictionary: "M3 2.5h7.5a2 2 0 0 1 2 2v9H5a2 2 0 0 1-2-2zM3 11.5a2 2 0 0 1 2-2h7.5M6 5.5h4",
  stats: "M2.5 13.5h11M4 11V8M7 11V4.5M10 11V6.5M13 11V3",
  privacy: "M8 1.8l5 2v3.6c0 3.2-2.1 5.6-5 6.8-2.9-1.2-5-3.6-5-6.8V3.8zM5.8 8.2l1.6 1.6 3-3.2",
  about: "M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM8 7.3v3.9M8 5h.01",
};

export function NavIcon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d={paths[name]} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
