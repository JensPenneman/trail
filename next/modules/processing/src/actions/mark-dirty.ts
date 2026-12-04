import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { processingBase } from '../base.ts';
import { dirtyKinds } from '../lib/dirty-kinds.ts';
import { noteRange } from '../lib/note-range.ts';

/**
 * Appends a dirty range for a device and arms its pass (run by an operator; an upload's own unit
 * does the same through `noteRange`). A device that is not there gets none.
 */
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
    return yield* noteRange(
      ctx,
      input.deviceId as Id<'devices.device'>,
      input.kind,
      input.rangeFrom,
      input.rangeTo,
    );
  },
});
