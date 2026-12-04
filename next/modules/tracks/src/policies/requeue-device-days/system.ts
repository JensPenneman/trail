import { defineRule } from '@keelwerk/core';
import { requeueDeviceDays } from '../../actions/requeue-device-days.ts';
import { tracksBase } from '../../base.ts';

export const system = defineRule(tracksBase, requeueDeviceDays, {
  effect: 'allow',
  principal: 'system',
});
