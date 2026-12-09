import { defineCommand, field, type Id, invoke, shape, system } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { tracksBase } from '../base.ts';
import { epochInstant } from '../lib/epoch-instant.ts';

const hoursPerPage = 24;
const othersPerPage = 500;

/**
 * Removes one page of the rows of a device that was deleted: hour rows, rejects, log entries, day
 * statistics and day marks. A row's values are overwritten before it
 * is archived, so that nothing sealed is left and its place is free (an archive keeps values). A
 * full page enqueues the next one; when no row is left the chain ends.
 */
export const removeDeviceRows = defineCommand(tracksBase, {
  input: shape({ deviceId: field.ref(devices, 'device') }),
  execution: 'either',
  principal: 'system',
  internal: true,
  *decide(input, ctx) {
    const where = { deviceId: input.deviceId as Id<'devices.device'> };
    const [hours, rejects, entries, stats, marks] = yield* ctx.all([
      ctx.load.tracks.trackHour.many({ where, limit: hoursPerPage }),
      ctx.load.tracks.reject.many({ where, limit: othersPerPage }),
      ctx.load.tracks.logEntry.many({ where, limit: othersPerPage }),
      ctx.load.tracks.dayStat.many({ where, limit: othersPerPage }),
      ctx.load.tracks.dayMark.many({ where, limit: othersPerPage }),
    ]);
    const { trackHour, reject, logEntry, dayStat, dayMark } = ctx.write.tracks;
    const more =
      hours.length === hoursPerPage ||
      rejects.length === othersPerPage ||
      entries.length === othersPerPage ||
      stats.length === othersPerPage ||
      marks.length === othersPerPage;
    return {
      events: [
        ...hours.flatMap((row) => [
          trackHour.update(row, { hour: `x${row.id}`, content: '', positions: null }),
          trackHour.archive(row),
        ]),
        ...rejects.flatMap((row) => [
          reject.update(row, { record: '', receivedAt: null }),
          reject.archive(row),
        ]),
        ...entries.flatMap((row) => [
          logEntry.update(row, { counts: '', receivedAt: null, day: null }),
          logEntry.archive(row),
        ]),
        ...stats.flatMap((row) => [
          dayStat.update(row, {
            date: `x${row.id}`,
            points: 0,
            distanceMeters: 0,
            firstAt: epochInstant(),
            lastAt: epochInstant(),
          }),
          dayStat.archive(row),
        ]),
        ...marks.flatMap((row) => [dayMark.update(row, { date: '' }), dayMark.archive(row)]),
      ],
      effects: more
        ? [
            invoke(
              'tracks.removeDeviceRows',
              { deviceId: input.deviceId },
              { as: system('device deleted'), prefer: 'async' },
            ),
          ]
        : [],
    };
  },
});
