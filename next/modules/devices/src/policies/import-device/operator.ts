import { defineRule } from '@keelwerk/core';
import { importDevice } from '../../actions/import-device.ts';
import { devicesBase } from '../../base.ts';

export const operator = defineRule(devicesBase, importDevice, {
  effect: 'allow',
  principal: 'operator',
});
