import { defineEntity, type EntityType, field } from '@keelwerk/core';
import { importCounts } from '../lib/import-counts.ts';

/** One row, under a fixed id, once the whole export is in: the snapshot's time and what the export counted. */
const seedImportDef = defineEntity({
  prefix: 'sim',
  history: 'state',
  reason: 'The row only says that the seed was imported, from which snapshot, and how much.',
  fields: {
    snapshotAt: field.instant(),
    counts: field.json(importCounts),
  },
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface SeedImport extends EntityType<typeof seedImportDef> {}
export const seedImport: SeedImport = seedImportDef;
