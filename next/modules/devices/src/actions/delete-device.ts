import { defineCommand, field, shape } from '@keelwerk/core';
import { devicesBase } from '../base.ts';
import { noSuchDevice } from '../errors/no-such-device.ts';
import { ownDevice } from '../lib/own-device.ts';

/**
 * Deletes one of the person's devices and tells whoever holds rows of it (`removed`). The sealed
 * values and the token's hash are overwritten before the row is archived (an archive keeps values),
 * which frees the device key and the hash. Session-only by rule.
 */
export const deleteDevice = defineCommand(devicesBase, {
  input: shape({ deviceId: field.ref.own('device') }),
  errors: [noSuchDevice],
  principal: 'user',
  execution: 'sync',
  *decide(input, ctx) {
    const { device } = yield* ownDevice(ctx, ctx.principal.subject, input.deviceId);
    const write = ctx.write.devices.device;
    return [
      write.removed(device, { at: ctx.clock.now() }),
      write.update(device, {
        name: null,
        deviceKey: null,
        tokenHash: null,
        tokenHint: null,
        settingsAppliedAt: null,
        lastSeenAt: null,
        cache: null,
        pendingPreset: null,
      }),
      write.archive(device),
    ];
  },
});
