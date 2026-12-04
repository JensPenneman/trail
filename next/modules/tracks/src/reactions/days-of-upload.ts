import { defineReaction, type Id, invoke, system } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { armDays } from '../lib/arm-days.ts';
import { localDaysBetween } from '../lib/local-days-between.ts';
import { markDays } from '../lib/mark-days.ts';

/** More local days than this in one upload's span and the device's hours are scanned for their days instead. */
const mostDays = 31;

/**
 * An upload marks the local days of its span stale and arms the device's refresh, in the upload's
 * own unit. A span of more than a month (an old phone catching up) hands the finding of the days to
 * the same chain `tracks.requeueDays` runs.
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
    const days = localDaysBetween(
      Temporal.Instant.from(event.data.from),
      Temporal.Instant.from(event.data.to),
      person.timeZone,
    );
    if (days.length > mostDays) {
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
    return {
      events: yield* markDays(ctx, { personId: device.personId, deviceId }, days),
      effects: [armDays(deviceId, ctx.clock.now())],
    };
  },
});
