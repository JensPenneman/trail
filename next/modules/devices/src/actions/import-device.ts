import { defineCommand, field, shape } from '@keelwerk/core';
import { people } from '@trail-next/module-people';
import { devicesBase } from '../base.ts';
import { alreadyImported } from '../errors/already-imported.ts';
import { unknownPerson } from '../errors/unknown-person.ts';
import { deviceApps } from '../lib/device-apps.ts';
import { settingsPresets } from '../lib/settings-presets.ts';

/** Takes a device of production under the id production gave, for a person already imported (run by an operator). */
export const importDevice = defineCommand(devicesBase, {
  input: shape({
    deviceId: field.ref.own('device'),
    personId: field.ref(people, 'person'),
    app: field.enum(deviceApps),
    pendingPreset: field.enum(settingsPresets).optional(),
    name: field.string({ maxLength: 60 }).personal({ subject: 'personId' }).optional(),
    deviceKey: field.string({ maxLength: 40 }).personal({ subject: 'personId' }).optional(),
    tokenHash: field.string({ minLength: 64, maxLength: 64 }).optional(),
    tokenHint: field.string({ maxLength: 4 }).optional(),
    alertsEnabled: field.boolean().optional(),
    settingsAppliedAt: field.instant().personal({ subject: 'personId' }).optional(),
    lastSeenAt: field.instant().personal({ subject: 'personId' }).optional(),
    cache: field.text().personal({ subject: 'personId' }).optional(),
    pointsTotal: field.integer({ min: 0 }).optional(),
  }),
  errors: [alreadyImported, unknownPerson],
  execution: 'sync',
  principal: 'operator',
  *decide({ deviceId, ...fields }, ctx) {
    if (yield* ctx.load.devices.device.exists({ id: deviceId })) {
      throw alreadyImported({ deviceId });
    }
    if (!(yield* ctx.load.people.person.exists({ id: fields.personId }))) {
      throw unknownPerson({ personId: fields.personId });
    }
    return [
      ctx.write.devices.device.create({
        id: deviceId,
        ...fields,
      }),
    ];
  },
});
