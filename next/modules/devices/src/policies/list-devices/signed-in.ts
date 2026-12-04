import { defineRule } from '@keelwerk/core';
import { listDevices } from '../../actions/list-devices.ts';
import { devicesBase } from '../../base.ts';

export const signedIn = defineRule(devicesBase, listDevices, {
  effect: 'allow',
  principal: 'user',
});
