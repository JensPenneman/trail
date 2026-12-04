import { defineCommand, invoke, shape, system } from '@keelwerk/core';
import { tracksBase } from '../base.ts';

/** The most devices one call queues (the framework answers at most 1,000 rows). */
const mostDevices = 1000;

/**
 * Queues the day statistics of every device to be computed again (run by an operator, after the
 * import): per device a chain of jobs reads its hour rows a page at a time and marks every local day
 * that has positions, and the device's refresh computes the days newest first. A day that is marked
 * already is not marked twice, and the days come out the same however often this runs.
 */
export const requeueDays = defineCommand(tracksBase, {
  input: shape({}),
  execution: 'sync',
  principal: 'operator',
  *decide(_input, ctx) {
    const found = yield* ctx.load.devices.device.many({ limit: mostDevices });
    return {
      events: [],
      effects: found.map((device) =>
        invoke(
          'tracks.requeueDeviceDays',
          { deviceId: device.id, after: '', days: '' },
          { as: system('requeue days'), prefer: 'async' },
        ),
      ),
    };
  },
});
