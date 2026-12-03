import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { syncCounts } from '../lib/sync-counts.ts';

/**
 * One row, under a fixed id, once a directory sync has run: when its export was read, when it ran,
 * its counts, and the ids of the devices it created that still wait for the second look of
 * `recheckRemovals` (production's plain ids, as in a removal).
 */
const syncStateDef = defineEntity({
  prefix: 'sns',
  history: 'state',
  reason:
    'The row only holds the times and counts of the last sync and the ids of devices it created.',
  fields: {
    readAt: field.instant(),
    at: field.instant(),
    ...syncCounts,
    createdDeviceIds: field.list(field.string()),
  },
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface SyncState extends EntityType<typeof syncStateDef> {}
export const syncState: SyncState = syncStateDef;
