import { defineCommand, field, shape } from '@keelwerk/core';
import { people } from '@trail-next/module-people';
import { devicesBase } from '../base.ts';
import { cacheAfterRangeDelete, type RangeReadings } from '../lib/cache-after-range-delete.ts';

/**
 * Takes a range delete into its device (invoked by the delete, as the system: a sync invoke that runs
 * after the delete's events, in a savepoint of the same unit): the points it removed come off the
 * total (never below zero), and a cached position or battery whose time lies in the range takes the
 * readings the delete found left, or none. A device that is gone is left alone.
 */
export const recordRangeDelete = defineCommand(devicesBase, {
  input: shape({
    deviceId: field.ref.own('device'),
    personId: field.ref(people, 'person'),
    from: field.instant().personal({ subject: 'personId' }),
    to: field.instant().personal({ subject: 'personId' }),
    removed: field.integer({ min: 0 }),
    /** `{ position, battery }` as JSON (`RangeReadings` of tracks), read only when the cache lies in the range. */
    readings: field.text({ maxLength: 65_536 }).personal({ subject: 'personId' }),
  }),
  execution: 'sync',
  principal: 'system',
  internal: true,
  *decide(input, ctx) {
    const device = yield* ctx.load.devices.device.byId(input.deviceId);
    if (device === undefined) return [];
    return [
      ctx.write.devices.device.update(device, {
        pointsTotal: Math.max(0, device.pointsTotal - input.removed),
        cache: cacheAfterRangeDelete(
          device.cache,
          { fromMs: input.from.epochMilliseconds, toMs: input.to.epochMilliseconds },
          JSON.parse(input.readings) as RangeReadings,
        ),
      }),
    ];
  },
});
