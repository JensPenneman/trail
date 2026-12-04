import { defineCommand, field, type Id, invoke, shape, system } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { processingBase } from '../base.ts';
import { armPass } from '../lib/arm-pass.ts';
import { randomRowId } from '../lib/random-row-id.ts';

const hoursPerPage = 24;
const mostRanges = 1000;

/**
 * One page of the requeue of a device: reads the next hour rows (after the id `after`) and adds
 * their days to `days` (a comma-separated list, the chain's memory). The last page queues each
 * day as one backfill range, except those a backfill range of the device already covers exactly,
 * and arms the device's pass; a full page asks for the next.
 */
export const requeueDevice = defineCommand(processingBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    after: field.string({ maxLength: 40 }),
    days: field.text({ maxLength: 1_048_576 }),
  }),
  execution: 'either',
  principal: 'system',
  internal: true,
  *decide(input, ctx) {
    const deviceId = input.deviceId as Id<'devices.device'>;
    const device = yield* ctx.load.devices.device.byId(deviceId);
    if (device === undefined) return { events: [], effects: [] };
    const rows = yield* ctx.load.tracks.trackHour.many({
      where: {
        deviceId,
        ...(input.after === '' ? {} : { id: { gt: input.after as Id<'tracks.trackHour'> } }),
      },
      sort: [{ field: 'id', direction: 'asc' }],
      limit: hoursPerPage,
    });
    const days = new Set(input.days === '' ? [] : input.days.split(','));
    for (const row of rows) days.add(row.hour.slice(0, 10));
    const last = rows.at(-1);
    if (rows.length === hoursPerPage && last !== undefined)
      return {
        events: [],
        effects: [
          invoke(
            'processing.requeueDevice',
            { deviceId, after: last.id, days: [...days].join(',') },
            { as: system('requeue all'), prefer: 'async' },
          ),
        ],
      };
    const queued = yield* ctx.load.processing.dirtyRange.many({
      where: { deviceId, kind: 'backfill' },
      limit: mostRanges,
    });
    const have = new Set(queued.map((row) => `${row.rangeFrom}|${row.rangeTo}`));
    const events = [];
    for (const day of [...days].sort()) {
      const rangeFrom = Temporal.Instant.from(`${day}T00:00:00Z`);
      const rangeTo = Temporal.Instant.from(`${day}T23:59:59Z`);
      if (have.has(`${rangeFrom}|${rangeTo}`)) continue;
      events.push(
        ctx.write.processing.dirtyRange.create({
          id: yield* randomRowId<'processing.dirtyRange'>(ctx),
          personId: device.personId,
          deviceId,
          kind: 'backfill',
          rangeFrom,
          rangeTo,
        }),
      );
    }
    return { events, effects: [armPass(deviceId, ctx.clock.now(), undefined)] };
  },
});
