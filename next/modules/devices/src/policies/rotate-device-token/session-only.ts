import { defineRule } from '@keelwerk/core';
import { bySession } from '@trail-next/module-people/by-session';
import { rotateDeviceToken } from '../../actions/rotate-device-token.ts';
import { devicesBase } from '../../base.ts';

export const sessionOnly = defineRule(devicesBase, rotateDeviceToken, {
  effect: 'deny',
  principal: 'user',
  when: (ctx) => !bySession(ctx.principal),
  reason:
    'Only a person signed in with a session makes a device, changes a device token or deletes a device.',
});
