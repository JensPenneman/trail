import { defineCommand, field, shape } from '@keelwerk/core';
import { devicesBase } from '../base.ts';
import { noSuchDevice } from '../errors/no-such-device.ts';
import { deviceApps } from '../lib/device-apps.ts';
import { ownDevice } from '../lib/own-device.ts';

/**
 * Replaces the token of one of the person's devices, and with `app` moves the device to another app
 * (its history stays). The new token's SHA-256 and last four characters come from the route; the
 * old hash is overwritten, so the old token stops working at once. A preset waits for Overland's
 * next upload, so a device that leaves Overland loses it. Session-only by rule.
 */
export const rotateDeviceToken = defineCommand(devicesBase, {
  input: shape({
    deviceId: field.ref.own('device'),
    tokenHash: field.string({ minLength: 64, maxLength: 64 }),
    tokenHint: field.string({ minLength: 4, maxLength: 4 }),
    app: field.enum(deviceApps).optional(),
  }),
  errors: [noSuchDevice],
  principal: 'user',
  execution: 'sync',
  *decide(input, ctx) {
    const { device } = yield* ownDevice(ctx, ctx.principal.subject, input.deviceId);
    const app = input.app ?? device.app;
    return [
      ctx.write.devices.device.update(device, {
        tokenHash: input.tokenHash,
        tokenHint: input.tokenHint,
        app,
        ...(app === 'overland' ? {} : { pendingPreset: null }),
      }),
    ];
  },
});
