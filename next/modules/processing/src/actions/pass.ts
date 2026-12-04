import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { processingBase } from '../base.ts';
import { runPass } from '../lib/run-pass.ts';

/**
 * One pass over one device (run by an operator for now): the unit of processing. It takes the
 * device's dirty rows, derives the hours and segments of their range and answers its counts.
 */
export const pass = defineCommand(processingBase, {
  input: shape({ deviceId: field.ref(devices, 'device') }),
  output: shape({
    dirtyRows: field.integer(),
    hoursRead: field.integer(),
    points: field.integer(),
    hoursWritten: field.integer(),
    daysWritten: field.integer(),
    segments: field.integer(),
  }),
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    const { events, counts } = yield* runPass(ctx, input.deviceId as Id<'devices.device'>);
    return { events, result: counts };
  },
});
