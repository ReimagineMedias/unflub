/** What the sidebar switch shows: on, paused by the user (switch, tray or shortcut), or paused by
 * unflub itself while another app interferes with keyboard input (the tray looks paused then too). */
export type PowerState = "on" | "paused" | "self-paused";

export function powerState({ enabled, paused, interference }: {
  enabled: boolean;
  paused: boolean;
  interference: boolean;
}): PowerState {
  if (!enabled || paused) return "paused";
  return interference ? "self-paused" : "on";
}

/** Paused by itself is still the user's "on": the switch shows on, and a click turns it off (#207). */
export const switchedOn = (state: PowerState): boolean => state !== "paused";
