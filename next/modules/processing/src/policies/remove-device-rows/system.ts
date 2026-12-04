import { defineRule } from '@keelwerk/core';
import { removeDeviceRows } from '../../actions/remove-device-rows.ts';
import { processingBase } from '../../base.ts';

export const system = defineRule(processingBase, removeDeviceRows, {
  effect: 'allow',
  principal: 'system',
});
