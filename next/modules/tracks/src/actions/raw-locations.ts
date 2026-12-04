import { defineQuery, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { tracksBase } from '../base.ts';
import { contentOf } from '../lib/content-of.ts';
import { hourKeyOf } from '../lib/hour-key-of.ts';
import { isoOf } from '../lib/iso-of.ts';
import { numberOrNull } from '../lib/number-or-null.ts';
import { ownDeviceId } from '../lib/own-device-id.ts';
import { readHours } from '../lib/read-hours.ts';

/** How far back one page looks for a point before it answers that there are no more: a year of hours. */
const scanHours = 366 * 24;

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/**
 * One page of the raw points of one of the signed-in person's devices, newest first: the points
 * recorded before `before` (the newest when it is absent), `limit` of them, and the time of the
 * last one as the cursor when more follow. `items` is JSON text of the contract's rows (`receivedAt`
 * is the time recorded: an hour row keeps no other). A page looks back at most a year from where it
 * starts; a gap longer than that ends the history.
 */
export const rawLocations = defineQuery(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    before: field.instant().optional(),
    limit: field.integer({ min: 1, max: 500 }),
  }),
  output: shape({ items: field.text(), nextCursor: field.string().optional() }),
  principal: 'user',
  *read(input, ctx) {
    const deviceId = yield* ownDeviceId(
      ctx,
      ctx.principal.subject,
      input.deviceId as Id<'devices.device'>,
    );
    // The hour of `before`, or of the next hour (a phone's clock may run a little ahead).
    const start = (input.before ?? ctx.clock.now().add({ hours: 1 }))
      .toZonedDateTimeISO('UTC')
      .round({ smallestUnit: 'hour', roundingMode: 'floor' });
    const keys = Array.from({ length: scanHours }, (_, back) =>
      hourKeyOf(start.subtract({ hours: back })),
    );
    const beforeMs = input.before?.epochMilliseconds ?? Number.POSITIVE_INFINITY;
    const found: Record<string, unknown>[] = [];
    yield* readHours(ctx, deviceId, keys, (row) => {
      const positions = contentOf(row).positions;
      for (let at = positions.length - 1; at >= 0 && found.length <= input.limit; at -= 1) {
        const position = positions[at];
        if (position === undefined) continue;
        const recordedAt = String(position.recordedAt);
        if (Date.parse(recordedAt) >= beforeMs) continue;
        found.push({
          recordedAt: isoOf(Date.parse(recordedAt)),
          receivedAt: isoOf(Date.parse(recordedAt)),
          lat: position.lat,
          lon: position.lon,
          altitude: numberOrNull(position.altitude),
          speed: numberOrNull(position.speed),
          course: numberOrNull(position.course),
          accuracy: numberOrNull(position.horizontalAccuracy),
          verticalAccuracy: numberOrNull(position.verticalAccuracy),
          speedAccuracy: numberOrNull(position.speedAccuracy),
          courseAccuracy: numberOrNull(position.courseAccuracy),
          motion: Array.isArray(position.motion) ? position.motion : [],
          batteryLevel: numberOrNull(position.batteryLevel),
          batteryState: text(position.batteryState),
          wifi: text(position.wifi),
          extra: position.extra ?? null,
        });
      }
      return found.length > input.limit;
    });
    const more = found.length > input.limit;
    const items = found.slice(0, input.limit);
    const last = items.at(-1);
    return {
      items: JSON.stringify(items),
      ...(more && last !== undefined ? { nextCursor: String(last.recordedAt) } : {}),
    };
  },
});
