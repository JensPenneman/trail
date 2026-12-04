import { defineQuery, field, shape } from '@keelwerk/core';
import { devicesBase } from '../base.ts';
import { noSuchDevice } from '../errors/no-such-device.ts';
import { deviceRecord } from '../lib/device-record.ts';
import { ownDevice } from '../lib/own-device.ts';
import { recordOf } from '../lib/record-of.ts';

/** One device of the signed-in person with the time zone of their days; another person's device is an unknown one. */
export const getDevice = defineQuery(devicesBase, {
  input: shape({ deviceId: field.ref.own('device') }),
  output: shape({ timeZone: field.string(), device: field.json(deviceRecord) }),
  errors: [noSuchDevice],
  principal: 'user',
  *read(input, ctx) {
    const { person, device } = yield* ownDevice(ctx, ctx.principal.subject, input.deviceId);
    return { timeZone: person.timeZone, device: recordOf(device) };
  },
});
