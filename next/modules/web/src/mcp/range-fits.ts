import { mcpLimits } from './limits.ts';

const hour = 3_600_000;

/** Whether `[from, to)` is not empty and no longer than the limit: 31 days of 24 hours and one hour more. */
export function rangeFits(from: Temporal.Instant, to: Temporal.Instant): boolean {
  const span = to.epochMilliseconds - from.epochMilliseconds;
  return span > 0 && span <= mcpLimits.maxRangeDays * 24 * hour + hour;
}
