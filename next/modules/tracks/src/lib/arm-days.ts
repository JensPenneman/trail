import { type EffectDraft, setTimer } from '@keelwerk/core';

const slotMs = 10_000;
const soonestMs = 1_000;

/**
 * The timer that refreshes the day statistics of a device (`days:<device>`, one per device:
 * setting it again replaces it). It fires at the end of the ten-second slot that ends at least
 * a second from now, so that all uploads of a slot set the same instant: a phone that uploads
 * every few seconds costs a refresh every ten seconds, and only an upload in the last second
 * before it moves it on by one slot.
 */
export function armDays(deviceId: string, now: Temporal.Instant): EffectDraft {
  const at = (Math.floor((now.epochMilliseconds + soonestMs) / slotMs) + 1) * slotMs;
  return setTimer({
    key: `days:${deviceId}`,
    at: Temporal.Instant.fromEpochMilliseconds(at),
    invoke: 'tracks.refreshDays',
    input: { deviceId },
  });
}
