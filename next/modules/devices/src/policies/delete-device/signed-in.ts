import { defineRule } from '@keelwerk/core';
import { deleteDevice } from '../../actions/delete-device.ts';
import { devicesBase } from '../../base.ts';

export const signedIn = defineRule(devicesBase, deleteDevice, {
  effect: 'allow',
  principal: 'user',
});
