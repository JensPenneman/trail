import { localTime } from './local-time.ts';

/** The battery of a device's cache in the contract's shape: the level in percent, the state, the reading's time. */
export function batteryOf(
  battery: { level: number | null; state: string | null; recordedAt: string } | null,
  zone: string,
) {
  if (battery === null) return null;
  const { level, state, recordedAt } = battery;
  return {
    levelPercent: level === null ? null : Math.min(100, Math.max(0, Math.round(level * 100))),
    state:
      state === 'unknown' || state === 'charging' || state === 'full' || state === 'unplugged'
        ? state
        : null,
    recordedAt: localTime(Temporal.Instant.from(recordedAt), zone),
  };
}
