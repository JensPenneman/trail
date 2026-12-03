import { field, type StandardOutput, shape } from '@keelwerk/core';

/** The seven counts of one accepted upload, as production's ingest log keeps them. */
export const sevenCounts = shape({
  records: field.integer(),
  locations: field.integer(),
  duplicates: field.integer(),
  visits: field.integer(),
  trips: field.integer(),
  events: field.integer(),
  rejected: field.integer(),
});

export type SevenCounts = StandardOutput<typeof sevenCounts>;
