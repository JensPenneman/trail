import { defineRule } from '@keelwerk/core';
import { createDevice } from '../../actions/create-device.ts';
import { devicesBase } from '../../base.ts';

export const signedIn = defineRule(devicesBase, createDevice, {
  effect: 'allow',
  principal: 'user',
});
