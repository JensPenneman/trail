import { defineRule } from '@keelwerk/core';
import { changeDevice } from '../../actions/change-device.ts';
import { devicesBase } from '../../base.ts';

export const signedIn = defineRule(devicesBase, changeDevice, {
  effect: 'allow',
  principal: 'user',
});
