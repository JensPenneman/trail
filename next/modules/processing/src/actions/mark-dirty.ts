import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { processingBase } from '../base.ts';
import { dirtyKinds } from '../lib/dirty-kinds.ts';
import { randomRowId } from '../lib/random-row-id.ts';

/** Appends a dirty range for a device (run by an operator for now; the reaction to an upload takes its place). A device that is not there gets none. */
export const markDirty = defineCommand(processingBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    kind: field.enum(dirtyKinds),
    rangeFrom: field.instant(),
    rangeTo: field.instant(),
  }),
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    const device = yield* ctx.load.devices.device.byId(input.deviceId as Id<'devices.device'>);
    if (device === undefined) return [];
    return [
      ctx.write.processing.dirtyRange.create({
        id: yield* randomRowId<'processing.dirtyRange'>(ctx),
        personId: device.personId,
        deviceId: device.id,
        kind: input.kind,
        rangeFrom: input.rangeFrom,
        rangeTo: input.rangeTo,
      }),
    ];
  },
});
