import { defineCommand, invoke, shape, system } from '@keelwerk/core';
import { processingBase } from '../base.ts';

/** The most devices one call queues (the framework answers at most 1,000 rows). */
const mostDevices = 1000;

/**
 * Queues every device's history for a new pass (run by an operator, after the import or a change
 * to the processing): per device a chain of jobs reads its hour rows a page at a time and queues
 * every day that has points as a backfill range, so that the passes then go through the days
 * newest first. A day that is queued already is not queued twice, so a second call changes nothing
 * that is not done yet.
 */
export const requeueAll = defineCommand(processingBase, {
  input: shape({}),
  execution: 'sync',
  principal: 'operator',
  *decide(_input, ctx) {
    const found = yield* ctx.load.devices.device.many({ limit: mostDevices });
    return {
      events: [],
      effects: found.map((device) =>
        invoke(
          'processing.requeueDevice',
          { deviceId: device.id, after: '', days: '' },
          { as: system('requeue all'), prefer: 'async' },
        ),
      ),
    };
  },
});
