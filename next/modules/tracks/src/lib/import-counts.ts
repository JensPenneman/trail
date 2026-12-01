import { field, shape } from '@keelwerk/core';

/** The counts of the nine tables of production's export, as its `end` line names them. */
export const importCounts = shape({
  person: field.integer(),
  device: field.integer(),
  position: field.integer(),
  visit: field.integer(),
  trip: field.integer(),
  event: field.integer(),
  reject: field.integer(),
  log: field.integer(),
  outbox: field.integer(),
});
