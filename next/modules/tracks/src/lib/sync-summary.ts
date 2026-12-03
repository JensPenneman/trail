import { field, shape } from '@keelwerk/core';

/** What the last directory sync left in its row: shown by `seedStatus`, absent until the sync exists (round 3 of the seed unit). */
export const syncSummary = shape({
  readAt: field.instant(),
  at: field.instant(),
  created: field.integer(),
  updated: field.integer(),
  unchanged: field.integer(),
  skippedRemoved: field.integer(),
  skippedErased: field.integer(),
  mismatched: field.integer(),
  pendingDevices: field.integer(),
});
