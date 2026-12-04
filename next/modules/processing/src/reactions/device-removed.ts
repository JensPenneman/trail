import { defineReaction, invoke, system } from '@keelwerk/core';
import { processingBase } from '../base.ts';

/** A deleted device takes its processed rows with it: the first page of their removal is queued as a job, and each page queues the next. */
export const deviceRemoved = defineReaction(processingBase, {
  on: 'devices.device.removed',
  // Inline, so that the deployment needs no event worker for it: the reaction only queues the job.
  timing: 'inline',
  react: (event) => ({
    events: [],
    effects: [
      invoke(
        'processing.removeDeviceRows',
        { deviceId: event.stream.id },
        { as: system('device deleted'), prefer: 'async' },
      ),
    ],
  }),
});
