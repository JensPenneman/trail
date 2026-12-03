import { defineRule } from '@keelwerk/core';
import { updateDevice } from '../../actions/update-device.ts';
import { devicesBase } from '../../base.ts';

export const operator = defineRule(devicesBase, updateDevice, {
  effect: 'allow',
  principal: 'operator',
});
