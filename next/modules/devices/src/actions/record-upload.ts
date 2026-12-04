import { defineCommand, field, shape } from '@keelwerk/core';
import { people } from '@trail-next/module-people';
import { devicesBase } from '../base.ts';
import { cacheAfterUpload, type Readings } from '../lib/cache-after-upload.ts';

/**
 * Records an upload on its device (called by the upload, as the system, in the unit that writes
 * the rows): the time it came, the points it added, the cache of the newest data (forward only)
 * and, when a preset was queued, that the answer carried it to the phone. A device that is gone is
 * left alone.
 */
export const recordUpload = defineCommand(devicesBase, {
  input: shape({
    deviceId: field.ref.own('device'),
    personId: field.ref(people, 'person'),
    receivedAt: field.instant().personal({ subject: 'personId' }),
    inserted: field.integer({ min: 0 }),
    /** `{ position, battery, liveTrip }` as JSON (`Readings`). */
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
        lastSeenAt: input.receivedAt,
        pointsTotal: device.pointsTotal + input.inserted,
        cache: cacheAfterUpload(device.cache, JSON.parse(input.readings) as Readings),
        ...(device.pendingPreset === undefined
          ? {}
          : { pendingPreset: null, settingsAppliedAt: input.receivedAt }),
      }),
    ];
  },
});
