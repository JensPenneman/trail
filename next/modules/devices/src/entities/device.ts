import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { people } from '@trail-next/module-people';
import { deviceApps } from '../lib/device-apps.ts';
import { settingsPresets } from '../lib/settings-presets.ts';

/**
 * A device of the first stage: one tracking app on one phone. The person is fixed at import (no
 * command changes it) and is the data subject, so erasing the person erases the device. The values
 * here are settings and carry no personal mark; name, device key and token join with their surfaces.
 */
const deviceDef = defineEntity({
  prefix: 'dev',
  dataSubject: 'personId',
  fields: {
    personId: field.ref(people, 'person').index(),
    app: field.enum(deviceApps),
    pendingPreset: field.enum(settingsPresets).optional(),
  },
  // Rows come only from the import command.
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface Device extends EntityType<typeof deviceDef> {}
export const device: Device = deviceDef;
