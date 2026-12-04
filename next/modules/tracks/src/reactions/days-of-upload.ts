import { defineReaction, type Id, invoke, system } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { armDays } from '../lib/arm-days.ts';
import { localDaysBetween } from '../lib/local-days-between.ts';
import { markDays } from '../lib/mark-days.ts';
import { markedDates } from '../lib/marked-dates.ts';

/**
 * More local days than this in one upload's span and the device's hours are scanned for their days
 * instead.
 */
const mostDays = 31;
const dayMs = 86_400_000;

/**
 * An upload marks the local days of its span stale (those without a live mark) and arms the
 * device's refresh, in the upload's own unit. A span of more than a month (an old phone catching
 * up) hands the finding of the days to the same chain `tracks.requeueDays` runs.
 */
export const daysOfUpload = defineReaction(tracksBase, {
  on: 'tracks.logEntry.uploaded',
  timing: 'inline',
  *react(event, ctx) {
    const deviceId = event.data.deviceId as Id<'devices.device'>;
    const device = yield* ctx.load.devices.device.byId(deviceId);
    const person =
      device === undefined ? undefined : yield* ctx.load.people.person.byId(device.personId);
    if (device === undefined || person === undefined) return { events: [], effects: [] };
    // the event's data holds its instants as text
    const from = Temporal.Instant.from(event.data.from);
    const to = Temporal.Instant.from(event.data.to);
    // a span of more than a month and a day is never walked day by day (an absurd one overflows)
    const long = to.epochMilliseconds - from.epochMilliseconds > (mostDays + 1) * dayMs;
    const days = long ? [] : localDaysBetween(from, to, person.timeZone);
    if (long || days.length > mostDays) {
      return {
        events: [],
        effects: [
          invoke(
            'tracks.requeueDeviceDays',
            { deviceId, after: '', days: '' },
            { as: system('days of an upload'), prefer: 'async' },
          ),
        ],
      };
    }
    const { dates: marked, since } = yield* markedDates(ctx, deviceId);
    return {
      events: yield* markDays(
        ctx,
        { personId: device.personId, deviceId },
        days.filter((day) => !marked.has(day)),
      ),
      effects: [armDays(deviceId, ctx.clock.now(), since)],
    };
  },
});
