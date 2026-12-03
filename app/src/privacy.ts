/** Privacy page rules. Pure, so `privacy.test.mjs` can run them. */
import type { AppInfo } from "./types.ts";

/** Whether the page may say usage stats are sent: the switch is on and machine policy, once known,
 * doesn't turn them off. Until `info` loads the answer is no, so a managed machine never reads "sends". */
export const sendsUsageStats = (shareUsageStats: boolean, info: AppInfo | null): boolean =>
  info !== null && shareUsageStats && !info.managed.disableUsageStats;
