import { type EffectDraft, setTimer } from '@keelwerk/core';

const slotMs = 10_000;
const soonestMs = 1_000;
/** The longest a stale day waits for its refresh, counted from the mark of the first upload not yet counted. */
const mostWaitMs = 60_000;

/**
 * The timer that refreshes the day statistics of a device (`days:<device>`, one per device:
 * setting it again replaces it). It fires at the end of the ten-second slot that ends at least
 * a second from now, so that all uploads of a slot set the same instant: a phone that uploads
 * every few seconds costs a refresh every ten seconds. An upload in the last second of a slot
 * moves it on by one slot, which a phone that never pauses could repeat for ever; so it never
 * fires later than `mostWaitMs` after `since` (when the oldest live mark was written), nor
 * sooner than a second from now.
 */
export function armDays(
  deviceId: string,
  now: Temporal.Instant,
  since?: Temporal.Instant,
): EffectDraft {
  const slot = (Math.floor((now.epochMilliseconds + soonestMs) / slotMs) + 1) * slotMs;
  const limit =
    since === undefined
      ? slot
      : Math.max(since.epochMilliseconds + mostWaitMs, now.epochMilliseconds + soonestMs);
  return setTimer({
    key: `days:${deviceId}`,
    at: Temporal.Instant.fromEpochMilliseconds(Math.min(slot, limit)),
    invoke: 'tracks.refreshDays',
    input: { deviceId },
  });
}
