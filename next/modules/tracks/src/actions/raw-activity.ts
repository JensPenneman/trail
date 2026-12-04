import { defineQuery, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { tracksBase } from '../base.ts';
import { allPages } from '../lib/all-pages.ts';
import { contentOf } from '../lib/content-of.ts';
import { hourKeyOf } from '../lib/hour-key-of.ts';
import { hourKeysBetween } from '../lib/hour-keys-between.ts';
import { isoOf } from '../lib/iso-of.ts';
import { ownDeviceId } from '../lib/own-device-id.ts';
import { readHours } from '../lib/read-hours.ts';

/**
 * The hourly buckets of one of the signed-in person's devices over the last `hours` (the hour of now
 * included): the positions recorded in each UTC hour and the uploads received in it, zeros
 * included. `buckets` is JSON text of `{ start, recorded, uploads }` oldest first; `from` and `to`
 * bound the hours as the contract's answer does.
 */
export const rawActivity = defineQuery(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    hours: field.integer({ min: 1, max: 168 }),
  }),
  output: shape({ from: field.string(), to: field.string(), buckets: field.text() }),
  principal: 'user',
  *read(input, ctx) {
    const deviceId = yield* ownDeviceId(
      ctx,
      ctx.principal.subject,
      input.deviceId as Id<'devices.device'>,
    );
    const current = ctx.clock
      .now()
      .toZonedDateTimeISO('UTC')
      .round({ smallestUnit: 'hour', roundingMode: 'floor' });
    const start = current.subtract({ hours: input.hours - 1 }).toInstant();
    const end = current.add({ hours: 1 }).toInstant();
    const keys = hourKeysBetween(start, end);
    const recorded = new Map(keys.map((key) => [key, 0]));
    yield* readHours(ctx, deviceId, keys, (row) => {
      recorded.set(row.hour, row.positions ?? contentOf(row).positions.length);
      return false;
    });
    const uploads = new Map(keys.map((key) => [key, 0]));
    const days = [...new Set(keys.map((key) => key.slice(0, 10)))];
    const entries = yield* allPages((after) =>
      ctx.load.tracks.logEntry.many({
        where: {
          deviceId,
          day: { in: days },
          ...(after === undefined ? {} : { id: { gt: after as Id<'tracks.logEntry'> } }),
        },
        sort: [{ field: 'id', direction: 'asc' }],
        limit: 200,
      }),
    );
    for (const entry of entries) {
      if (entry.receivedAt === undefined) continue;
      const key = hourKeyOf(entry.receivedAt.toZonedDateTimeISO('UTC'));
      if (uploads.has(key)) uploads.set(key, (uploads.get(key) ?? 0) + 1);
    }
    const buckets = keys.map((key) => ({
      start: isoOf(Date.parse(`${key}:00:00.000Z`)),
      recorded: recorded.get(key) ?? 0,
      uploads: uploads.get(key) ?? 0,
    }));
    return {
      from: isoOf(start.epochMilliseconds),
      to: isoOf(end.epochMilliseconds),
      buckets: JSON.stringify(buckets),
    };
  },
});
