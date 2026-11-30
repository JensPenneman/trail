import { defineCommand, field, shape } from '@keelwerk/core';
import { devicesBase } from '../base.ts';

/** Clears a device's pending preset once an upload's answer has carried it to the phone (called by the mirror's receiver, as the system). */
export const presetDelivered = defineCommand(devicesBase, {
  input: shape({ deviceId: field.ref.own('device') }),
  execution: 'sync',
  principal: 'system',
  internal: true,
  *decide(input, ctx) {
    const device = yield* ctx.load.devices.device.byId(input.deviceId);
    if (device?.pendingPreset === undefined) return [];
    return [ctx.write.devices.device.update(device, { pendingPreset: null })];
  },
});
