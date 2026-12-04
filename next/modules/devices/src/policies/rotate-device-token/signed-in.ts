import { defineRule } from '@keelwerk/core';
import { rotateDeviceToken } from '../../actions/rotate-device-token.ts';
import { devicesBase } from '../../base.ts';

export const signedIn = defineRule(devicesBase, rotateDeviceToken, {
  effect: 'allow',
  principal: 'user',
});
