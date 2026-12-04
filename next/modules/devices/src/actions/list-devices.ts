import { defineQuery, field, shape } from '@keelwerk/core';
import { devicesBase } from '../base.ts';
import { deviceRecord } from '../lib/device-record.ts';
import { personOf } from '../lib/person-of.ts';
import { recordOf } from '../lib/record-of.ts';

/** The most devices one person is shown. */
const most = 500;

/** The devices of the signed-in person, oldest first, with the time zone of their days; a person without a row has none. */
export const listDevices = defineQuery(devicesBase, {
  output: shape({
    timeZone: field.string().optional(),
    devices: field.list(field.json(deviceRecord)),
  }),
  principal: 'user',
  *read(_input, ctx) {
    const person = yield* personOf(ctx, ctx.principal.subject);
    if (person === undefined) return { devices: [] };
    const rows = yield* ctx.load.devices.device.many({
      where: { personId: person.id },
      sort: [
        { field: 'createdAt', direction: 'asc' },
        { field: 'id', direction: 'asc' },
      ],
      limit: most,
    });
    return { timeZone: person.timeZone, devices: rows.map(recordOf) };
  },
});
