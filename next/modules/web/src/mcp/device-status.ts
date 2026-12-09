const liveMs = 10 * 60_000;
const idleMs = 6 * 3_600_000;

/** A device by its last upload: live in the last ten minutes, idle within six hours, else stale; never without one. */
export function statusOf(
  lastSeen: Temporal.Instant | null,
  now: Temporal.Instant,
): 'live' | 'idle' | 'stale' | 'never' {
  if (lastSeen === null) return 'never';
  const age = now.epochMilliseconds - lastSeen.epochMilliseconds;
  if (age <= liveMs) return 'live';
  return age <= idleMs ? 'idle' : 'stale';
}
