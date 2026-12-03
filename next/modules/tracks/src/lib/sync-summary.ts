import { field, shape } from '@keelwerk/core';
import { syncCounts } from './sync-counts.ts';

/** What the last directory sync left in its row: shown by `seedStatus`, absent until a sync has run. */
export const syncSummary = shape({
  readAt: field.instant(),
  at: field.instant(),
  ...syncCounts,
  pendingDevices: field.integer(),
});
