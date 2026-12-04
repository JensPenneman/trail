import { defineCommand, field, type Id, invoke, shape, system } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { tracksBase } from '../base.ts';
import { allPages } from '../lib/all-pages.ts';
import { armDays } from '../lib/arm-days.ts';
import { daysOfHour } from '../lib/days-of-hour.ts';
import { markDays } from '../lib/mark-days.ts';

const hoursPerPage = 1000;

/**
 * One page of the requeue of a device's days: reads the next hour rows (after the id `after`) and
 * adds the local days of those with positions to `days` (a comma-separated list, the chain's
 * memory). The last page marks each of those days and each day that has statistics already (the
 * zone may have taken its positions away), except the days that are marked already, and arms the
 * device's refresh; a full page asks for the next.
 */
export const requeueDeviceDays = defineCommand(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    after: field.string({ maxLength: 40 }),
    days: field.text({ maxLength: 1_048_576 }),
  }),
  execution: 'sync',
  principal: 'system',
  internal: true,
  *decide(input, ctx) {
    const deviceId = input.deviceId as Id<'devices.device'>;
    const device = yield* ctx.load.devices.device.byId(deviceId);
    const person =
      device === undefined ? undefined : yield* ctx.load.people.person.byId(device.personId);
    if (device === undefined || person === undefined) return { events: [], effects: [] };
    const rows = yield* ctx.load.tracks.trackHour.many({
      where: {
        deviceId,
        ...(input.after === '' ? {} : { id: { gt: input.after as Id<'tracks.trackHour'> } }),
      },
      sort: [{ field: 'id', direction: 'asc' }],
      limit: hoursPerPage,
    });
    const days = new Set(input.days === '' ? [] : input.days.split(','));
    for (const row of rows) {
      if (row.positions === 0) continue;
      for (const day of daysOfHour(row.hour, person.timeZone)) days.add(day);
    }
    const last = rows.at(-1);
    if (rows.length === hoursPerPage && last !== undefined) {
      return {
        events: [],
        effects: [
          invoke(
            'tracks.requeueDeviceDays',
            { deviceId, after: last.id, days: [...days].join(',') },
            { as: system('requeue days'), prefer: 'async' },
          ),
        ],
      };
    }
    const stats = yield* allPages((after) =>
      ctx.load.tracks.dayStat.many({
        where: {
          deviceId,
          ...(after === undefined ? {} : { id: { gt: after as Id<'tracks.dayStat'> } }),
        },
        sort: [{ field: 'id', direction: 'asc' }],
        limit: 200,
      }),
    );
    const marks = yield* allPages((after) =>
      ctx.load.tracks.dayMark.many({
        where: {
          deviceId,
          ...(after === undefined ? {} : { id: { gt: after as Id<'tracks.dayMark'> } }),
        },
        sort: [{ field: 'id', direction: 'asc' }],
        limit: 200,
      }),
    );
    for (const stat of stats) days.add(stat.date);
    const marked = new Set(marks.map((mark) => mark.date));
    const fresh = [...days].filter((day) => day !== '' && !marked.has(day)).sort();
    return {
      events: yield* markDays(ctx, { personId: device.personId, deviceId }, fresh),
      effects: [armDays(deviceId, ctx.clock.now())],
    };
  },
});
