import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { processingBase } from '../base.ts';
import { runPass } from '../lib/run-pass.ts';

/**
 * One pass over one device: the unit of processing, run by the device's timer (as the module's own
 * service) and by an operator. It takes the device's dirty rows, derives the hours and segments of
 * their range and answers its counts.
 */
export const pass = defineCommand(processingBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    /** The most dirty rows the pass takes (an operator may ask for fewer than 1,000). */
    limit: field.integer({ min: 1, max: 1000 }).optional(),
    /** The most points a window holds (60,000 and no more); an operator may ask for fewer. */
    maxPoints: field.integer({ min: 1, max: 60_000 }).optional(),
  }),
  output: shape({
    dirtyRows: field.integer(),
    hoursRead: field.integer(),
    points: field.integer(),
    hoursWritten: field.integer(),
    daysWritten: field.integer(),
    segments: field.integer(),
  }),
  execution: 'sync',
  principal: ['operator', 'service'],
  *decide(input, ctx) {
    const { events, effects, counts } = yield* runPass(
      ctx,
      input.deviceId as Id<'devices.device'>,
      input.limit,
      input.maxPoints,
    );
    return { events, effects, result: counts };
  },
});
