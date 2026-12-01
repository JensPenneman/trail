import { defineEntity, type EntityType, field } from '@keelwerk/core';

/** One row, under a fixed id, once the shadow holds the seed of production: until then every message is deferred. */
const seedStateDef = defineEntity({
  prefix: 'sst',
  history: 'state',
  reason: 'The row only says that the seed was taken and from which snapshot.',
  fields: {
    snapshotAt: field.instant(),
  },
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface SeedState extends EntityType<typeof seedStateDef> {}
export const seedState: SeedState = seedStateDef;
