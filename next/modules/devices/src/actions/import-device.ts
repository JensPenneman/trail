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
  }),
  errors: [alreadyImported, unknownPerson],
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    if (yield* ctx.load.devices.device.exists({ id: input.deviceId })) {
      throw alreadyImported({ deviceId: input.deviceId });
    }
    if (!(yield* ctx.load.people.person.exists({ id: input.personId }))) {
      throw unknownPerson({ personId: input.personId });
    }
    return [
      ctx.write.devices.device.create({
        id: input.deviceId,
        personId: input.personId,
        app: input.app,
        ...(input.pendingPreset === undefined ? {} : { pendingPreset: input.pendingPreset }),
      }),
    ];
  },
});
