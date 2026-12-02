/**
 * Ends the tour. On the first run `saveOnboarded` saves that it was seen; if that fails the tour
 * stays open on its last step, with the save error showing, instead of closing and being started
 * over at step 1 when the window reloads the unsaved settings (#220). `null`: a replay, nothing
 * to save.
 */
export async function finishTour(saveOnboarded: (() => Promise<boolean>) | null, close: () => void): Promise<boolean> {
  if (saveOnboarded && !(await saveOnboarded())) return false;
  close();
  return true;
}
