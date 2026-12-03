/** Failed saves after which the first-run tour closes anyway, for this session (#220). */
const TRIES = 2;

/**
 * Ends the tour. On the first run `saveOnboarded` saves that it was seen; if that fails the tour
 * stays open on its last step, with the save error showing, instead of closing and being started
 * over at step 1 when the window reloads the unsaved settings (#220). A second failure closes it
 * anyway so the user isn't stuck; it shows again next launch. `null`: a replay, nothing to save.
 * `failedBefore`: failed saves so far this session. `revert` takes back the optimistic
 * `onboarded: true` after a failed save, so when the window couldn't reload the settings either
 * the next click isn't taken for a replay and counted as finished.
 */
export async function finishTour(
  saveOnboarded: (() => Promise<boolean>) | null,
  close: () => void,
  failedBefore: number,
  revert: () => void = () => {},
): Promise<{ closed: boolean; saved: boolean }> {
  const saved = !saveOnboarded || await saveOnboarded();
  if (!saved) revert();
  if (!saved && failedBefore + 1 < TRIES) return { closed: false, saved };
  close();
  return { closed: true, saved };
}
