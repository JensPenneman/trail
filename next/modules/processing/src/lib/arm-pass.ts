import { type EffectDraft, setTimer } from '@keelwerk/core';

const sooner = 3_000;
const soonest = 1_000;
const interval = 30_000;
/** The longest a stale device waits for its pass, counted from its oldest dirty range not yet taken. */
const mostWaitMs = 60_000;

/**
 * The timer that runs the pass of a device (`processing:<device>`, one per device: setting it
 * again replaces it). It fires three seconds from now, but never within half a minute of the start
 * of the device's last pass (`lastPassAt`), so a phone that uploads every few seconds costs a pass
 * every half minute, not one per upload. Each upload moves it on, which a phone that never pauses
 * could repeat for ever; so with `since` (when the oldest dirty range not yet taken was written) it
 * fires no later than `mostWaitMs` after that, nor sooner than half a minute after the last pass or
 * a second from now.
 */
export function armPass(
  deviceId: string,
  now: Temporal.Instant,
  lastPassAt: Temporal.Instant | undefined,
  since?: Temporal.Instant,
): EffectDraft {
  const nowMs = now.epochMilliseconds;
  const allowed = lastPassAt === undefined ? nowMs : lastPassAt.epochMilliseconds + interval;
  const usual = Math.max(allowed, nowMs + sooner);
  const latest =
    since === undefined
      ? usual
      : Math.max(since.epochMilliseconds + mostWaitMs, allowed, nowMs + soonest);
  return setTimer({
    key: `processing:${deviceId}`,
    at: Temporal.Instant.fromEpochMilliseconds(Math.min(usual, latest)),
    invoke: 'processing.pass',
    input: { deviceId },
  });
}
