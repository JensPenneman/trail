import { defineRule } from '@keelwerk/core';
import { removeDevice } from '../../actions/remove-device.ts';
import { devicesBase } from '../../base.ts';

export const system = defineRule(devicesBase, removeDevice, {
  effect: 'allow',
  principal: 'system',
});
