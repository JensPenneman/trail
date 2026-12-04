import { defineRule } from '@keelwerk/core';
import { deleteDevice } from '../../actions/delete-device.ts';
import { devicesBase } from '../../base.ts';
import { bySession } from '../../lib/by-session.ts';

export const sessionOnly = defineRule(devicesBase, deleteDevice, {
  effect: 'deny',
  principal: 'user',
  when: (ctx) => !bySession(ctx.principal),
  reason:
    'Only a person signed in with a session makes a device, changes a device token or deletes a device.',
});
