import { defineReaction, type Id, invoke, system } from '@keelwerk/core';
import { tracksBase } from '../base.ts';

/** The most devices of one person the reaction asks for (the framework answers at most 1,000 rows). */
const mostDevices = 1000;

/** A day depends on the zone: when a person's time zone changes, every day of every device of the person is computed again. */
export const zoneChanged = defineReaction(tracksBase, {
  on: 'people.person.timeZoneChanged',
  timing: 'inline',
  *react(event, ctx) {
    const found = yield* ctx.load.devices.device.many({
      where: { personId: event.stream.id as Id<'people.person'> },
      limit: mostDevices,
    });
    return {
      events: [],
      effects: found.map((device) =>
        invoke(
          'tracks.requeueDeviceDays',
          { deviceId: device.id, after: '', days: '' },
          { as: system('time zone changed'), prefer: 'async' },
        ),
      ),
    };
  },
});
