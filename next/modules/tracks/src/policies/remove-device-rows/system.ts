import { defineRule } from '@keelwerk/core';
import { removeDeviceRows } from '../../actions/remove-device-rows.ts';
import { tracksBase } from '../../base.ts';

export const system = defineRule(tracksBase, removeDeviceRows, {
  effect: 'allow',
  principal: 'system',
});
