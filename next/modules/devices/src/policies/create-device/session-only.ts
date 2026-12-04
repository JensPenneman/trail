import { defineRule } from '@keelwerk/core';
import { createDevice } from '../../actions/create-device.ts';
import { devicesBase } from '../../base.ts';
import { bySession } from '../../lib/by-session.ts';

export const sessionOnly = defineRule(devicesBase, createDevice, {
  effect: 'deny',
  principal: 'user',
  when: (ctx) => !bySession(ctx.principal),
  reason: 'Only a person signed in with a session makes a device.',
});
