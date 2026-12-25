import { defineEntity, type EntityType, field, shape } from '@keelwerk/core';
import { people } from '@trail-next/module-people';
import { deviceApps } from '../lib/device-apps.ts';
import { deviceTokenResolverId } from '../lib/device-token-resolver-id.ts';
import { settingsPresets } from '../lib/settings-presets.ts';

/**
 * A device: one tracking app on one phone. The person is fixed when the device is made and is the
 * data subject, so erasing the person erases the device. Name, device key and the cache are sealed
 * under the person. Only the SHA-256 of the access token (64 hex digits, as production keeps it, so
 * a phone's token keeps working) and its last four characters are stored, never the token; the hash
 * is unique among all devices. Both stay out of events and before-images, so a rotated or deleted device leaves no hash of an old token. The fields after `pendingPreset` are absent on a row the first stage
 * imported; the import of the history sets them. `cache` is the JSON of the newest position, the
 * battery and the trip in progress, which the upload keeps current (null members when unknown).
 */
const deviceDef = defineEntity({
  prefix: 'dev',
  dataSubject: 'personId',
  principal: deviceTokenResolverId,
  fields: {
    personId: field.ref(people, 'person').index(),
    app: field.enum(deviceApps),
    pendingPreset: field.enum(settingsPresets).optional(),
    name: field.string({ maxLength: 60 }).personal().stateOnly().optional(),
    deviceKey: field.string({ maxLength: 40 }).personal().stateOnly().optional(),
    tokenHash: field.string({ minLength: 64, maxLength: 64 }).unique().stateOnly().optional(),
    tokenHint: field.string({ maxLength: 4 }).stateOnly().optional(),
    alertsEnabled: field.boolean().default(true),
    settingsAppliedAt: field.instant().personal().stateOnly().optional(),
    lastSeenAt: field.instant().personal().stateOnly().optional(),
    cache: field.text().personal().stateOnly().optional(),
    pointsTotal: field.integer({ min: 0 }).default(0),
  },
  indexes: [{ fields: ['personId', 'deviceKey'], unique: true }],
  events: {
    // The device is gone: whoever holds rows of the device removes them.
    removed: shape({ at: field.instant() }),
  },
  evolve: { removed: (state) => state },
  // Rows come from the import and from the device commands.
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface Device extends EntityType<typeof deviceDef> {}
export const device: Device = deviceDef;
