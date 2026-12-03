import { LIMITS } from "./types.ts";

export const trimWord = (word: string): string => word.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");

/** Matches how the engine keys the personal dictionary and shortcut triggers. */
export const wordKey = (word: string): string => trimWord(word).toLowerCase().replace(/\u2019/g, "'");

/** Whether a shortcut with this trigger already exists (keyed like the engine: case and apostrophes). */
export const hasShortcut = (rules: readonly (readonly [string, string])[], trigger: string): boolean =>
  rules.some(([existing]) => wordKey(existing) === wordKey(trigger));

/** The list with shortcut `index` renamed to `trigger`, or `null` when another shortcut already has
 * that trigger (keyed like `hasShortcut`, so `can’t` clashes with `can't`). */
export const renameShortcut = (rules: readonly [string, string][], index: number, trigger: string): [string, string][] | null =>
  hasShortcut(rules.filter((_, j) => j !== index), trigger) ? null
    : rules.map((rule, j): [string, string] => (j === index ? [trigger, rule[1]] : rule));

export const isDictionaryToken = (value: unknown): value is string => typeof value === "string"
  && value.length > 0 && Array.from(value).length <= LIMITS.word
  && !/[\p{White_Space}\p{Cc}\p{Cs}]/u.test(value);

/** `fits` in settings.rs: 1 to `max` characters, no control characters but `allow`. Whitespace
 * alone fits. */
const fits = (value: unknown, max: number, allow = ""): value is string => typeof value === "string"
  && value.length > 0 && Array.from(value).length <= max
  && !Array.from(value).some((c) => /[\p{Cc}\p{Cs}]/u.test(c) && !allow.includes(c));

/** What a shortcut becomes, as the app accepts it: never empty (#213), but a new line or a
 * no-break space alone is fine. */
export const isRuleTarget = (value: unknown): value is string => fits(value, LIMITS.replacement, "\n\t");

/** Typed into a shortcut's "Becomes" field: saved only with something besides whitespace in it, so
 * clearing the field to retype doesn't save a blank (#213). */
export const isTypedRuleTarget = (typed: string): boolean => isRuleTarget(typed) && trimWord(typed) !== "";

/** The shortcuts the app saves (`sanitised` in settings.rs); it refuses a change to anything else. */
export const rulesFit = (rules: [string, string][]): boolean => rules.length <= LIMITS.rules
  && rules.every(([from, to]) => fits(from, LIMITS.word) && isRuleTarget(to));
