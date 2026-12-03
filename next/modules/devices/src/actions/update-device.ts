import { defineCommand, field, shape } from '@keelwerk/core';
import { devicesBase } from '../base.ts';
import { deviceApps } from '../lib/device-apps.ts';
import { settingsPresets } from '../lib/settings-presets.ts';

/**
 * Sets the app of a device production changed, and the preset it queued for it when the shadow has
 * none (called by the directory sync, as the operator): a preset is never cleared; a device that is
 * gone is left alone.
 */
export const updateDevice = defineCommand(devicesBase, {
  input: shape({
    deviceId: field.ref.own('device'),
    app: field.enum(deviceApps),
    pendingPreset: field.enum(settingsPresets).optional(),
  }),
  execution: 'sync',
  principal: 'operator',
  internal: true,
  *decide(input, ctx) {
    const device = yield* ctx.load.devices.device.byId(input.deviceId);
    if (device === undefined) return [];
    return [
      ctx.write.devices.device.update(device, {
        app: input.app,
        ...(input.pendingPreset === undefined ? {} : { pendingPreset: input.pendingPreset }),
      }),
    ];
  },
});
