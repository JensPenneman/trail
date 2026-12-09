/** The freshness thresholds of the dashboard, from the settings (`LIVE_WINDOW_MINUTES`, `STALE_AFTER_HOURS`). */
export interface StatusThresholds {
  readonly liveMinutes: number;
  readonly staleHours: number;
}

/**
 * A device by its last upload: live within `liveMinutes`, idle within `staleHours`, else stale; never
 * without one. The same rule as the dashboard's (packages/contracts/src/deviceStatus.ts); a test holds them equal.
 */
export function statusOf(
  lastSeen: Temporal.Instant | null,
  now: Temporal.Instant,
  thresholds: StatusThresholds,
): 'live' | 'idle' | 'stale' | 'never' {
  if (lastSeen === null) return 'never';
  const age = now.epochMilliseconds - lastSeen.epochMilliseconds;
  if (age <= thresholds.liveMinutes * 60_000) return 'live';
  return age <= thresholds.staleHours * 3_600_000 ? 'idle' : 'stale';
}
