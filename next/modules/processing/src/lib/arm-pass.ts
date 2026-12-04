import { type EffectDraft, setTimer } from '@keelwerk/core';

const sooner = 3_000;
const interval = 30_000;

/**
 * The timer that runs the pass of a device (`processing:<device>`, one per device: setting it
 * again replaces it). It fires three seconds from now, but never within half a minute of the start
 * of the device's last pass (`lastPassAt`), so a phone that uploads every few seconds costs a pass
 * every half minute, not one per upload.
 */
export function armPass(
  deviceId: string,
  now: Temporal.Instant,
  lastPassAt: Temporal.Instant | undefined,
): EffectDraft {
  const soonest = now.add({ milliseconds: sooner });
  const allowed = lastPassAt?.add({ milliseconds: interval });
  return setTimer({
    key: `processing:${deviceId}`,
    at: allowed !== undefined && Temporal.Instant.compare(allowed, soonest) > 0 ? allowed : soonest,
    invoke: 'processing.pass',
    input: { deviceId },
  });
}
