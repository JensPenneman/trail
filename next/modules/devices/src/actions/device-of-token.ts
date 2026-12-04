import { defineQuery, field, shape } from '@keelwerk/core';
import { devicesBase } from '../base.ts';

/**
 * Which device a token belongs to, asked by the phone's route with the SHA-256 of the token the
 * phone sent (never the token): its id, name and app, or nothing when no device has that hash.
 * Called over the transport `web`; the app's rule keeps it from the general endpoints.
 */
export const deviceOfToken = defineQuery(devicesBase, {
  input: shape({ tokenHash: field.string({ minLength: 64, maxLength: 64 }) }),
  output: shape({
    deviceId: field.string().optional(),
    name: field.string().optional(),
    app: field.string().optional(),
  }),
  auth: { public: true },
  *read(input, ctx) {
    const device = yield* ctx.load.devices.device.one({ where: { tokenHash: input.tokenHash } });
    return device === undefined
      ? {}
      : { deviceId: device.id, name: device.name ?? '', app: device.app };
  },
});
