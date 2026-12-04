import { defineCommand, field, shape } from '@keelwerk/core';
import { devicesBase } from '../base.ts';
import { device } from '../entities/device.ts';
import { keyTaken } from '../errors/key-taken.ts';
import { noSuchDevice } from '../errors/no-such-device.ts';
import { deviceApps } from '../lib/device-apps.ts';
import { personOf } from '../lib/person-of.ts';

/**
 * Makes a device for the signed-in person. The route made the token and passes its SHA-256 and its
 * last four characters: the token itself never enters an action, an event or a receipt. A device
 * key the person already uses is a conflict.
 */
export const createDevice = defineCommand(devicesBase, {
  input: shape({
    name: field.string({ minLength: 1, maxLength: 60 }),
    app: field.enum(deviceApps),
    deviceKey: field.string({ minLength: 1, maxLength: 40 }),
    tokenHash: field.string({ minLength: 64, maxLength: 64 }),
    tokenHint: field.string({ minLength: 4, maxLength: 4 }),
  }),
  output: shape({ deviceId: field.ref.own('device') }),
  errors: [keyTaken, noSuchDevice],
  principal: 'user',
  execution: 'sync',
  *decide(input, ctx) {
    const person = yield* personOf(ctx, ctx.principal.subject);
    if (person === undefined) throw noSuchDevice();
    if (
      yield* ctx.load.devices.device.exists({ personId: person.id, deviceKey: input.deviceKey })
    ) {
      throw keyTaken();
    }
    const id = yield* ctx.newId(device);
    return {
      events: [
        ctx.write.devices.device.create({
          id,
          personId: person.id,
          app: input.app,
          name: input.name,
          deviceKey: input.deviceKey,
          tokenHash: input.tokenHash,
          tokenHint: input.tokenHint,
        }),
      ],
      result: { deviceId: id },
    };
  },
});
