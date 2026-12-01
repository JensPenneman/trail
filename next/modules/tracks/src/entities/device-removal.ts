import { defineEntity, type EntityType, field } from '@keelwerk/core';

/**
 * A device that production deleted, under the device's id (a plain id, no reference): the device is
 * hidden at once, and `purged` says the purge has destroyed its rows. It holds no personal value,
 * so it outlives every erasure, and it is also written for a device the shadow does not know yet.
 */
const deviceRemovalDef = defineEntity({
  prefix: 'drm',
  history: 'state',
  reason:
    'The row only says that production deleted this device and whether its rows are destroyed.',
  fields: {
    purged: field.boolean(),
  },
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface DeviceRemoval extends EntityType<typeof deviceRemovalDef> {}
export const deviceRemoval: DeviceRemoval = deviceRemovalDef;
