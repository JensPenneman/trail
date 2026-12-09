import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { tracksBase } from '../base.ts';
import { armDays } from '../lib/arm-days.ts';
import { dayFigures } from '../lib/day-figures.ts';
import { epochInstant } from '../lib/epoch-instant.ts';
import { oldestOf } from '../lib/oldest-of.ts';
import { randomRowId } from '../lib/random-row-id.ts';

/** The most marks one refresh reads (the framework answers at most 1,000 rows). */
const mostMarks = 1000;
/** The most days one refresh computes: a day reads up to 25 hour rows, and one unit must stay short. */
const daysPerUnit = 3;

/**
 * Computes the day statistics of a device again for the stale days its marks name, newest first, a
 * few days to a unit, run by the device's timer and by an operator. A day without positions loses
 * its row. It takes only the marks it read, so a mark written meanwhile waits for the next
 * refresh; when marks are left it arms the timer again.
 */
export const refreshDays = defineCommand(tracksBase, {
  input: shape({ deviceId: field.ref(devices, 'device') }),
  output: shape({ days: field.integer(), marksLeft: field.integer() }),
  execution: 'sync',
  principal: ['operator', 'service'],
  *decide(input, ctx) {
    const deviceId = input.deviceId as Id<'devices.device'>;
    const device = yield* ctx.load.devices.device.byId(deviceId);
    const person =
      device === undefined ? undefined : yield* ctx.load.people.person.byId(device.personId);
    if (device === undefined || person === undefined) {
      return { events: [], effects: [], result: { days: 0, marksLeft: 0 } };
    }
    const marks = yield* ctx.load.tracks.dayMark.many({ where: { deviceId }, limit: mostMarks });
    const dates = [...new Set(marks.map((mark) => mark.date))].sort().reverse();
    const chosen = new Set(dates.slice(0, daysPerUnit));
    const stored = new Map(
      (chosen.size === 0
        ? []
        : yield* ctx.load.tracks.dayStat.many({
            where: { deviceId, date: { in: [...chosen] } },
            limit: chosen.size,
          })
      ).map((row) => [row.date, row]),
    );
    const { dayStat, dayMark } = ctx.write.tracks;
    const events = [];
    for (const date of chosen) {
      const figures = yield* dayFigures(ctx, deviceId, date, person.timeZone);
      const row = stored.get(date);
      if (figures === undefined) {
        // the values go before the row is archived, so that nothing sealed stays and the day is free
        if (row !== undefined) {
          events.push(
            dayStat.update(row, {
              date: `x${row.id}`,
              points: 0,
              distanceMeters: 0,
              firstAt: epochInstant(),
              lastAt: epochInstant(),
            }),
            dayStat.archive(row),
          );
        }
      } else if (row === undefined) {
        events.push(
          dayStat.create({
            id: yield* randomRowId<'tracks.dayStat'>(ctx),
            personId: device.personId,
            deviceId,
            date,
            points: figures.points,
            distanceMeters: figures.distanceM,
            firstAt: figures.firstAt,
            lastAt: figures.lastAt,
          }),
        );
      } else if (
        row.points !== figures.points ||
        row.distanceMeters !== figures.distanceM ||
        !row.firstAt.equals(figures.firstAt) ||
        !row.lastAt.equals(figures.lastAt)
      ) {
        events.push(
          dayStat.update(row, {
            points: figures.points,
            distanceMeters: figures.distanceM,
            firstAt: figures.firstAt,
            lastAt: figures.lastAt,
          }),
        );
      }
    }
    for (const mark of marks) if (chosen.has(mark.date)) events.push(dayMark.archive(mark));
    const waiting = marks.filter((mark) => !chosen.has(mark.date));
    const more = waiting.length > 0 || marks.length === mostMarks;
    return {
      events,
      effects: more ? [armDays(deviceId, ctx.clock.now(), oldestOf(waiting))] : [],
      result: { days: chosen.size, marksLeft: waiting.length },
    };
  },
});
