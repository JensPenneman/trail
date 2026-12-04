import { defineQuery, errors, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { personOf } from '@trail-next/module-devices/person-of';
import { processingBase } from '../base.ts';

const mostDevices = 200;
const answer = shape({ deviceId: field.string(), pending: field.boolean() });

/**
 * Whether the processing of each of the signed-in person's devices still has work waiting (a dirty
 * range is left): what the timeline and the tracks answer as `pending`. A device that is not the
 * person's is left out of the answer.
 */
export const pending = defineQuery(processingBase, {
  input: shape({ deviceIds: field.list(field.ref(devices, 'device')) }),
  output: shape({ devices: field.list(field.json(answer)) }),
  principal: 'user',
  *read(input, ctx) {
    if (input.deviceIds.length > mostDevices) throw errors.validation('Too many devices.');
    const person = yield* personOf(ctx, ctx.principal.subject);
    if (person === undefined || input.deviceIds.length === 0) return { devices: [] };
    const owned = yield* ctx.load.devices.device.many({
      where: { id: { in: [...input.deviceIds] }, personId: person.id },
      limit: mostDevices,
    });
    const waiting = yield* ctx.all(
      owned.map((device) =>
        ctx.load.processing.dirtyRange.exists({ deviceId: device.id as Id<'devices.device'> }),
      ),
    );
    return {
      devices: owned.map((device, at) => ({ deviceId: device.id, pending: waiting[at] === true })),
    };
  },
});
