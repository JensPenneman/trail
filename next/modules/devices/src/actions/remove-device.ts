import { defineCommand, field, shape } from '@keelwerk/core';
import { devicesBase } from '../base.ts';

/** Hides a device by archiving it (an internal action of the system). */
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
