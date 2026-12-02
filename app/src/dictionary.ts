import { LIMITS } from "./types.ts";

export const trimWord = (word: string): string => word.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");

/** Matches how the engine keys the personal dictionary and shortcut triggers. */
export const wordKey = (word: string): string => trimWord(word).toLowerCase().replace(/\u2019/g, "'");

export const isDictionaryToken = (value: unknown): value is string => typeof value === "string"
  && value.length > 0 && Array.from(value).length <= LIMITS.word
  && !/[\p{White_Space}\p{Cc}\p{Cs}]/u.test(value);

/** `fits` in settings.rs: not blank, at most `max` characters, no control characters but `allow`. */
const fits = (value: unknown, max: number, allow = ""): value is string => typeof value === "string"
  && /[^\p{White_Space}]/u.test(value) && Array.from(value).length <= max
  && !Array.from(value).some((c) => /[\p{Cc}\p{Cs}]/u.test(c) && !allow.includes(c));

/** What a shortcut becomes, as the app accepts it: never blank (#213). New lines and tabs are fine. */
export const isRuleTarget = (value: unknown): value is string => fits(value, LIMITS.replacement, "\n\t");

/** The shortcuts the app saves (`sanitised` in settings.rs); it refuses a change to anything else. */
export const rulesFit = (rules: [string, string][]): boolean => rules.length <= LIMITS.rules
  && rules.every(([from, to]) => fits(from, LIMITS.word) && isRuleTarget(to));
