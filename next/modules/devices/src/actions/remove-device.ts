import { defineCommand, field, shape } from '@keelwerk/core';
import { devicesBase } from '../base.ts';

/** Hides a device that production deleted, by archiving it (called by the mirror's receiver and the purge, as the system). */
export const removeDevice = defineCommand(devicesBase, {
  input: shape({ deviceId: field.ref.own('device') }),
  execution: 'sync',
  principal: 'system',
  internal: true,
  *decide(input, ctx) {
    const device = yield* ctx.load.devices.device.byId(input.deviceId);
    return device === undefined ? [] : [ctx.write.devices.device.archive(device)];
  },
});
