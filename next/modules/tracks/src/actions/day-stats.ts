import { defineQuery, errors, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { personOf } from '@trail-next/module-devices/person-of';
import { tracksBase } from '../base.ts';
import { isoOf } from '../lib/iso-of.ts';

/** The most days one request reads, as the contract allows. */
const mostDays = 401;
const datesPerLoad = 168;

/**
 * The day statistics of one of the signed-in person's devices for the local days `from` to `to`
 * (both included): `days` is JSON text of `{ date, points, distanceM, firstAt, lastAt }` oldest
 * first, days without positions absent, and `timezone` the zone the days are in. A device of
 * another person answers as an unknown one.
 */
export const dayStats = defineQuery(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    from: field.string({ minLength: 10, maxLength: 10 }),
    to: field.string({ minLength: 10, maxLength: 10 }),
  }),
  output: shape({ timezone: field.string(), days: field.text() }),
  principal: 'user',
  *read(input, ctx) {
    const person = yield* personOf(ctx, ctx.principal.subject);
    const deviceId = input.deviceId as Id<'devices.device'>;
    const device = person === undefined ? undefined : yield* ctx.load.devices.device.byId(deviceId);
    if (person === undefined || device === undefined || device.personId !== person.id) {
      throw errors.not_found('No such device.');
    }
    const dates: string[] = [];
    for (
      let day = Temporal.PlainDate.from(input.from);
      day.toString() <= input.to && dates.length < mostDays;
      day = day.add({ days: 1 })
    ) {
      dates.push(day.toString());
    }
    const found = [];
    for (let at = 0; at < dates.length; at += datesPerLoad) {
      const chunk = dates.slice(at, at + datesPerLoad);
      found.push(
        ...(yield* ctx.load.tracks.dayStat.many({
          where: { deviceId, date: { in: chunk } },
          limit: chunk.length,
        })),
      );
    }
    found.sort((a, b) => Number(a.date > b.date) - Number(a.date < b.date));
    return {
      timezone: person.timeZone,
      days: JSON.stringify(
        found.map((row) => ({
          date: row.date,
          points: row.points,
          distanceM: row.distanceMeters,
          firstAt: isoOf(row.firstAt.epochMilliseconds),
          lastAt: isoOf(row.lastAt.epochMilliseconds),
        })),
      ),
    };
  },
});
