import { defineCommand, field, shape } from '@keelwerk/core';
import { devicesBase } from '../base.ts';
import { noSuchDevice } from '../errors/no-such-device.ts';
import { presetForOverlandOnly } from '../errors/preset-for-overland-only.ts';
import { ownDevice } from '../lib/own-device.ts';
import { settingsPresets } from '../lib/settings-presets.ts';

/**
 * Renames one of the person's devices, switches its alerts, or queues (`pendingPreset`) or cancels
 * (`cancelPreset`) a settings preset. A preset is for Overland only; with the alerts off no "sending
 * again" message waits either (alerts come later).
 */
export const changeDevice = defineCommand(devicesBase, {
  input: shape({
    deviceId: field.ref.own('device'),
    name: field.string({ minLength: 1, maxLength: 60 }).optional(),
    alertsEnabled: field.boolean().optional(),
    pendingPreset: field.enum(settingsPresets).optional(),
    cancelPreset: field.boolean().optional(),
  }),
  errors: [noSuchDevice, presetForOverlandOnly],
  principal: 'user',
  execution: 'sync',
  *decide(input, ctx) {
    const { device } = yield* ownDevice(ctx, ctx.principal.subject, input.deviceId);
    if (input.pendingPreset !== undefined && device.app !== 'overland') {
      throw presetForOverlandOnly();
    }
    const changes = {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.alertsEnabled === undefined ? {} : { alertsEnabled: input.alertsEnabled }),
      ...(input.pendingPreset === undefined
        ? input.cancelPreset === true
          ? { pendingPreset: null }
          : {}
        : { pendingPreset: input.pendingPreset }),
    };
    return Object.keys(changes).length === 0
      ? []
      : [ctx.write.devices.device.update(device, changes)];
  },
});
