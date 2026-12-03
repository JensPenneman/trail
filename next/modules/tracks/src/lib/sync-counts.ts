import { field } from '@keelwerk/core';

/** What one sync did, line by line: every person and device line of the export is counted once (a line its commands would refuse is `refused`). */
export const syncCounts = {
  created: field.integer(),
  updated: field.integer(),
  unchanged: field.integer(),
  skippedRemoved: field.integer(),
  skippedErased: field.integer(),
  mismatched: field.integer(),
  refused: field.integer(),
};
