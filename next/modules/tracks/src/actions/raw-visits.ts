import { defineQuery, errors, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { tracksBase } from '../base.ts';
import { eventsInRange } from '../lib/events-in-range.ts';
import { mostEventMilliseconds } from '../lib/most-event-milliseconds.ts';
import { numberOrNull } from '../lib/number-or-null.ts';
import { ownDeviceId } from '../lib/own-device-id.ts';

const timeOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/**
 * The visits of one of the signed-in person's devices that touch `[from, to)` (recorded, arrived or
 * departed inside it, or spanning it), with the report of arrival and the report of departure of a
 * visit merged into the one that knows the departure, in order of arrival. `visits` is JSON text of
 * the contract's visits without the device.
 */
export const rawVisits = defineQuery(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    from: field.instant(),
    to: field.instant(),
  }),
  output: shape({ visits: field.text() }),
  principal: 'user',
  *read(input, ctx) {
    const [from, to] = [input.from.epochMilliseconds, input.to.epochMilliseconds];
    if (to <= from || to - from > mostEventMilliseconds) {
      throw errors.validation('The range is empty or longer than 400 days.');
    }
    const deviceId = yield* ownDeviceId(
      ctx,
      ctx.principal.subject,
      input.deviceId as Id<'devices.device'>,
    );
    const inside = (at: number) => at >= from && at < to;
    const merged = new Map<string, Record<string, unknown>>();
    for (const visit of yield* eventsInRange(ctx, deviceId, input, 'visits')) {
      const recordedAt = String(visit.recordedAt);
      const [arrivedAt, departedAt] = [timeOrNull(visit.arrivedAt), timeOrNull(visit.departedAt)];
      const [arrived, departed] = [
        arrivedAt === null ? Number.NaN : Date.parse(arrivedAt),
        departedAt === null ? Number.NaN : Date.parse(departedAt),
      ];
      if (
        !(
          inside(Date.parse(recordedAt)) ||
          inside(arrived) ||
          inside(departed) ||
          (arrived < from && departed >= to)
        )
      ) {
        continue;
      }
      const row = {
        recordedAt,
        arrivedAt,
        departedAt,
        lat: visit.lat,
        lon: visit.lon,
        accuracy: numberOrNull(visit.horizontalAccuracy),
      };
      const key = arrivedAt ?? recordedAt;
      const kept = merged.get(key);
      // The report that knows the departure wins, then the later departure, then the later report.
      const better =
        kept === undefined ||
        (departedAt ?? '') > String(kept.departedAt ?? '') ||
        (departedAt === kept.departedAt && recordedAt > String(kept.recordedAt));
      if (better) merged.set(key, row);
    }
    const visits = [...merged]
      .sort(([a], [b]) => Number(a > b) - Number(a < b))
      .map(([, row]) => row);
    return { visits: JSON.stringify(visits) };
  },
});
