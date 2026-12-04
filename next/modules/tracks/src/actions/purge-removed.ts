import { defineCommand, field, type Id, invoke, shape, system } from '@keelwerk/core';
import { tracksBase } from '../base.ts';

const hoursPerCall = 24;
const othersPerCall = 500;

/**
 * Destroys the rows of a device that production deleted, a few at a time (run by an operator until
 * `remaining` is false). It takes the oldest removal not yet purged; if its device is live (a sync
 * created it beside the removal) it hides the device first. An hour row is overwritten before it is
 * archived, so that its hour and content are gone and its place is free (archive keeps values); a
 * reject, a log entry and a deletion lose their personal values the same way. When nothing is left the
 * removal is marked purged. A device without a removal is never touched.
 */
export const purgeRemoved = defineCommand(tracksBase, {
  output: shape({ remaining: field.boolean() }),
  execution: 'sync',
  principal: 'operator',
  *decide(_input, ctx) {
    const [removal, next] = yield* ctx.load.tracks.deviceRemoval.many({
      where: { purged: false },
      sort: [{ field: 'createdAt', direction: 'asc' }],
      limit: 2,
    });
    if (removal === undefined) return { events: [], result: { remaining: false } };
    const deviceId = removal.id as string as Id<'devices.device'>;
    const where = { deviceId };
    const [device, hours, rejects, entries, deletions] = yield* ctx.all([
      ctx.load.devices.device.byId(deviceId),
      ctx.load.tracks.trackHour.many({ where, limit: hoursPerCall }),
      ctx.load.tracks.reject.many({ where, limit: othersPerCall }),
      ctx.load.tracks.logEntry.many({ where, limit: othersPerCall }),
      ctx.load.tracks.rangeDeletion.many({ where, limit: othersPerCall }),
    ]);
    const { trackHour, reject, logEntry, rangeDeletion } = ctx.write.tracks;
    const more =
      hours.length === hoursPerCall ||
      [rejects, entries, deletions].some((rows) => rows.length === othersPerCall);
    return {
      events: [
        ...hours.flatMap((row) => [
          trackHour.update(row, { hour: `x${row.id}`, content: '' }),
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
        ...deletions.flatMap((row) => [
          rangeDeletion.update(row, { rangeFrom: '', rangeTo: '' }),
          rangeDeletion.archive(row),
        ]),
        ...(more ? [] : [ctx.write.tracks.deviceRemoval.update(removal, { purged: true })]),
      ],
      effects:
        device === undefined
          ? []
          : [
              invoke(
                'devices.removeDevice',
                { deviceId: device.id },
                { as: system('mirror device purged') },
              ),
            ],
      result: { remaining: more || next !== undefined },
    };
  },
});
