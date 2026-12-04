import { defineRule } from '@keelwerk/core';
import { getDevice } from '../../actions/get-device.ts';
import { devicesBase } from '../../base.ts';

export const signedIn = defineRule(devicesBase, getDevice, { effect: 'allow', principal: 'user' });
