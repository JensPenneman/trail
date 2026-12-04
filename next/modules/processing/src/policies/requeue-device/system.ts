import { defineRule } from '@keelwerk/core';
import { requeueDevice } from '../../actions/requeue-device.ts';
import { processingBase } from '../../base.ts';

export const system = defineRule(processingBase, requeueDevice, {
  effect: 'allow',
  principal: 'system',
});
