import { LIMITS } from "./types.ts";

export const trimWord = (word: string): string => word.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");

/** Matches how the engine keys the personal dictionary and shortcut triggers. */
export const wordKey = (word: string): string => trimWord(word).toLowerCase().replace(/\u2019/g, "'");

export const isDictionaryToken = (value: unknown): value is string => typeof value === "string"
  && value.length > 0 && Array.from(value).length <= LIMITS.word
  && !/[\p{White_Space}\p{Cc}\p{Cs}]/u.test(value);

/** A shortcut is decided when you finish its word, so its last character must be one the engine
 * counts as part of a word (`is_word_char`: a letter, digit, apostrophe, `-` or `_`). One that
 * ends in a symbol (`brb!`, `@@`) can never be typed. */
export const isShortcutTrigger = (value: unknown): value is string => isDictionaryToken(value)
  && /[\p{Alphabetic}\p{N}'’_-]$/u.test(value);
